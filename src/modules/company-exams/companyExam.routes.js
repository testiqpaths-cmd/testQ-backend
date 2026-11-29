import { Router } from "express";
import { authMiddleware } from "../../common/middlewares/auth.middleware.js";
import { roleMiddleware } from "../../common/middlewares/role.middleware.js";
import { featureMiddleware } from "../../common/middlewares/feature.middleware.js";
import {
  getCompanies,
  getCompanyTracks,
  getCompanyResults,
  startCompanyTrackAttempt,
  getCompanyTrackAttempt,
  getCompanyTrackAttemptById,
  getCompanyTrackAdminAnalytics,
  retakeCompanyTrackAttempt,
  launchCompanyInterviewRound,
} from "./companyExam.controller.js";

const router = Router();

// Browsing company tracks needs COMPANY_WISE_TEST enabled on the student's
// plan (or their organization's per-student allowance). Remaining quota
// isn't required to browse; new drives are metered in the controller.
// Past results and attempt details stay readable. Admin/organization
// accounts use these routes for management and aren't gated here.
const companyFeatureAccess = featureMiddleware("COMPANY_WISE_TEST", false, { enforceLimit: false });
const studentCompanyAccess = (req, res, next) =>
  req.user?.role === "STUDENT" ? companyFeatureAccess(req, res, next) : next();

// Student Company Exam portal endpoints
router.get("/companies", authMiddleware, studentCompanyAccess, getCompanies);
router.get("/company/:slug/tracks", authMiddleware, studentCompanyAccess, getCompanyTracks);
router.get("/results", authMiddleware, getCompanyResults);

// Admin & Organization Company Track Analytics
router.get(
  "/admin/analytics",
  authMiddleware,
  roleMiddleware("IQPATH_ADMIN", "ORGANIZATION"),
  getCompanyTrackAdminAnalytics
);

// Individual track attempt detail with ownership enforcement
router.get("/attempts/:attemptId", authMiddleware, getCompanyTrackAttemptById);

// Track attempt and progression lifecycle endpoints
router.post("/tracks/:trackId/start", authMiddleware, startCompanyTrackAttempt);
router.get("/tracks/:trackId/attempt", authMiddleware, getCompanyTrackAttempt);
router.post("/tracks/:trackId/retake", authMiddleware, retakeCompanyTrackAttempt);

import { resumeUpload } from "../ai-interview/middlewares/resume-upload.middleware.js";

// AI Interview round launch endpoints (supports direct launch or resume upload)
router.post(
  "/tracks/:trackId/rounds/:roundOrder/interview/launch",
  authMiddleware,
  resumeUpload.single("resume"),
  launchCompanyInterviewRound
);
router.post(
  "/tracks/:trackId/interview/launch",
  authMiddleware,
  resumeUpload.single("resume"),
  launchCompanyInterviewRound
);

export default router;
