import express from "express";
import { authMiddleware } from "../../common/middlewares/auth.middleware.js";
import { roleMiddleware } from "../../common/middlewares/role.middleware.js";
import { featureMiddleware } from "../../common/middlewares/feature.middleware.js";
import { validate } from "../../common/middlewares/validate.middleware.js";
import {
  createAssignedInterviewSchema,
  updateAssignedInterviewSchema,
} from "./dto/assigned-interview.dto.js";
import { assignedInterviewService } from "./services/assigned-interview.service.js";
import {
  commitFeatureUsage,
  releaseFeatureUsage,
} from "../subscription/services/subscription.service.js";

/**
 * AI interviews assigned by an admin / organization, mounted at
 * /ai-interview/assigned ahead of the main AI interview router so the
 * AI_INTERVIEW plan gate does not apply: managers are limited by
 * ASSIGN_AI_INTERVIEW instead, and students take assigned interviews
 * without using their own AI Interview quota.
 */
const router = express.Router();
router.use(authMiddleware);

const managerOnly = roleMiddleware("IQPATH_ADMIN", "ORGANIZATION");
const studentOnly = roleMiddleware("STUDENT");

const handle = (fn, status = 200) => async (req, res, next) => {
  try {
    const data = await fn(req);
    res.status(status).json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// ── Student ──
router.get(
  "/my",
  studentOnly,
  handle((req) => assignedInterviewService.listForStudent(req.user))
);
router.post(
  "/:id/start",
  studentOnly,
  handle((req) => assignedInterviewService.startForStudent(req.params.id, req.user))
);

// ── Admin / organization ──
router.post(
  "/",
  managerOnly,
  validate(createAssignedInterviewSchema),
  // 1 use = 1 assigned interview created. skipIfUnconfigured keeps this open
  // until seed-assign-ai-interview-feature.js has been run.
  featureMiddleware("ASSIGN_AI_INTERVIEW", true, { skipIfUnconfigured: true }),
  async (req, res, next) => {
    try {
      const data = await assignedInterviewService.create(req.body, req.user);
      await commitFeatureUsage(req, data.id, "AssignedInterview");
      res.status(201).json({ success: true, message: "Interview assigned.", data });
    } catch (err) {
      await releaseFeatureUsage(req);
      next(err);
    }
  }
);
router.get(
  "/",
  managerOnly,
  handle((req) => assignedInterviewService.listForManager(req.user, req.query))
);
router.get(
  "/:id",
  managerOnly,
  handle((req) => assignedInterviewService.getForManager(req.params.id, req.user, req.query))
);
router.patch(
  "/:id",
  managerOnly,
  validate(updateAssignedInterviewSchema),
  handle((req) => assignedInterviewService.update(req.params.id, req.body, req.user))
);
router.delete(
  "/:id",
  managerOnly,
  handle((req) => assignedInterviewService.remove(req.params.id, req.user))
);

export default router;
