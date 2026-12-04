import mongoose from "mongoose";
import { NOT_COMPANY_SERIES_FILTER } from "./utils/testContext.js";
import crypto from "crypto";
import TestSeries from "./models/testSeries.model.js";
import TestAssignment from "../../models/testAssignment.model.js";
import logger from "../../config/logger.js";
import { computeTestStatus } from "./utils/status.js";
import { ensureCreatorOrgIncluded, resolveAllowedStudents } from "./utils/visibility.js";

const creatorRoleFilter = ["IQPATH_ADMIN", "ORGANIZATION"];

const creatorNameExpression = {
  $trim: {
    input: {
      $concat: [
        { $ifNull: ["$creatorUser.firstName", ""] },
        " ",
        { $ifNull: ["$creatorUser.lastName", ""] },
      ],
    },
  },
};

const toIdArray = (...values) =>
  values
    .flatMap((value) => {
      if (Array.isArray(value)) return value;
      return value ? [value] : [];
    })
    .map((value) => String(value))
    .filter(Boolean);

const normalizeSeriesTestPayload = (data) => {
  const subjectIds = toIdArray(data.subjectIds, data.subjectId);
  const topicIds = toIdArray(data.topicIds, data.topicId);
  const companyIds = toIdArray(data.companyIds, data.companyId);

  if (
    data.questionSource !== "EXCEL" &&
    !subjectIds.length &&
    !companyIds.length &&
    (!data.questions || !data.questions.length)
  ) {
    throw new Error("At least one subject or company is required");
  }

  return {
    ...data,
    subjectId: subjectIds[0] || data.subjectId,
    subjectIds,
    topicIds,
    companyId: data.companyId || (companyIds[0] ? new mongoose.Types.ObjectId(companyIds[0]) : null),
    companyIds,
  };
};


// Tests inside a series always use the series' audience: the creator picks
// visibility once on the series, and every test in it follows. Kept on each
// test (not looked up from the series) because every access check, assigned
// test list and notification reads the test's own fields.
const SERIES_AUDIENCE_FIELDS = ["visibility", "allowedOrganizations", "allowedStudents"];

const seriesAudience = (series) => ({
  visibility: series.visibility || "LINK_ONLY",
  allowedOrganizations: Array.isArray(series.allowedOrganizations) ? series.allowedOrganizations : [],
  allowedStudents:
    series.visibility === "SELECT_STUDENT" && Array.isArray(series.allowedStudents)
      ? series.allowedStudents
      : [],
});

// Copies the series' audience onto every test that belongs to it. A test
// switched to LINK_ONLY gets its own code if it doesn't have one yet.
export const applySeriesAudienceToTests = async (series) => {
  const Test = (await import("../../models/test.model.js")).default;
  const audience = seriesAudience(series);
  const tests = await Test.find({ testSeriesId: series._id }).select("_id testCode").lean();
  if (!tests.length) return 0;

  await Test.bulkWrite(
    tests.map((t) => ({
      updateOne: {
        filter: { _id: t._id },
        update: {
          $set: {
            ...audience,
            ...(audience.visibility === "LINK_ONLY" && !t.testCode
              ? { testCode: crypto.randomBytes(4).toString("hex") }
              : {}),
          },
        },
      },
    }))
  );
  return tests.length;
};


export const createSeries = async (data, user) => {
  logger.debug(`Creating series for user: ${JSON.stringify(user)}`);

  console.log("Checking duplicate title:", data.title);

  const existingSeries = await TestSeries.findOne({
    title: {
      $regex: `^${data.title.trim()}$`,
      $options: "i",
    },
  });

  console.log("Existing Series:", existingSeries);

  if (existingSeries) {
    throw new Error("Test series with this title already exists");
  }
  const seriesCode =
    data.visibility === "LINK_ONLY"
      ? crypto.randomBytes(4).toString("hex")
      : undefined;

  let launchDate = null;
  let isLaunched = false;
  let status = "DRAFT";

  if (data.launchDate) {
    const parsedDate = new Date(data.launchDate);
    if (!Number.isNaN(parsedDate.getTime())) {
      launchDate = parsedDate;
      if (launchDate <= new Date()) {
        isLaunched = true;
        status = "LAUNCHED";
      } else {
        isLaunched = false;
        status = "SCHEDULED";
      }
    }
  }

  const payload = {
    ...data,
    seriesCode,
    launchDate,
    isLaunched,
    status,
    allowedStudents: await resolveAllowedStudents(data.visibility, data.allowedStudents, user),
    createdBy: {
      userId: new mongoose.Types.ObjectId(user._id || user.id),
      role: user.role,
    },
  };
  await ensureCreatorOrgIncluded(payload);

  const series = await TestSeries.create(payload);

  // Dispatch launch notification & socket broadcast to target students
  try {
    const { dispatchNotificationToStudents } = await import("../notification/notification.service.js");
    const formattedDate = launchDate
      ? launchDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      : null;

    const notifMessage = formattedDate
      ? `A new test series "${series.title}" has been created and will launch on ${formattedDate}. Check it out in Assigned Tests!`
      : `A new test series "${series.title}" has been created and assigned to you. Check it out in Assigned Tests!`;

    await dispatchNotificationToStudents(
      user,
      {
        title: "New Test Series Announced",
        message: notifMessage,
        type: "TEST_ASSIGNED",
        link: "/dashboard/assignedTest",
        metadata: { seriesId: series._id, launchDate },
      },
      series
    );
  } catch (err) {
    logger.error(`Failed to dispatch series creation notification: ${err.message}`);
  }

  return series;
};

export const updateSeries = async (id, data, user = null) => {
  const series = await TestSeries.findById(id);
  if (!series) return null;

  const audienceChanged = SERIES_AUDIENCE_FIELDS.some((key) =>
    Object.prototype.hasOwnProperty.call(data, key)
  );
  if (audienceChanged && user) {
    data.allowedStudents = await resolveAllowedStudents(
      data.visibility ?? series.visibility,
      data.allowedStudents ?? series.allowedStudents,
      user
    );
  }

  if (data.launchDate !== undefined) {
    if (data.launchDate) {
      const parsed = new Date(data.launchDate);
      if (!Number.isNaN(parsed.getTime())) {
        series.launchDate = parsed;
        series.isLaunched = parsed <= new Date();
        series.status = series.isLaunched ? "LAUNCHED" : "SCHEDULED";
      }
    } else {
      series.launchDate = null;
      series.isLaunched = false;
      series.status = "DRAFT";
    }
  }

  Object.assign(series, data);
  await ensureCreatorOrgIncluded(series);
  await series.save();

  if (audienceChanged) await applySeriesAudienceToTests(series);

  return series;
};

export const launchSeries = async (seriesId, { launchDate = null, launchNow = false } = {}, user) => {
  const series = await TestSeries.findById(seriesId);
  if (!series) {
    throw new Error("Test series not found");
  }

  let finalLaunchDate = launchNow ? new Date() : (launchDate ? new Date(launchDate) : new Date());
  if (Number.isNaN(finalLaunchDate.getTime())) {
    finalLaunchDate = new Date();
  }

  const isImmediate = launchNow || finalLaunchDate <= new Date();

  series.launchDate = finalLaunchDate;
  series.isLaunched = isImmediate;
  series.status = isImmediate ? "LAUNCHED" : "SCHEDULED";

  await series.save();

  // Send launch notification to assigned audience
  try {
    const { dispatchNotificationToStudents } = await import("../notification/notification.service.js");
    const formattedDate = finalLaunchDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    const notifTitle = isImmediate
      ? `Test Series Launched: ${series.title}`
      : `Test Series Launch Date Announced`;

    const notifMessage = isImmediate
      ? `"${series.title}" is now officially launched and live! Check it out in your Assigned Tests.`
      : `"${series.title}" has been scheduled to launch on ${formattedDate}. Check it out in your Assigned Tests!`;

    await dispatchNotificationToStudents(
      user,
      {
        title: notifTitle,
        message: notifMessage,
        type: "TEST_ASSIGNED",
        link: "/dashboard/assignedTest",
        metadata: { seriesId: series._id, launchDate: finalLaunchDate, isLaunched: isImmediate },
      },
      series
    );
  } catch (err) {
    logger.error(`Failed to dispatch launch notification: ${err.message}`);
  }

  return series;
};

// Deleting a series also deletes the tests created inside it (soft delete,
// same as deleting a single test), so they leave students' Assigned Tests.
// Tests that only were linked to the series (no testSeriesId) are left alone.
// Attempts and results are kept.
export const deleteSeries = async (id) => {
  const series = await TestSeries.findByIdAndDelete(id);
  if (!series) return { series: null, deletedTests: 0 };

  const Test = (await import("../../models/test.model.js")).default;
  const { modifiedCount } = await Test.updateMany(
    { testSeriesId: series._id, isDeleted: { $ne: 1 } },
    { $set: { isDeleted: 1 } }
  );
  return { series, deletedTests: modifiedCount };
};

export const getSeriesById = (id) =>
  TestSeries.findById(id).populate({
    path: "tests",
    select: "title totalQuestions duration visibility createdAt startTime endTime isPublished scheduleType status",
      match: { isDeleted: { $ne: 1 } },
  });

// Per-series stats for the creator (org/admin): who's registered (accepted
// the series), who's completed every test in it, who hasn't, and each
// registered student's per-test results — same shape as test.service.js's
// getTestStats, one level up.
export const getSeriesStats = async (seriesId) => {
  const TestSeriesAssignment = (await import("../../models/testSeriesAssignment.model.js")).default;
  const TestAssignment = (await import("../../models/testAssignment.model.js")).default;
  const TestAttempt = (await import("../../models/testAttempt.model.js")).default;
  const User = (await import("../auth/models/User.model.js")).default;
  const Test = (await import("../../models/test.model.js")).default;

  const series = await TestSeries.findById(seriesId).select("tests").lean();
  const testIds = series?.tests || [];

  const tests = testIds.length
    ? await Test.find({ _id: { $in: testIds } }).select("title").lean()
    : [];
  const testTitleMap = new Map(tests.map((t) => [String(t._id), t.title]));

  const seriesAssignments = await TestSeriesAssignment.find({ seriesId }).lean();

  const studentIds = seriesAssignments.map((a) => a.studentId);
  const students = studentIds.length
    ? await User.find({ _id: { $in: studentIds } }).select("firstName lastName email").lean()
    : [];
  const studentMap = new Map(students.map((s) => [String(s._id), s]));

  // Every per-test assignment for every student, across every test in the
  // series — this is what "completed the series" is actually derived from
  // (TestSeriesAssignment itself only tracks PENDING/ACCEPTED/DECLINED/
  // HIDDEN, not per-test progress).
  const testAssignments = testIds.length
    ? await TestAssignment.find({ testId: { $in: testIds } }).lean()
    : [];
  const assignmentsByStudent = new Map();
  for (const a of testAssignments) {
    const key = String(a.studentId);
    if (!assignmentsByStudent.has(key)) assignmentsByStudent.set(key, new Map());
    assignmentsByStudent.get(key).set(String(a.testId), a);
  }

  // Latest submitted/evaluated attempt per (student, test) pair.
  const attempts = testIds.length
    ? await TestAttempt.find({ testId: { $in: testIds }, status: { $in: ["SUBMITTED", "EVALUATED"] } })
        .select("studentId testId totalScore maxScore percentage resultStatus submittedAt")
        .sort({ submittedAt: -1 })
        .lean()
    : [];
  const attemptKey = (studentId, testId) => `${studentId}:${testId}`;
  const latestAttemptByPair = new Map();
  for (const attempt of attempts) {
    const key = attemptKey(String(attempt.studentId), String(attempt.testId));
    if (!latestAttemptByPair.has(key)) latestAttemptByPair.set(key, attempt);
  }

  const byStatus = { PENDING: 0, ACCEPTED: 0, DECLINED: 0, HIDDEN: 0 };

  const studentRows = seriesAssignments.map((assignment) => {
    const studentId = String(assignment.studentId);
    const student = studentMap.get(studentId);
    if (byStatus[assignment.status] !== undefined) byStatus[assignment.status] += 1;

    const perTestAssignments = assignmentsByStudent.get(studentId) || new Map();
    const testResults = testIds.map((testId) => {
      const tId = String(testId);
      const testAssignment = perTestAssignments.get(tId);
      const attempt = latestAttemptByPair.get(attemptKey(studentId, tId));

      return {
        testId: tId,
        testTitle: testTitleMap.get(tId) || "Untitled Test",
        status: testAssignment ? testAssignment.status : "PENDING",
        result: attempt
          ? {
              attemptId: attempt._id,
              totalScore: attempt.totalScore,
              maxScore: attempt.maxScore,
              percentage: attempt.percentage,
              resultStatus: attempt.resultStatus,
            }
          : null,
      };
    });

    const testsTotal = testIds.length;
    const testsCompleted = testResults.filter((t) => t.status === "SUBMITTED").length;

    const scoreTotals = testResults.reduce(
      (acc, t) => {
        if (t.result) {
          acc.totalScore += t.result.totalScore || 0;
          acc.maxScore += t.result.maxScore || 0;
          acc.hasAny = true;
        }
        return acc;
      },
      { totalScore: 0, maxScore: 0, hasAny: false }
    );

    return {
      studentId,
      name: student ? `${student.firstName || ""} ${student.lastName || ""}`.trim() || "Unknown" : "Unknown",
      email: student?.email || null,
      assignmentStatus: assignment.status,
      testsCompleted,
      testsTotal,
      overallScore: scoreTotals.hasAny
        ? {
            totalScore: scoreTotals.totalScore,
            maxScore: scoreTotals.maxScore,
            percentage: scoreTotals.maxScore > 0 ? (scoreTotals.totalScore / scoreTotals.maxScore) * 100 : 0,
          }
        : null,
      testResults,
    };
  });

  const registered = seriesAssignments.filter((a) => a.status === "ACCEPTED").length;
  // Only counts as "completed" once every test in the series has been
  // submitted — a series with zero tests never counts anyone as completed.
  const completed = studentRows.filter(
    (s) => s.assignmentStatus === "ACCEPTED" && s.testsTotal > 0 && s.testsCompleted === s.testsTotal
  ).length;

  return {
    summary: {
      totalAssigned: seriesAssignments.length,
      registered,
      completed,
      notCompleted: registered - completed,
      totalTests: testIds.length,
      byStatus,
    },
    students: studentRows,
  };
};

export const getSeriesList = async ({ userId, search = "" } = {}) => {
  const filters = userId ? { "createdBy.userId": userId } : {};

  if (String(search || "").trim()) {
    filters.$or = [
      { title: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
    ];
  }

  return TestSeries.find(filters)
    .populate({
      path: "tests",
      select: "title totalQuestions duration visibility createdAt startTime endTime isPublished scheduleType status",
      match: { isDeleted: { $ne: 1 } },
    })
    .sort({ createdAt: -1 });
};

export const getLeaderboardSeriesList = async ({ userId = null, userRole = null, userOrganizationId = null } = {}) => {
  const series = await TestSeries.aggregate([
    {
      $match: {
        "createdBy.role": { $in: creatorRoleFilter },
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "createdBy.userId",
        foreignField: "_id",
        as: "creatorUser",
      },
    },
    {
      $unwind: {
        path: "$creatorUser",
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $lookup: {
        from: "organizations",
        localField: "creatorUser.organizationId",
        foreignField: "_id",
        as: "creatorOrganization",
      },
    },
    {
      $unwind: {
        path: "$creatorOrganization",
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $addFields: {
        creatorName: creatorNameExpression,
        creatorEmail: "$creatorUser.email",
        creatorOrganizationName: "$creatorOrganization.name",
        testsCount: { $size: { $ifNull: ["$tests", []] } },
      },
    },
    { $sort: { createdAt: -1 } },
  ]);

  // creatorUser / creatorOrganization are looked up only to filter and to
  // build the creator name/email/organization fields. They hold the creator's
  // whole user record (including the password hash and one-time codes), so
  // they must never be sent to the client.
  const stripCreatorRecords = (list) =>
    list.map(({ creatorUser: _creatorUser, creatorOrganization: _creatorOrganization, ...rest }) => rest);

  // Same reasoning as getLeaderboardTests: a student should only see a series'
  // leaderboard if they accepted at least one test within it — otherwise every
  // published admin/org series shows up regardless of assignment/acceptance.
  if (userRole === "STUDENT" && userId) {
    const seriesTestIds = series.flatMap((s) =>
      Array.isArray(s.tests) ? s.tests.map(String) : []
    );
    if (!seriesTestIds.length) return [];

    const assignments = await TestAssignment.find({
      studentId: userId,
      testId: { $in: seriesTestIds },
    })
      .select("testId acceptedAt status")
      .lean();

    const acceptedTestIds = new Set(
      assignments
        .filter((a) => a.acceptedAt && a.status !== "DECLINED")
        .map((a) => String(a.testId))
    );

    return stripCreatorRecords(
      series.filter(
        (s) => Array.isArray(s.tests) && s.tests.some((t) => acceptedTestIds.has(String(t)))
      )
    );
  }

  // Same reasoning as getLeaderboardTests: an organization should only see
  // its own series' leaderboards, plus any admin-created series that
  // specifically targeted this org — not every other org's series, and not
  // an admin's PUBLIC series just because it's technically open.
  if (userRole === "ORGANIZATION") {
    const orgId = userOrganizationId ? String(userOrganizationId) : null;
    if (!orgId) return [];

    return stripCreatorRecords(series.filter((s) => {
      const creatorOrgId = s.creatorUser?.organizationId ? String(s.creatorUser.organizationId) : null;
      const isOwnSeries = creatorOrgId === orgId;
      const isAdminSeriesTargetingUs =
        s.createdBy?.role === "IQPATH_ADMIN" &&
        s.visibility === "ORG_ONLY" &&
        Array.isArray(s.allowedOrganizations) &&
        s.allowedOrganizations.some((id) => String(id) === orgId);

      return isOwnSeries || isAdminSeriesTargetingUs;
    }));
  }

  return stripCreatorRecords(series);
};

// Create a new test that belongs to a series. The test will be marked as a series test
// and linked to the series' tests array.
export const createSeriesTest = async (seriesId, data, user) => {
  const mongoose = (await import('mongoose')).default;
  const Test = (await import('../../models/test.model.js')).default;

  const series = await TestSeries.findById(seriesId)
    .select("visibility allowedOrganizations allowedStudents")
    .lean();
  if (!series) throw new Error("Test series not found");

  // Visibility comes from the series, whatever the request sends.
  const audience = seriesAudience(series);
  const payload = {
    ...normalizeSeriesTestPayload(data),
    ...audience,
    testSeriesId: seriesId,
    isSeriesTest: true,
    maxAttempts: Number(data.maxAttempts) || 1,
    // Secure Exam Browser only when the creator explicitly asks for it.
    secureBrowserRequired: data.secureBrowserRequired === true,
    testCode: audience.visibility === 'LINK_ONLY' ? crypto.randomBytes(4).toString('hex') : null,
    createdBy: { userId: user._id || user.id, role: user.role },
  };
  await ensureCreatorOrgIncluded(payload);

  const test = await Test.create(payload);

  // add to series tests array
  await TestSeries.findByIdAndUpdate(seriesId, { $addToSet: { tests: test._id } });

  // Compute and persist status for the created series test
  test.status = computeTestStatus(test);
  await test.save();

  // A student who already accepted this series shouldn't have to separately
  // accept a test added to it afterward — auto-accept the new test for
  // everyone who's already accepted the series as a whole.
  const TestSeriesAssignment = (await import('../../models/testSeriesAssignment.model.js')).default;
  const acceptedStudentIds = await TestSeriesAssignment.find({ seriesId, status: "ACCEPTED" })
    .distinct("studentId");
  if (acceptedStudentIds.length) {
    await TestAssignment.bulkWrite(
      acceptedStudentIds.map((studentId) => ({
        updateOne: {
          filter: { testId: test._id, studentId },
          update: { $set: { status: "ACCEPTED", acceptedAt: new Date() } },
          upsert: true,
        },
      }))
    );
  }

  return test;
};

export const getAssignedSeries = async ({ studentId = null, userRole = null, search = "", studentOrgId: passedOrgId = undefined } = {}) => {
  // Company-wise tracks live in the Company Hub (always open for practice, no
  // acceptance step), so they are not part of the assigned series list.
  const filters = { ...NOT_COMPANY_SERIES_FILTER };

  if (String(search || "").trim()) {
    filters.$or = [
      { title: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
    ];
  }

  let studentOrgId = passedOrgId ? String(passedOrgId) : null;
  const UserModel = (await import("../../models/user.model.js")).default;
  if (studentId && passedOrgId === undefined) {
    const student = await UserModel.findById(studentId).select("organizationId").lean();
    studentOrgId = student?.organizationId ? String(student.organizationId) : null;
  }

  // Admin sees all series; students only see what is visible to them
  if (userRole !== "IQPATH_ADMIN" && studentId) {
    const orClauses = [
      { visibility: "PUBLIC" },
      { visibility: "SELECT_STUDENT", allowedStudents: studentId },
      { "createdBy.userId": studentId },
    ];

    if (studentOrgId) {
      orClauses.push({
        visibility: "ORG_ONLY",
        allowedOrganizations: studentOrgId,
      });
      const orgAdmins = await UserModel.find({ organizationId: studentOrgId }).distinct("_id");
      if (orgAdmins.length) {
        orClauses.push({
          "createdBy.userId": { $in: orgAdmins },
        });
      }
    }

    if (filters.$or) {
      filters.$and = [{ $or: filters.$or }, { $or: orClauses }];
      delete filters.$or;
    } else {
      filters.$or = orClauses;
    }
  }

  const seriesList = await TestSeries.find(filters)
    .select("-allowedStudents -__v")
    .populate({
      path: "tests",
      select: "title totalQuestions duration visibility createdAt startTime endTime isPublished scheduleType status companyStageOrder maxAttempts totalMarks",
      match: { isDeleted: { $ne: 1 } },
    })
    .sort({ createdAt: -1 })
    .lean();

  const Organization = (await import("../../models/organization.model.js")).default;
  const TestSeriesAssignment = (await import("../../models/testSeriesAssignment.model.js")).default;
  const orgIds = [
    ...new Set(
      seriesList.flatMap((s) => s.allowedOrganizations || []).filter(Boolean).map(String)
    ),
  ];
  const seriesIds = seriesList.map((s) => s._id);

  const [orgs, assignments] = await Promise.all([
    orgIds.length ? Organization.find({ _id: { $in: orgIds } }).select("name").lean() : Promise.resolve([]),
    studentId && seriesIds.length
      ? TestSeriesAssignment.find({
          studentId,
          seriesId: { $in: seriesIds },
        }).lean()
      : Promise.resolve([]),
  ]);

  const orgNameMap = new Map(orgs.map((o) => [String(o._id), o.name]));
  const seriesAssignmentMap = new Map(
    assignments.map((a) => [String(a.seriesId), a.status])
  );

  return seriesList
    .map((s) => {
      let orgName = null;
      if (Array.isArray(s.allowedOrganizations) && s.allowedOrganizations.length) {
        orgName = orgNameMap.get(String(s.allowedOrganizations[0]));
      }
      const assignmentStatus = seriesAssignmentMap.get(String(s._id)) || "PENDING";
      const publishedTests = Array.isArray(s.tests) ? s.tests.filter((t) => t && t.isPublished !== false) : [];
      const now = new Date();
      const isExpired = publishedTests.length > 0 && publishedTests.every(
        (t) => (t.scheduleType === "FIXED" && t.endTime && now > new Date(t.endTime)) || (t.endTime && now > new Date(t.endTime))
      );
      return {
        ...s,
        id: String(s._id),
        organizationName: orgName || null,
        testsCount: Array.isArray(s.tests) ? s.tests.length : 0,
        assignmentStatus,
        isExpired,
      };
    })
    .filter((s) => userRole === "IQPATH_ADMIN" || (s.assignmentStatus !== "DECLINED" && s.assignmentStatus !== "HIDDEN"));
};
