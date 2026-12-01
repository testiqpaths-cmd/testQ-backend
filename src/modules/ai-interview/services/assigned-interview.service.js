import mongoose from "mongoose";
import { AssignedInterview } from "../schemas/assigned-interview.schema.js";
import { InterviewSession } from "../schemas/interview-session.schema.js";
import { interviewSessionService } from "./interview-session.service.js";
import { resolveAllowedStudents } from "../../test-management/utils/visibility.js";
import UserModel from "../../../models/user.model.js";
import { ApiError } from "../../../common/exceptions/ApiError.js";
import logger from "../../../config/logger.js";

const { isValidObjectId } = mongoose;

// A session in one of these states is over; any other state can be resumed.
const FINISHED_STATES = ["COMPLETED", "EVALUATING", "EVALUATED", "CANCELLED", "EXPIRED"];
const SCORED_STATES = ["COMPLETED", "EVALUATING", "EVALUATED"];

const MANAGE_MAX_LIMIT = 50;
const STUDENT_PAGE_MAX_LIMIT = 50;

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const toId = (value) => (value ? String(value) : null);

const badRequest = (message) => new ApiError(400, message);

/** The organization an ORGANIZATION / STUDENT user belongs to. */
const getUserOrgId = async (user) => {
  if (user?.organizationId) return String(user.organizationId);
  const dbUser = await UserModel.findById(user._id).select("organizationId").lean();
  return dbUser?.organizationId ? String(dbUser.organizationId) : null;
};

const assertWindow = (startTime, endTime, { requireFutureEnd = true } = {}) => {
  if (startTime && endTime && endTime.getTime() <= startTime.getTime()) {
    throw badRequest("End time must be after the start time.");
  }
  if (requireFutureEnd && endTime && endTime.getTime() <= Date.now()) {
    throw badRequest("End time must be in the future.");
  }
};

/** Mongo filter for the assigned interviews a student can see. */
const studentVisibilityFilter = (studentId, orgId) => {
  const audience = [
    { visibility: "PUBLIC" },
    { visibility: "SELECT_STUDENT", allowedStudents: new mongoose.Types.ObjectId(studentId) },
  ];
  if (orgId) {
    audience.push({
      visibility: "ORG_ONLY",
      allowedOrganizations: new mongoose.Types.ObjectId(orgId),
    });
  }
  return { isDeleted: false, $or: audience };
};

/** Mongo filter for the students an assigned interview targets. */
const audienceStudentFilter = (assignment) => {
  const base = { role: "STUDENT", isDeleted: false };
  if (assignment.visibility === "SELECT_STUDENT") {
    return { ...base, _id: { $in: assignment.allowedStudents || [] } };
  }
  if (assignment.visibility === "ORG_ONLY") {
    return { ...base, organizationId: { $in: assignment.allowedOrganizations || [] } };
  }
  return base;
};

/**
 * Where a student stands on one assigned interview, from its window and the
 * student's attempts (newest first).
 */
export const deriveStudentStatus = (assignment, attempts, now = new Date()) => {
  const maxAttempts = assignment.maxAttempts || 1;
  const used = attempts.length;
  const active = attempts.find((s) => !FINISHED_STATES.includes(s.interviewState)) || null;
  const completed = attempts.filter((s) => SCORED_STATES.includes(s.interviewState));
  const latestCompleted = completed[0] || null;
  const notStarted = assignment.startTime && now < new Date(assignment.startTime);
  const ended = assignment.endTime && now > new Date(assignment.endTime);

  let status;
  if (active) status = "IN_PROGRESS";
  else if (notStarted) status = "UPCOMING";
  else if (used >= maxAttempts) status = completed.length ? "COMPLETED" : "CLOSED";
  else if (ended) status = completed.length ? "COMPLETED" : "MISSED";
  else status = "AVAILABLE";

  return {
    status,
    attemptsUsed: used,
    attemptsLeft: Math.max(maxAttempts - used, 0),
    canStart: status === "AVAILABLE",
    canResume: status === "IN_PROGRESS",
    activeSessionId: active?.interviewId || null,
    latestSessionId: latestCompleted?.interviewId || attempts[0]?.interviewId || null,
    latestScore: latestCompleted?.resultsSummary?.score ?? null,
    lastAttemptAt: attempts[0]?.createdAt || null,
  };
};

const publicFields = (a) => ({
  id: String(a._id),
  title: a.title,
  description: a.description,
  role: a.role,
  experienceLevel: a.experienceLevel,
  company: a.company,
  techStack: a.techStack,
  interviewTypes: a.interviewTypes,
  difficulty: a.difficulty,
  duration: a.duration,
  questionCount: a.questionCount,
  startTime: a.startTime,
  endTime: a.endTime,
  maxAttempts: a.maxAttempts,
  createdAt: a.createdAt,
});

// One start at a time per student+assignment, so a double click can't create
// two sessions and burn two attempts.
const startLocks = new Map();
const withStartLock = async (key, fn) => {
  while (startLocks.has(key)) {
    await startLocks.get(key).catch(() => {});
  }
  const run = fn();
  startLocks.set(key, run);
  try {
    return await run;
  } finally {
    startLocks.delete(key);
  }
};

export class AssignedInterviewService {
  /** Admin / organization: create and notify the audience. */
  async create(payload, user) {
    const { startTime = null, endTime = null } = payload;
    assertWindow(startTime, endTime);

    let visibility = payload.visibility;
    let allowedOrganizations = [];
    let allowedStudents = [];
    let organizationId = null;

    if (user.role === "ORGANIZATION") {
      organizationId = await getUserOrgId(user);
      if (!organizationId) throw badRequest("Your account is not linked to an organization.");
      // An organization reaches only its own students: "All" means its org.
      if (visibility === "PUBLIC" || visibility === "ORG_ONLY") {
        visibility = "ORG_ONLY";
        allowedOrganizations = [organizationId];
      }
    } else if (visibility === "ORG_ONLY") {
      allowedOrganizations = [...new Set(payload.allowedOrganizations.filter(isValidObjectId))];
      if (!allowedOrganizations.length) throw badRequest("Select at least one organization.");
    }

    if (visibility === "SELECT_STUDENT") {
      try {
        allowedStudents = await resolveAllowedStudents("SELECT_STUDENT", payload.allowedStudents, user);
      } catch (err) {
        throw badRequest(err.message);
      }
    }

    const assignment = await AssignedInterview.create({
      title: payload.title,
      description: payload.description,
      role: payload.role,
      experienceLevel: payload.experienceLevel,
      company: payload.company,
      techStack: payload.techStack,
      interviewTypes: payload.interviewTypes,
      difficulty: payload.difficulty,
      duration: payload.duration,
      questionCount: payload.questionCount ?? null,
      visibility,
      allowedOrganizations,
      allowedStudents,
      startTime,
      endTime,
      maxAttempts: payload.maxAttempts,
      createdBy: { userId: user._id, role: user.role },
      organizationId,
    });

    logger.info(`AssignedInterview ${assignment._id} created by ${user._id} (${visibility})`);
    this.#notifyStudents(assignment, user);
    return publicFields(assignment);
  }

  async #notifyStudents(assignment, user) {
    try {
      const { dispatchNotificationToStudents } = await import(
        "../../notification/notification.service.js"
      );
      await dispatchNotificationToStudents(
        { _id: user._id, role: user.role, organizationId: assignment.organizationId },
        {
          title: "New AI interview assigned",
          message: `"${assignment.title}" (${assignment.role}, ${assignment.duration} min) has been assigned to you.`,
          type: "SYSTEM",
          link: "/student/dashboard/assignedTest",
          metadata: { assignedInterviewId: String(assignment._id) },
        },
        {
          visibility: assignment.visibility,
          allowedStudents: assignment.allowedStudents,
          allowedOrganizations: assignment.allowedOrganizations,
        }
      );
    } catch (err) {
      logger.warn(`Assigned interview notification failed: ${err.message}`);
    }
  }

  async #loadForManager(id, user) {
    if (!isValidObjectId(id)) throw new ApiError(404, "Assigned interview not found.");
    const assignment = await AssignedInterview.findOne({ _id: id, isDeleted: false });
    if (!assignment) throw new ApiError(404, "Assigned interview not found.");
    if (user.role === "ORGANIZATION") {
      const orgId = await getUserOrgId(user);
      if (!orgId || toId(assignment.organizationId) !== orgId) {
        throw new ApiError(403, "You can only manage your organization's interviews.");
      }
    }
    return assignment;
  }

  /** Admin / organization: paginated list (newest first) with progress counts. */
  async listForManager(user, query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 10, 1), MANAGE_MAX_LIMIT);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);

    const filter = { isDeleted: false };
    if (user.role === "ORGANIZATION") {
      const orgId = await getUserOrgId(user);
      if (!orgId) return { items: [], total: 0, page, limit, totalPages: 1 };
      filter.organizationId = orgId;
    }
    const search = String(query.search || "").trim();
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ title: rx }, { role: rx }, { company: rx }];
    }

    const [items, total] = await Promise.all([
      AssignedInterview.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("allowedOrganizations", "name")
        .lean(),
      AssignedInterview.countDocuments(filter),
    ]);

    const ids = items.map((a) => a._id);
    const [progress, audienceCounts] = await Promise.all([
      ids.length
        ? InterviewSession.aggregate([
            { $match: { assignedInterviewId: { $in: ids } } },
            {
              $group: {
                _id: "$assignedInterviewId",
                students: { $addToSet: "$userId" },
                completedStudents: {
                  $addToSet: {
                    $cond: [{ $in: ["$interviewState", SCORED_STATES] }, "$userId", "$$REMOVE"],
                  },
                },
                scores: {
                  $push: {
                    $cond: [
                      { $in: ["$interviewState", SCORED_STATES] },
                      "$resultsSummary.score",
                      "$$REMOVE",
                    ],
                  },
                },
              },
            },
          ])
        : [],
      Promise.all(items.map((a) => UserModel.countDocuments(audienceStudentFilter(a)))),
    ]);

    const progressById = new Map(progress.map((p) => [String(p._id), p]));
    const now = new Date();

    return {
      items: items.map((a, i) => {
        const p = progressById.get(String(a._id));
        const scores = (p?.scores || []).filter((s) => typeof s === "number");
        return {
          ...publicFields(a),
          visibility: a.visibility,
          organizations: (a.allowedOrganizations || []).map((o) => ({ id: String(o._id), name: o.name })),
          createdByRole: a.createdBy?.role,
          windowStatus:
            a.startTime && now < a.startTime ? "UPCOMING" : a.endTime && now > a.endTime ? "ENDED" : "OPEN",
          assignedCount: audienceCounts[i],
          startedCount: p?.students?.length || 0,
          completedCount: p?.completedStudents?.length || 0,
          averageScore: scores.length
            ? Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length)
            : null,
        };
      }),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  /** Admin / organization: one interview and its students' progress (paginated). */
  async getForManager(id, user, query = {}) {
    const assignment = await this.#loadForManager(id, user);
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), STUDENT_PAGE_MAX_LIMIT);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);

    const studentFilter = audienceStudentFilter(assignment);
    const search = String(query.search || "").trim();
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      studentFilter.$or = [{ firstName: rx }, { lastName: rx }, { email: rx }];
    }

    const [students, total] = await Promise.all([
      UserModel.find(studentFilter)
        .select("firstName lastName email organizationId")
        .sort({ firstName: 1, lastName: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      UserModel.countDocuments(studentFilter),
    ]);

    const sessions = students.length
      ? await InterviewSession.find({
          assignedInterviewId: assignment._id,
          userId: { $in: students.map((s) => s._id) },
        })
          .select("userId interviewId interviewState createdAt resultsSummary.score")
          .sort({ createdAt: -1 })
          .lean()
      : [];
    const byStudent = new Map();
    for (const s of sessions) {
      const key = String(s.userId);
      if (!byStudent.has(key)) byStudent.set(key, []);
      byStudent.get(key).push(s);
    }

    const plain = assignment.toObject();
    await assignment.populate("allowedOrganizations", "name");
    return {
      interview: {
        ...publicFields(plain),
        visibility: plain.visibility,
        organizations: (assignment.allowedOrganizations || []).map((o) => ({
          id: String(o._id),
          name: o.name,
        })),
      },
      students: students.map((s) => ({
        id: String(s._id),
        name: [s.firstName, s.lastName].filter(Boolean).join(" ") || s.email,
        email: s.email,
        ...deriveStudentStatus(plain, byStudent.get(String(s._id)) || []),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  async update(id, payload, user) {
    const assignment = await this.#loadForManager(id, user);
    const startTime = payload.startTime !== undefined ? payload.startTime : assignment.startTime;
    const endTime = payload.endTime !== undefined ? payload.endTime : assignment.endTime;
    // Only a changed end time has to be in the future.
    assertWindow(startTime, endTime, { requireFutureEnd: payload.endTime !== undefined });

    for (const key of ["title", "description", "maxAttempts"]) {
      if (payload[key] !== undefined) assignment[key] = payload[key];
    }
    assignment.startTime = startTime;
    assignment.endTime = endTime;
    await assignment.save();
    return publicFields(assignment);
  }

  /** Soft delete: hides it from students; past attempts and results stay. */
  async remove(id, user) {
    const assignment = await this.#loadForManager(id, user);
    assignment.isDeleted = true;
    await assignment.save();
    return { deleted: true };
  }

  /** Student: every assigned interview they can see, newest first, with status. */
  async listForStudent(user) {
    const orgId = await getUserOrgId(user);
    const assignments = await AssignedInterview.find(studentVisibilityFilter(user._id, orgId))
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    if (!assignments.length) return [];

    const sessions = await InterviewSession.find({
      userId: user._id,
      assignedInterviewId: { $in: assignments.map((a) => a._id) },
    })
      .select("assignedInterviewId interviewId interviewState createdAt resultsSummary.score")
      .sort({ createdAt: -1 })
      .lean();
    const byAssignment = new Map();
    for (const s of sessions) {
      const key = String(s.assignedInterviewId);
      if (!byAssignment.has(key)) byAssignment.set(key, []);
      byAssignment.get(key).push(s);
    }

    const creatorOrgIds = [...new Set(assignments.map((a) => toId(a.organizationId)).filter(Boolean))];
    const orgNames = new Map();
    if (creatorOrgIds.length) {
      const Organization = (await import("../../../models/organization.model.js")).default;
      const orgs = await Organization.find({ _id: { $in: creatorOrgIds } }).select("name").lean();
      orgs.forEach((o) => orgNames.set(String(o._id), o.name));
    }

    return assignments.map((a) => ({
      ...publicFields(a),
      assignedBy: a.organizationId ? orgNames.get(String(a.organizationId)) || "Your organization" : "IQ Path",
      ...deriveStudentStatus(a, byAssignment.get(String(a._id)) || []),
    }));
  }

  /**
   * Student: start an attempt (or resume the unfinished one). Does not use
   * the student's own AI Interview quota.
   */
  async startForStudent(id, user) {
    if (!isValidObjectId(id)) throw new ApiError(404, "Assigned interview not found.");
    const orgId = await getUserOrgId(user);
    const assignment = await AssignedInterview.findOne({
      _id: id,
      ...studentVisibilityFilter(user._id, orgId),
    }).lean();
    if (!assignment) throw new ApiError(404, "This interview is not assigned to you.");

    return withStartLock(`${id}:${user._id}`, async () => {
      const attempts = await InterviewSession.find({
        assignedInterviewId: assignment._id,
        userId: user._id,
      })
        .select("interviewId interviewState createdAt resultsSummary.score")
        .sort({ createdAt: -1 })
        .lean();
      const state = deriveStudentStatus(assignment, attempts);

      if (state.canResume) return { sessionId: state.activeSessionId, resumed: true };
      if (state.status === "UPCOMING") {
        throw badRequest(`This interview opens at ${new Date(assignment.startTime).toISOString()}.`);
      }
      if (state.status === "MISSED") throw badRequest("This interview has closed.");
      if (!state.canStart) throw badRequest("You have used all attempts for this interview.");

      const session = await interviewSessionService.createCustomInterview(user._id, {
        role: assignment.role,
        experienceLevel: assignment.experienceLevel,
        company: assignment.company,
        techStack: assignment.techStack,
        interviewTypes: assignment.interviewTypes,
        difficulty: assignment.difficulty,
        duration: assignment.duration,
        questionCount: assignment.questionCount || undefined,
        assignedInterviewId: assignment._id,
      });
      logger.info(
        `Assigned interview ${assignment._id}: attempt ${state.attemptsUsed + 1} started by ${user._id} (${session.interviewId})`
      );
      return { sessionId: session.interviewId, resumed: false };
    });
  }

  /**
   * True when `sessionId` (interviewId or _id) is the user's own attempt at
   * an assigned interview. Lets those sessions run even when the student's
   * plan doesn't include AI interviews.
   */
  async isOwnAssignedSession(sessionId, userId) {
    if (!sessionId || !userId) return false;
    const query = String(sessionId).startsWith("int-")
      ? { interviewId: sessionId }
      : isValidObjectId(sessionId)
      ? { _id: sessionId }
      : null;
    if (!query) return false;
    return Boolean(
      await InterviewSession.exists({ ...query, userId, assignedInterviewId: { $ne: null } })
    );
  }
}

export const assignedInterviewService = new AssignedInterviewService();
export default assignedInterviewService;
