/**
 * One-off, idempotent migration: adds the ASSIGN_AI_INTERVIEW plan feature.
 *
 *  - ASSIGN_AI_INTERVIEW (USAGE): 1 use = 1 AI interview an organization
 *    assigns to its students. Admins are never limited.
 *  - Every ORGANIZATION plan without a row gets one: enabled, unlimited
 *    (limit null), so organizations can assign right away. Set a limit in
 *    Subscriptions > Plans > Features. Existing rows are never changed.
 *  - Students taking an assigned interview never use their own AI_INTERVIEW
 *    quota, so student plans get no row.
 *
 * Until this runs, POST /ai-interview/assigned is open to organizations
 * (skipIfUnconfigured), just unlimited.
 *
 * Usage:
 *   node src/database/migrations/seed-assign-ai-interview-feature.js           # apply
 *   node src/database/migrations/seed-assign-ai-interview-feature.js --dry-run # report only
 */
import mongoose from "mongoose";
import env from "../../config/env.js";
import "../../modules/subscription/models/Role.model.js"; // registered for populate("roleId")
import Plan from "../../modules/subscription/models/Plan.model.js";
import Feature from "../../modules/subscription/models/Feature.model.js";
import PlanFeature from "../../modules/subscription/models/PlanFeature.model.js";

const DRY_RUN = process.argv.includes("--dry-run");
const FEATURE = {
  key: "ASSIGN_AI_INTERVIEW",
  displayName: "Assign AI Interviews",
  description: "AI interviews an organization assigns to its students",
  category: "Interview",
  type: "USAGE",
};

const log = (...args) => console.log(DRY_RUN ? "[dry-run]" : "", ...args);

async function run() {
  await mongoose.connect(env.MONGO_URI);
  console.log("Connected to", mongoose.connection.name, DRY_RUN ? "(dry run, no writes)" : "");

  let feature = await Feature.findOne({ key: FEATURE.key });
  if (feature) {
    log(`Feature ${FEATURE.key}: exists (type ${feature.type})`);
    if (feature.type !== "USAGE") {
      log(`Feature ${FEATURE.key}: type ${feature.type} -> USAGE`);
      if (!DRY_RUN) await Feature.updateOne({ _id: feature._id }, { $set: { type: "USAGE" } });
    }
  } else {
    log(`Feature ${FEATURE.key}: create (USAGE)`);
    if (!DRY_RUN) feature = await Feature.create({ ...FEATURE, active: true });
  }

  const plans = await Plan.find({}).populate("roleId");
  for (const plan of plans) {
    if (plan.roleId?.name !== "ORGANIZATION") continue;
    const has = feature && (await PlanFeature.exists({ planId: plan._id, featureId: feature._id }));
    if (has) {
      log(`Plan "${plan.name}": already has ${FEATURE.key}, left as is`);
      continue;
    }
    log(`Plan "${plan.name}": add ${FEATURE.key} enabled, unlimited`);
    if (!DRY_RUN && feature) {
      await PlanFeature.create({
        planId: plan._id,
        featureId: feature._id,
        enabled: true,
        limit: null,
        resetType: "LIFETIME",
        studentEnabled: false,
        studentLimit: null,
        studentResetType: "LIFETIME",
      });
    }
  }

  await mongoose.disconnect();
  console.log("Done.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
