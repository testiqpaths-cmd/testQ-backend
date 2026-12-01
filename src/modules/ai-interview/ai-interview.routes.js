import express from "express";
import { authMiddleware } from "../../common/middlewares/auth.middleware.js";
import { roleMiddleware } from "../../common/middlewares/role.middleware.js";
import { featureMiddleware } from "../../common/middlewares/feature.middleware.js";
import { validate } from "../../common/middlewares/validate.middleware.js";
import { createCustomInterviewSchema } from "./dto/create-interview.dto.js";
import { resumeInterviewSchema } from "./dto/resume-interview.dto.js";
import { submitAnswerSchema } from "./dto/submit-answer.dto.js";
import { integritySignalsSchema } from "./dto/integrity-signal.dto.js";
import { aiInterviewController } from "./controllers/ai-interview.controller.js";
import { assignedInterviewService } from "./services/assigned-interview.service.js";
import { resumeUpload } from "./middlewares/resume-upload.middleware.js";
import { audioUpload } from "./middlewares/audio-upload.middleware.js";

const router = express.Router();

// Direct fast audio stream for HTML5 audio tags (keyed by SHA256 audio hash, zero auth friction for media playback)
router.get("/audio/stream/:audioHash", aiInterviewController.streamQuestionAudio);

// All AI Interview routes require authentication and the AI_INTERVIEW
// plan feature (seeded enabled on every plan for now — see
// database/migrations/seed-ai-interview-feature.js — so this is the gating
// hook, not an active restriction yet).
router.use(authMiddleware);
// Plan must include AI interviews, but don't require remaining quota here:
// that would block loading/starting/answering/viewing a session that used
// the user's last slot. Quota is enforced on the create routes below.
const aiInterviewGate = featureMiddleware("AI_INTERVIEW", false, { enforceLimit: false });
// An interview assigned by an admin/organization doesn't need the student's
// own plan to include AI interviews: its session routes (/:id/... and
// /sessions/:id/...) pass when the plan check fails and the session is the
// user's own assigned attempt.
const SESSION_PATH = /^\/(?:sessions\/)?([^/]+)(?:\/|$)/;
router.use((req, res, next) => {
  aiInterviewGate(req, res, async (err) => {
    if (!err) return next();
    try {
      const sessionId = err.statusCode === 402 ? SESSION_PATH.exec(req.path)?.[1] : null;
      if (sessionId && (await assignedInterviewService.isOwnAssignedSession(sessionId, req.user?._id))) {
        return next();
      }
    } catch {
      // fall through to the original denial
    }
    next(err);
  });
});

// Org/Admin monitoring — must precede the "/:id" catch-all
const orgOnly = roleMiddleware("ORGANIZATION", "IQPATH_ADMIN");
const adminOnly = roleMiddleware("IQPATH_ADMIN");
router.get("/admin/analytics", orgOnly, aiInterviewController.getAdminAnalytics);
router.get("/org/overview", orgOnly, aiInterviewController.getOrgOverview);
router.get("/org/students/:studentId", orgOnly, aiInterviewController.getStudentInterviews);

// Path B: Set up custom interview
router.post(
  "/custom",
  featureMiddleware("AI_INTERVIEW", true),
  validate(createCustomInterviewSchema),
  aiInterviewController.createCustomInterview
);

// Alias for frontend compatibility (POST /ai-interview/sessions)
router.post(
  "/sessions",
  featureMiddleware("AI_INTERVIEW", true),
  validate(createCustomInterviewSchema),
  aiInterviewController.createCustomInterview
);

// Path A: Set up interview with resume — accepts either a multipart file
// upload (`resume` field) or a JSON body with `resumeId` pointing at a
// previously uploaded resume. resumeUpload.single() passes non-multipart
// requests straight through, so one route serves both.
router.post(
  "/resume",
  featureMiddleware("AI_INTERVIEW", true),
  resumeUpload.single("resume"),
  validate(resumeInterviewSchema),
  aiInterviewController.createResumeInterview
);

// Resume standalone upload & analysis (used by the resume flow before
// session launch) — returns full analysis AND persists the resume.
router.post(
  "/resume/upload",
  resumeUpload.single("resume"),
  aiInterviewController.parseResumeOnly
);

// Recommendations
router.post("/recommendation", aiInterviewController.getRecommendedSetup);

// Aggregated dashboard across the candidate's completed interviews
// (single-segment path — must precede the "/:id" catch-all below)
router.get("/dashboard", aiInterviewController.getDashboard);

// Most recently uploaded resume for this candidate
router.get("/resume", aiInterviewController.getSavedResume);

// Candidate interview history
router.get("/history", aiInterviewController.getHistory);

// The candidate's own cross-interview topic/concept mastery rollup
router.get("/concept-history", aiInterviewController.getConceptHistory);

// Start interview session & generate first question
router.post("/sessions/:id/start", aiInterviewController.startInterview);
router.post("/:id/start", aiInterviewController.startInterview);

// Submit answer for active question turn
router.post(
  "/sessions/:id/answers",
  validate(submitAnswerSchema),
  aiInterviewController.submitAnswer
);
router.post(
  "/sessions/:id/answer",
  validate(submitAnswerSchema),
  aiInterviewController.submitAnswer
);
router.post(
  "/:id/answer",
  validate(submitAnswerSchema),
  aiInterviewController.submitAnswer
);

// Fast Interaction Pipeline (Submit Answer + Process Next Action in single call)
router.post(
  "/sessions/:id/submit-and-next",
  validate(submitAnswerSchema),
  aiInterviewController.submitAnswerAndNext
);
router.post(
  "/:id/submit-and-next",
  validate(submitAnswerSchema),
  aiInterviewController.submitAnswerAndNext
);

// Trigger answer analysis for active turn
router.post("/sessions/:id/analyze-answer", aiInterviewController.analyzeAnswer);
router.post("/:id/analyze-answer", aiInterviewController.analyzeAnswer);

// Next Action / Adaptive Turn Transition
router.post("/sessions/:id/next", aiInterviewController.nextAction);
router.post("/:id/next", aiInterviewController.nextAction);

// Force-finish an interview and return its scored results
router.post("/sessions/:id/complete", aiInterviewController.completeInterview);
router.post("/:id/complete", aiInterviewController.completeInterview);

// Full scored results + per-question feedback for a completed interview
// (more specific than "/:id" — must precede it)
router.get("/sessions/:id/details", aiInterviewController.getInterviewResults);
router.get("/:id/details", aiInterviewController.getInterviewResults);

// Downloadable PDF / Excel of the same results (?format=pdf|excel)
router.get("/sessions/:id/report", aiInterviewController.downloadInterviewReport);
router.get("/:id/report", aiInterviewController.downloadInterviewReport);

// Proctoring / integrity signals — candidate posts a batch, owner/org/admin reads
router.post(
  "/sessions/:id/integrity-signals",
  validate(integritySignalsSchema),
  aiInterviewController.recordIntegritySignals
);
router.post(
  "/:id/integrity-signals",
  validate(integritySignalsSchema),
  aiInterviewController.recordIntegritySignals
);
router.get("/sessions/:id/integrity-signals", aiInterviewController.getIntegritySignals);
router.get("/:id/integrity-signals", aiInterviewController.getIntegritySignals);

// Text-to-speech narration for a question turn (lazy, cached in Cloudinary)
router.get("/sessions/:id/question-audio", aiInterviewController.getQuestionAudio);
router.get("/:id/question-audio", aiInterviewController.getQuestionAudio);

// Server-side speech-to-text for one recorded answer (multipart: audio)
router.post(
  "/sessions/:id/transcribe",
  audioUpload.single("audio"),
  aiInterviewController.transcribeAudio
);
router.post("/:id/transcribe", audioUpload.single("audio"), aiInterviewController.transcribeAudio);

// Shareable one-time interview links
router.get("/join/:token", aiInterviewController.peekShareLink);
router.post("/join/:token", aiInterviewController.consumeShareLink);
router.post("/sessions/:id/share", aiInterviewController.createShareLink);
router.delete("/sessions/:id/share", aiInterviewController.revokeShareLink);

// Session state
router.get("/sessions/:id", aiInterviewController.getSession);
router.get("/:id", aiInterviewController.getSession);

export default router;
