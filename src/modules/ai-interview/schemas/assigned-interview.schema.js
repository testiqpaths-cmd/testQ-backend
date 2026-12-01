import mongoose from "mongoose";

const { Schema, model, Types } = mongoose;

/**
 * An AI interview an admin or organization assigns to students, the same
 * way a test is assigned. It stores the interview setup only; each attempt
 * is a normal InterviewSession created when the student starts it, linked
 * back through InterviewSession.assignedInterviewId.
 *
 * Audience (same rules as tests):
 *   PUBLIC          every student (admin only)
 *   ORG_ONLY        students of allowedOrganizations (an organization's own
 *                   "All my students" is stored this way)
 *   SELECT_STUDENT  only allowedStudents
 */
const assignedInterviewSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, default: "", maxlength: 2000 },

    // Interview setup, passed to createCustomInterview for every attempt.
    role: { type: String, required: true, trim: true },
    experienceLevel: { type: String, trim: true, default: "Fresher" },
    company: { type: String, trim: true, default: "" },
    techStack: { type: [String], default: [] },
    interviewTypes: { type: [String], default: ["technical"] },
    difficulty: {
      type: String,
      enum: ["EASY", "MEDIUM", "HARD", "ADAPTIVE"],
      default: "ADAPTIVE",
    },
    duration: { type: Number, min: 5, max: 120, default: 30 },
    questionCount: { type: Number, min: 3, max: 30, default: null },

    visibility: {
      type: String,
      enum: ["PUBLIC", "ORG_ONLY", "SELECT_STUDENT"],
      required: true,
    },
    allowedOrganizations: [{ type: Types.ObjectId, ref: "Organization" }],
    allowedStudents: [{ type: Types.ObjectId, ref: "User" }],

    // Optional window. No startTime = open now, no endTime = never closes.
    startTime: { type: Date, default: null },
    endTime: { type: Date, default: null },
    maxAttempts: { type: Number, min: 1, max: 10, default: 1 },

    createdBy: {
      userId: { type: Types.ObjectId, ref: "User", required: true },
      role: { type: String, enum: ["IQPATH_ADMIN", "ORGANIZATION"], required: true },
    },
    // The creating organization (null for admins). Scopes the manage list.
    organizationId: { type: Types.ObjectId, ref: "Organization", default: null },

    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

assignedInterviewSchema.index({ isDeleted: 1, visibility: 1, createdAt: -1 });
assignedInterviewSchema.index({ allowedStudents: 1 });
assignedInterviewSchema.index({ allowedOrganizations: 1 });
assignedInterviewSchema.index({ "createdBy.userId": 1, createdAt: -1 });
assignedInterviewSchema.index({ organizationId: 1, createdAt: -1 });

export const AssignedInterview =
  mongoose.models.AssignedInterview || model("AssignedInterview", assignedInterviewSchema);

export default AssignedInterview;
