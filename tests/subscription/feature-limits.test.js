import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectTestDB, disconnectTestDB } from "./helpers/setup.js";
import { clearTestDB } from "./helpers/cleanup.js";
import {
  createRoleFixture,
  createUserFixture,
  createOrganizationFixture,
  createFeatureFixture,
  createPlanFixture,
  createPlanFeatureFixture,
  createSubscriptionFixture,
} from "./helpers/fixtures.js";
import {
  checkFeatureAccess,
  reserveFeatureUse,
} from "../../src/modules/subscription/services/subscription.service.js";
import { featureMiddleware } from "../../src/common/middlewares/feature.middleware.js";
import { companyWiseFeatureMiddleware } from "../../src/common/middlewares/companyWiseFeature.middleware.js";
import UserFeatureUsage from "../../src/modules/subscription/models/UserFeatureUsage.model.js";
import FeatureReservation from "../../src/modules/subscription/models/FeatureReservation.model.js";
import IQRoom from "../../src/models/iqRoom.model.js";
import TestSeries from "../../src/models/testSeries.model.js";
import CompanyTrackAttempt from "../../src/models/companyTrackAttempt.model.js";
import { joinIQRoomController, createIQRoomController } from "../../src/modules/iq-room/iqRoom.controller.js";
import bcrypt from "bcrypt";
import User from "../../src/modules/auth/models/User.model.js";
import { verifyCredentials, createSsoTicket, verifySsoTicket } from "../../src/modules/auth/auth.service.js";
import { startOrResumeTrackAttempt } from "../../src/modules/company-exams/companyExam.service.js";

const { Types } = mongoose;

const expect402 = (pattern) => (err) => {
  assert.equal(err.statusCode, 402);
  if (pattern) assert.match(err.message, pattern);
  return true;
};

const usedCount = async (userId, featureId) =>
  (await UserFeatureUsage.findOne({ userId, featureId }).lean())?.usedCount ?? 0;

/** Runs a middleware, resolving with the error passed to next (or null). */
const runMiddleware = (mw, req) =>
  new Promise((resolve) => {
    mw(req, {}, (err) => resolve(err || null));
  });

const mockRes = () => {
  const res = { statusCode: null, body: null };
  res.status = (c) => {
    res.statusCode = c;
    return res;
  };
  res.json = (b) => {
    res.body = b;
    return res;
  };
  return res;
};

/** featureMiddleware (reserve) -> controller (commit/release), like the router. */
const callRoute = async (featureKey, controller, user, body) => {
  const req = { user, body, params: {} };
  // /join only checks the feature is on; the service takes the slot.
  const isJoin = controller === joinIQRoomController;
  const denied = await runMiddleware(
    isJoin ? featureMiddleware(featureKey, false, { enforceLimit: false }) : featureMiddleware(featureKey, true),
    req
  );
  if (denied) return { denied };
  const res = mockRes();
  let nextErr = null;
  await controller(req, res, (e) => {
    nextErr = e;
  });
  if (nextErr?.statusCode === 402) return { denied: nextErr };
  return { res, nextErr };
};

describe("Suite 6: Usage limits for Resume Builder, IQ Room, Company Tracks and Advanced Analytics", () => {
  let studentRole;
  let orgRole;

  const studentWithPlan = async (featureKey, rule, featureOverrides = {}) => {
    const plan = await createPlanFixture(studentRole._id);
    const feature = await createFeatureFixture({ key: featureKey, ...featureOverrides });
    await createPlanFeatureFixture(plan._id, feature._id, { enabled: true, resetType: "LIFETIME", ...rule });
    const student = await createUserFixture({ role: "STUDENT" });
    await createSubscriptionFixture(student._id, plan._id);
    return { student, feature, plan };
  };

  const orgStudentsWithPlan = async (featureKey, rule, count = 2, featureOverrides = {}) => {
    const org = await createOrganizationFixture({ studentLimit: null });
    const orgUser = await createUserFixture({ role: "ORGANIZATION", organizationId: org._id });
    const plan = await createPlanFixture(orgRole._id);
    const feature = await createFeatureFixture({ key: featureKey, ...featureOverrides });
    await createPlanFeatureFixture(plan._id, feature._id, {
      enabled: true,
      limit: null,
      resetType: "LIFETIME",
      studentEnabled: true,
      studentResetType: "LIFETIME",
      ...rule,
    });
    await createSubscriptionFixture(orgUser._id, plan._id);
    const students = [];
    for (let i = 0; i < count; i++) {
      students.push(await createUserFixture({ role: "STUDENT", organizationId: org._id }));
    }
    return { org, orgUser, students, feature };
  };

  before(async () => {
    await connectTestDB();
  });

  after(async () => {
    await clearTestDB();
    await disconnectTestDB();
  });

  beforeEach(async () => {
    await clearTestDB();
    studentRole = await createRoleFixture("STUDENT");
    orgRole = await createRoleFixture("ORGANIZATION");
  });

  /* ── reserveFeatureUse ── */

  test("reserveFeatureUse: commit keeps the use, release refunds it, both idempotent", async () => {
    const { student, feature } = await studentWithPlan("RESUME_BUILDER", { limit: 2 });

    const a = await reserveFeatureUse(student._id, "RESUME_BUILDER");
    await a.commit();
    await a.commit();
    await a.release(); // already committed: no refund
    assert.equal(await usedCount(student._id, feature._id), 1);

    const b = await reserveFeatureUse(student._id, "RESUME_BUILDER");
    assert.equal(await usedCount(student._id, feature._id), 2);
    await b.release();
    await b.release();
    assert.equal(await usedCount(student._id, feature._id), 1);

    const c = await reserveFeatureUse(student._id, "RESUME_BUILDER");
    await c.commit();
    await assert.rejects(() => reserveFeatureUse(student._id, "RESUME_BUILDER"), expect402(/maximum limit \(2\)/));
  });

  test("reserveFeatureUse: unlimited plan never counts and commit/release are harmless", async () => {
    const { student, feature } = await studentWithPlan("RESUME_BUILDER", { limit: null });
    const h = await reserveFeatureUse(student._id, "RESUME_BUILDER");
    await h.commit();
    await h.release();
    assert.equal(await usedCount(student._id, feature._id), 0);
    assert.equal(await FeatureReservation.countDocuments({}), 0);
  });

  /* ── Resume Builder: each launch is a use ── */

  test("Resume Builder: normal student is stopped after the plan's launch limit", async () => {
    const { student } = await studentWithPlan("RESUME_BUILDER", { limit: 1 });
    const req = { user: student };
    assert.equal(await runMiddleware(featureMiddleware("RESUME_BUILDER", true), req), null);
    const err = await runMiddleware(featureMiddleware("RESUME_BUILDER", true), { user: student });
    assert.equal(err?.statusCode, 402);
  });

  test("Resume Builder: organization students each get the per-student launch allowance", async () => {
    const { students } = await orgStudentsWithPlan("RESUME_BUILDER", { studentLimit: 1 });
    const [alice, bob] = students;
    await checkFeatureAccess(alice._id, "RESUME_BUILDER", 1);
    await assert.rejects(() => checkFeatureAccess(alice._id, "RESUME_BUILDER", 1), expect402(/contact your organization/i));
    // Bob's allowance is his own.
    assert.equal(await checkFeatureAccess(bob._id, "RESUME_BUILDER", 1), true);
  });

  const setPassword = async (user) => {
    await User.collection.updateOne({ _id: user._id }, { $set: { password: await bcrypt.hash("Passw0rd!", 4) } });
    return () => verifyCredentials(user.email, "Passw0rd!");
  };

  test("Resume Builder: direct login is refused once launches are used up, and works again after reset", async () => {
    const { student, feature } = await studentWithPlan("RESUME_BUILDER", { limit: 1, resetType: "MONTHLY" });
    const login = await setPassword(student);

    let r = await login();
    assert.equal(r.hasActivePaidAccess, true);
    assert.equal(r.accessDeniedReason, undefined);
    assert.equal(await usedCount(student._id, feature._id), 0, "checking consumes nothing");

    await (await reserveFeatureUse(student._id, "RESUME_BUILDER")).commit();
    r = await login();
    assert.equal(r.valid, true, "credentials are still correct");
    assert.equal(r.hasActivePaidAccess, false);
    assert.equal(r.accessDeniedReason, "limit_reached");
    assert.equal((await verifyCredentials(student.email, "wrong")).reason, "invalid_credentials");

    // The ticket of the launch that used the last slot must still be honoured.
    const ticket = await verifySsoTicket(await createSsoTicket(student._id));
    assert.equal(ticket.hasActivePaidAccess, true);

    await UserFeatureUsage.updateOne(
      { userId: student._id, featureId: feature._id },
      { $set: { periodEnd: new Date(Date.now() - 1000) } }
    );
    assert.equal((await login()).hasActivePaidAccess, true);
  });

  test("Resume Builder: direct login follows each organization student's own allowance", async () => {
    const { students } = await orgStudentsWithPlan("RESUME_BUILDER", { studentLimit: 1 });
    const [alice, bob] = students;
    const [loginAlice, loginBob] = [await setPassword(alice), await setPassword(bob)];
    await (await reserveFeatureUse(alice._id, "RESUME_BUILDER")).commit();
    assert.equal((await loginAlice()).accessDeniedReason, "limit_reached");
    assert.equal((await loginBob()).hasActivePaidAccess, true);
  });

  test("Resume Builder: direct login is unaffected on unlimited, disabled and no-plan accounts", async () => {
    const { student } = await studentWithPlan("RESUME_BUILDER", { limit: null });
    assert.equal((await (await setPassword(student))()).hasActivePaidAccess, true);

    const offPlan = await createPlanFixture(studentRole._id);
    const feature = await (await import("../../src/modules/subscription/models/Feature.model.js")).default.findOne({ key: "RESUME_BUILDER" });
    await createPlanFeatureFixture(offPlan._id, feature._id, { enabled: false, limit: null });
    const off = await createUserFixture({ role: "STUDENT" });
    await createSubscriptionFixture(off._id, offPlan._id);
    const r = await (await setPassword(off))();
    assert.equal(r.hasActivePaidAccess, false);
    assert.equal(r.accessDeniedReason, undefined, "not a limit problem");

    const org = await createOrganizationFixture({ studentLimit: null });
    const orgStudent = await createUserFixture({ role: "STUDENT", organizationId: org._id });
    assert.equal((await (await setPassword(orgStudent))()).hasActivePaidAccess, true);
  });

  /* ── IQ Room: create and join both count ── */

  const makeRoom = (creatorId, overrides = {}) =>
    IQRoom.create({
      roomCode: Math.random().toString(36).slice(2, 8).toUpperCase(),
      name: "Room",
      creatorId,
      testId: new Types.ObjectId(),
      maxParticipants: 10,
      durationMinutes: 30,
      status: "WAITING",
      ...overrides,
    });

  test("IQ Room: joining someone's room uses one slot; re-joining is free; limit blocks the next room", async () => {
    const { student, feature } = await studentWithPlan("IQ_ROOM", { limit: 2 });
    const host = await createUserFixture({ role: "STUDENT" });
    const room1 = await makeRoom(host._id);
    const room2 = await makeRoom(host._id);
    const room3 = await makeRoom(host._id);

    let r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: room1.roomCode });
    assert.equal(r.res.statusCode, 200);
    assert.equal(await usedCount(student._id, feature._id), 1);

    r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: room1.roomCode });
    assert.equal(r.res.statusCode, 200, "re-join succeeds");
    assert.equal(await usedCount(student._id, feature._id), 1, "re-join is refunded");

    r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: room2.roomCode });
    assert.equal(await usedCount(student._id, feature._id), 2);

    r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: room3.roomCode });
    assert.equal(r.denied?.statusCode, 402);
    const fresh = await IQRoom.findById(room3._id).lean();
    assert.equal(fresh.participants.length, 0, "denied join adds nobody");
  });

  test("IQ Room: a failed join (bad code) is refunded", async () => {
    const { student, feature } = await studentWithPlan("IQ_ROOM", { limit: 1 });
    const r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: "NOPE00" });
    assert.equal(r.nextErr?.statusCode, 404);
    assert.equal(await usedCount(student._id, feature._id), 0);
  });

  test("IQ Room: the creator opening their own room is not charged again", async () => {
    const { student, feature } = await studentWithPlan("IQ_ROOM", { limit: 5 });
    const room = await makeRoom(student._id);
    await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: room.roomCode });
    assert.equal(await usedCount(student._id, feature._id), 0);
  });

  test("IQ Room: re-entering a joined room and hosting still work after the limit is used", async () => {
    const { student, feature } = await studentWithPlan("IQ_ROOM", { limit: 1 });
    const host = await createUserFixture({ role: "STUDENT" });
    const joined = await makeRoom(host._id);
    const own = await makeRoom(student._id);

    await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: joined.roomCode });
    assert.equal(await usedCount(student._id, feature._id), 1);

    let r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: joined.roomCode });
    assert.equal(r.res?.statusCode, 200);
    r = await callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: own.roomCode });
    assert.equal(r.res?.statusCode, 200);
    assert.equal(await usedCount(student._id, feature._id), 1);
  });

  test("IQ Room: parallel joins with the last slot seat the student once and none is refused", async () => {
    const { student, feature } = await studentWithPlan("IQ_ROOM", { limit: 1 });
    const room = await makeRoom(new Types.ObjectId());
    const rs = await Promise.all(
      Array.from({ length: 5 }, () => callRoute("IQ_ROOM", joinIQRoomController, student, { roomCode: room.roomCode }))
    );
    assert.ok(rs.every((r) => r.res?.statusCode === 200));
    assert.equal((await IQRoom.findById(room._id).lean()).participants.length, 1);
    assert.equal(await usedCount(student._id, feature._id), 1);
  });

  test("Advanced Analytics: gate is skipped only while the feature doesn't exist yet", async () => {
    const admin = await createUserFixture({ role: "IQPATH_ADMIN" });
    const gate = featureMiddleware("ADVANCED_ANALYTICS", false, { skipIfUnconfigured: true });
    assert.equal(await runMiddleware(gate, { user: admin }), null);
    const { student } = await studentWithPlan("ADVANCED_ANALYTICS", { enabled: false, limit: null }, { type: "BOOLEAN" });
    assert.equal((await runMiddleware(gate, { user: student }))?.statusCode, 402);
  });

  test("IQ Room: a failed create is refunded", async () => {
    const { student, feature } = await studentWithPlan("IQ_ROOM", { limit: 1 });
    // Unknown test -> createIQRoomService throws 404.
    const r = await callRoute("IQ_ROOM", createIQRoomController, student, {
      name: "x",
      testId: new Types.ObjectId(),
      maxParticipants: 5,
    });
    assert.equal(r.nextErr?.statusCode, 404);
    assert.equal(await usedCount(student._id, feature._id), 0);
  });

  test("IQ Room: organization students are limited per student", async () => {
    const { students, feature } = await orgStudentsWithPlan("IQ_ROOM", { studentLimit: 1 });
    const [alice, bob] = students;
    const host = await createUserFixture({ role: "STUDENT" });
    const r1 = await makeRoom(host._id);
    const r2 = await makeRoom(host._id);

    assert.equal((await callRoute("IQ_ROOM", joinIQRoomController, alice, { roomCode: r1.roomCode })).res.statusCode, 200);
    assert.equal((await callRoute("IQ_ROOM", joinIQRoomController, alice, { roomCode: r2.roomCode })).denied?.statusCode, 402);
    assert.equal((await callRoute("IQ_ROOM", joinIQRoomController, bob, { roomCode: r2.roomCode })).res.statusCode, 200);
    assert.equal(await usedCount(alice._id, feature._id), 1);
    assert.equal(await usedCount(bob._id, feature._id), 1);
  });

  /* ── Company Tracks: a new drive is a use, resuming is free ── */

  const withMockedTrack = async (fn) => {
    const trackId = new Types.ObjectId();
    const mockTrack = {
      _id: trackId,
      category: "COMPANY",
      companyId: new Types.ObjectId(),
      progressionMode: "SEQUENTIAL",
      hiringRounds: [{ roundOrder: 1, roundKey: "ROUND_1", roundName: "OA", roundType: "TESTS", tests: [] }],
    };
    const orig = {
      findById: TestSeries.findById,
      findOne: CompanyTrackAttempt.findOne,
      create: CompanyTrackAttempt.create,
    };
    const state = { inProgress: null, created: 0, failCreate: false };
    TestSeries.findById = () => ({ populate: () => ({ populate: () => ({ lean: async () => mockTrack }) }) });
    CompanyTrackAttempt.findOne = (q) =>
      q && q.status === "IN_PROGRESS"
        ? Promise.resolve(state.inProgress)
        : { sort: () => ({ select: () => ({ lean: async () => null }) }) };
    CompanyTrackAttempt.create = async (payload) => {
      if (state.failCreate) throw new Error("db down");
      state.created++;
      state.inProgress = { ...payload, _id: new Types.ObjectId() };
      return state.inProgress;
    };
    try {
      await fn({ trackId: trackId.toString(), state });
    } finally {
      TestSeries.findById = orig.findById;
      CompanyTrackAttempt.findOne = orig.findOne;
      CompanyTrackAttempt.create = orig.create;
    }
  };

  test("Company Tracks: starting a drive uses a slot, resuming it doesn't, limit blocks a new drive", async () => {
    const { student, feature } = await studentWithPlan("COMPANY_WISE_TEST", { limit: 1 });
    const gate = () => reserveFeatureUse(student._id, "COMPANY_WISE_TEST");

    await withMockedTrack(async ({ trackId, state }) => {
      const first = await startOrResumeTrackAttempt({ studentId: student._id.toString(), trackId, usageGate: gate });
      assert.equal(first.isNew, true);
      assert.equal(await usedCount(student._id, feature._id), 1);

      const resumed = await startOrResumeTrackAttempt({ studentId: student._id.toString(), trackId, usageGate: gate });
      assert.equal(resumed.isNew, false);
      assert.equal(await usedCount(student._id, feature._id), 1, "resume is free");

      state.inProgress = null; // drive finished; a new one would be a new use
      await assert.rejects(
        () => startOrResumeTrackAttempt({ studentId: student._id.toString(), trackId, usageGate: gate }),
        expect402(/maximum limit \(1\)/)
      );
      assert.equal(state.created, 1, "no drive created when denied");
    });
  });

  test("Company Tracks: a failed drive creation is refunded", async () => {
    const { student, feature } = await studentWithPlan("COMPANY_WISE_TEST", { limit: 1 });
    await withMockedTrack(async ({ trackId, state }) => {
      state.failCreate = true;
      await assert.rejects(() =>
        startOrResumeTrackAttempt({
          studentId: student._id.toString(),
          trackId,
          usageGate: () => reserveFeatureUse(student._id, "COMPANY_WISE_TEST"),
        })
      );
      assert.equal(await usedCount(student._id, feature._id), 0);
    });
  });

  test("Company Tracks: organization students get their own per-student drive allowance", async () => {
    const { students, feature } = await orgStudentsWithPlan("COMPANY_WISE_TEST", { studentLimit: 1 });
    const [alice, bob] = students;
    await withMockedTrack(async ({ trackId, state }) => {
      const run = (s) =>
        startOrResumeTrackAttempt({
          studentId: s._id.toString(),
          trackId,
          usageGate: () => reserveFeatureUse(s._id, "COMPANY_WISE_TEST"),
        });
      await run(alice);
      state.inProgress = null;
      await assert.rejects(() => run(alice), expect402(/contact your organization/i));
      state.inProgress = null;
      await run(bob);
      assert.equal(await usedCount(bob._id, feature._id), 1);
    });
  });

  test("Company Tracks: browsing needs the feature enabled but not remaining quota", async () => {
    const { student } = await studentWithPlan("COMPANY_WISE_TEST", { limit: 1 });
    await checkFeatureAccess(student._id, "COMPANY_WISE_TEST", 1);
    const browse = featureMiddleware("COMPANY_WISE_TEST", false, { enforceLimit: false });
    assert.equal(await runMiddleware(browse, { user: student }), null, "exhausted student can still browse");

    const { student: off } = await studentWithPlan("COMPANY_WISE_TEST", { enabled: false, limit: null }, {
      key: "COMPANY_WISE_TEST_OFF",
    });
    // Use a fresh feature key for the disabled plan to avoid clashing with
    // the unique feature key above.
    const err = await runMiddleware(
      featureMiddleware("COMPANY_WISE_TEST_OFF", false, { enforceLimit: false }),
      { user: off }
    );
    assert.equal(err?.statusCode, 402);
  });

  test("Company filter on tests/questions stays on/off only: an exhausted drive quota doesn't block it", async () => {
    const { student } = await studentWithPlan("COMPANY_WISE_TEST", { limit: 1 });
    await checkFeatureAccess(student._id, "COMPANY_WISE_TEST", 1);
    const err = await runMiddleware(companyWiseFeatureMiddleware(), {
      user: student,
      body: { companyIds: [new Types.ObjectId().toString()] },
      query: {},
    });
    assert.equal(err, null);
  });

  /* ── Advanced Analytics: on/off per plan and per org student ── */

  test("Advanced Analytics: off on the student's plan denies, on allows", async () => {
    const { student: off } = await studentWithPlan("ADVANCED_ANALYTICS", { enabled: false, limit: null }, { type: "BOOLEAN" });
    const err = await runMiddleware(featureMiddleware("ADVANCED_ANALYTICS"), { user: off });
    assert.equal(err?.statusCode, 402);
  });

  test("Advanced Analytics: organization controls it for its students separately from itself", async () => {
    const { orgUser, students } = await orgStudentsWithPlan(
      "ADVANCED_ANALYTICS",
      { enabled: true, studentEnabled: false, studentLimit: null },
      1,
      { type: "BOOLEAN" }
    );
    assert.equal(await runMiddleware(featureMiddleware("ADVANCED_ANALYTICS"), { user: orgUser }), null);
    const err = await runMiddleware(featureMiddleware("ADVANCED_ANALYTICS"), { user: students[0] });
    assert.equal(err?.statusCode, 402);
  });
});
