/**
 * One-off, idempotent migration: makes Resume Builder, IQ Room and Company
 * Tracks countable, and adds the Advanced Analytics gate.
 *
 *  - RESUME_BUILDER, IQ_ROOM, COMPANY_WISE_TEST -> type USAGE, so a plan's
 *    limit / studentLimit is enforced (a BOOLEAN feature ignores limits).
 *    Existing PlanFeature rows are NOT changed: limit null still means
 *    unlimited. A limit number already saved on a row that was ignored while
 *    the feature was BOOLEAN starts being enforced — these are listed under
 *    WARNING, as are plans where Company Tracks will be locked.
 *      RESUME_BUILDER     1 use = 1 launch of the resume builder
 *      IQ_ROOM            1 use = creating a room or joining someone's room
 *      COMPANY_WISE_TEST  1 use = starting / retaking a company track drive
 *  - COMPANY_WISE_TEST now also gates browsing Company Tracks. Plans with no
 *    row for it (typically organization plans) get an enabled, unlimited
 *    row for the account and its students, matching today's open access.
 *  - ADVANCED_ANALYTICS (BOOLEAN) is created and, for every plan, copies
 *    that plan's ANALYTICS on/off (account and per-student), so access is
 *    unchanged until an admin turns it off on a plan.
 *
 * Run BEFORE deploying the code that uses these gates (safe with the old code).
 *
 * Usage:
 *   node src/database/migrations/seed-feature-usage-limits.js           # apply
 *   node src/database/migrations/seed-feature-usage-limits.js --dry-run # report only
 */
import mongoose from "mongoose";
import env from "../../config/env.js";
import "../../modules/subscription/models/Role.model.js"; // registered for populate("roleId")
import Plan from "../../modules/subscription/models/Plan.model.js";
import Feature from "../../modules/subscription/models/Feature.model.js";
import PlanFeature from "../../modules/subscription/models/PlanFeature.model.js";

const DRY_RUN = process.argv.includes("--dry-run");

const USAGE_FEATURES = {
  RESUME_BUILDER: {
    displayName: "Resume Builder",
    description: "Launches of the resume builder",
    category: "Career",
  },
  IQ_ROOM: {
    displayName: "IQ Room",
    description: "IQ Rooms created or joined",
    category: "Exam",
  },
  COMPANY_WISE_TEST: {
    displayName: "Company-wise Tests",
    description: "Company track drives started or retaken; also enables company-wise test filtering",
    category: "Exam",
  },
};

const ADVANCED_ANALYTICS = {
  key: "ADVANCED_ANALYTICS",
  displayName: "Advanced Analytics",
  description: "Detailed per-attempt analysis and downloadable result reports",
  category: "Analytics",
  type: "BOOLEAN",
};

const warnings = [];
const log = (...args) => console.log(DRY_RUN ? "[dry-run]" : "", ...args);

async function ensureUsageFeature(key, meta) {
  const existing = await Feature.findOne({ key });
  if (existing) {
    if (existing.type !== "USAGE") {
      log(`Feature ${key}: type ${existing.type} -> USAGE`);
      const rows = await PlanFeature.find({
        featureId: existing._id,
        $or: [{ limit: { $gt: 0 } }, { studentLimit: { $gt: 0 } }],
      }).populate("planId").lean();
      for (const row of rows) {
        warnings.push(
          `${key} on plan "${row.planId?.name}": saved limit=${row.limit ?? "unlimited"}, per-student limit=${
            row.studentLimit ?? "unlimited"
          } was ignored until now and WILL be enforced.`
        );
      }
      if (!DRY_RUN) await Feature.updateOne({ _id: existing._id }, { $set: { type: "USAGE" } });
    } else {
      log(`Feature ${key}: already USAGE`);
    }
    return existing;
  }
  log(`Feature ${key}: missing -> create as USAGE`);
  if (DRY_RUN) return null;
  return Feature.create({ key, ...meta, type: "USAGE", active: true });
}

async function run() {
  await mongoose.connect(env.MONGO_URI);
  console.log("Connected to", mongoose.connection.name, DRY_RUN ? "(dry run, no writes)" : "");

  const features = {};
  for (const [key, meta] of Object.entries(USAGE_FEATURES)) {
    features[key] = await ensureUsageFeature(key, meta);
  }

  const plans = await Plan.find({}).populate("roleId");

  // Company Tracks browsing is now gated: give plans without a row the
  // access they have today (open, unlimited).
  const company = features.COMPANY_WISE_TEST;
  for (const plan of plans) {
    const has = company && (await PlanFeature.exists({ planId: plan._id, featureId: company._id }));
    if (has) continue;
    log(`Plan "${plan.name}" (${plan.roleId?.name}): add COMPANY_WISE_TEST enabled, unlimited`);
    if (!DRY_RUN && company) {
      await PlanFeature.create({
        planId: plan._id,
        featureId: company._id,
        enabled: true,
        limit: null,
        resetType: "LIFETIME",
        studentEnabled: true,
        studentLimit: null,
        studentResetType: "LIFETIME",
      });
    }
  }

  // Advanced Analytics: copy each plan's ANALYTICS toggles.
  let advanced = await Feature.findOne({ key: ADVANCED_ANALYTICS.key });
  if (!advanced) {
    log("Feature ADVANCED_ANALYTICS: create (BOOLEAN)");
    if (!DRY_RUN) advanced = await Feature.create({ ...ADVANCED_ANALYTICS, active: true });
  } else {
    log("Feature ADVANCED_ANALYTICS: exists");
  }

  const analytics = await Feature.findOne({ key: "ANALYTICS" });
  if (!analytics) {
    console.warn("No ANALYTICS feature found; ADVANCED_ANALYTICS left unmapped (denied) on every plan.");
  } else {
    for (const plan of plans) {
      const source = await PlanFeature.findOne({ planId: plan._id, featureId: analytics._id }).lean();
      if (!source) continue;
      const has = advanced && (await PlanFeature.exists({ planId: plan._id, featureId: advanced._id }));
      if (has) continue;
      log(
        `Plan "${plan.name}" (${plan.roleId?.name}): add ADVANCED_ANALYTICS enabled=${Boolean(
          source.enabled
        )} studentEnabled=${Boolean(source.studentEnabled)}`
      );
      if (!DRY_RUN && advanced) {
        await PlanFeature.create({
          planId: plan._id,
          featureId: advanced._id,
          enabled: Boolean(source.enabled),
          limit: null,
          resetType: "LIFETIME",
          studentEnabled: Boolean(source.studentEnabled),
          studentLimit: null,
          studentResetType: "LIFETIME",
        });
      }
    }
  }

  // Report the current toggles so the admin knows what to set next.
  for (const key of Object.keys(USAGE_FEATURES)) {
    const f = features[key];
    if (!f) continue;
    const rows = await PlanFeature.find({ featureId: f._id }).populate({ path: "planId", populate: "roleId" }).lean();
    for (const r of rows) {
      const isOrgPlan = r.planId?.roleId?.name === "ORGANIZATION";
      if (key === "COMPANY_WISE_TEST" && !(isOrgPlan ? r.studentEnabled : r.enabled)) {
        warnings.push(
          `Company Tracks will be LOCKED for students on plan "${r.planId?.name}" (COMPANY_WISE_TEST is off). Turn it on and set a limit to keep it open.`
        );
      }
      console.log(
        `  ${key.padEnd(18)} ${String(r.planId?.name).padEnd(20)} ${String(r.planId?.roleId?.name).padEnd(13)}` +
          ` self: ${r.enabled ? "on" : "off"} limit=${r.limit ?? "unlimited"}` +
          (r.planId?.roleId?.name === "ORGANIZATION"
            ? ` | per-student: ${r.studentEnabled ? "on" : "off"} limit=${r.studentLimit ?? "unlimited"}`
            : "")
      );
    }
  }

  if (warnings.length) {
    console.log("\nWARNING - review these plans:");
    warnings.forEach((w) => console.log("  ! " + w));
  }

  await mongoose.disconnect();
  console.log("Done.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
