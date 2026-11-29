import crypto from "crypto";
import { ApiError } from "../exceptions/ApiError.js";
import Feature from "../../modules/subscription/models/Feature.model.js";
import { checkFeatureAccess } from "../../modules/subscription/services/subscription.service.js";

/**
 * Middleware to restrict access based on feature availability in the user's plan.
 * @param {string} featureKey - The unique key of the feature to check (e.g., 'IQ_ROOM', 'CREATE_TEST')
 * @param {boolean} incrementUsage - Whether to increment the usage count for this feature on this request
 * @param {{ enforceLimit?: boolean }} [opts] - enforceLimit=false only checks the plan includes the
 *   feature, without requiring remaining quota (for accessing already-created resources).
 *   skipIfUnconfigured=true lets the request through while the Feature document doesn't exist
 *   at all (a newly introduced gate whose seed migration hasn't run yet). A feature that exists
 *   but is inactive or off on the plan is still denied.
 */
export const featureMiddleware = (featureKey, incrementUsage = false, { enforceLimit = true, skipIfUnconfigured = false } = {}) => {
  return async (req, res, next) => {
    try {
      const userId = req.user?._id;

      if (!userId) {
        throw new ApiError(401, "Unauthorized access. User not found.");
      }

      if (skipIfUnconfigured && !(await Feature.exists({ key: featureKey }))) {
        return next();
      }

      const reservationId = incrementUsage ? crypto.randomUUID() : null;

      // Check if user has access (will throw ApiError 402 if denied/limit reached)
      await checkFeatureAccess(
        userId,
        featureKey,
        incrementUsage ? 1 : 0,
        reservationId,
        { skipLimitCheck: !incrementUsage && !enforceLimit }
      );

      if (reservationId) {
        req.featureReservation = {
          reservationId,
          featureKey,
          userId,
          count: 1,
          released: false,
        };
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};
