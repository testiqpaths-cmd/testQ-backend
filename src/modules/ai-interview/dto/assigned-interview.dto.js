import { z } from "zod";

const optionalDate = z
  .union([z.string().trim(), z.date(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid date." });
      return z.NEVER;
    }
    return d;
  });

const idList = z.array(z.string().trim()).optional().default([]);

export const createAssignedInterviewSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(150),
  description: z.string().trim().max(2000).optional().default(""),
  role: z.string().trim().min(2, "Target role is required."),
  experienceLevel: z.string().trim().max(50).optional().default("Fresher"),
  company: z.string().trim().max(100).optional().default(""),
  techStack: z.array(z.string().trim().min(1)).max(30).optional().default([]),
  interviewTypes: z
    .array(z.string().trim().toLowerCase().min(1))
    .min(1, "Select at least one interview type.")
    .max(10),
  difficulty: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(z.enum(["EASY", "MEDIUM", "HARD", "ADAPTIVE"]))
    .optional()
    .default("ADAPTIVE"),
  duration: z.coerce.number().int().min(5).max(120).optional().default(30),
  questionCount: z.coerce.number().int().min(3).max(30).nullable().optional(),
  visibility: z.enum(["PUBLIC", "ORG_ONLY", "SELECT_STUDENT"]),
  allowedOrganizations: idList,
  allowedStudents: idList,
  startTime: optionalDate,
  endTime: optionalDate,
  maxAttempts: z.coerce.number().int().min(1).max(10).optional().default(1),
});

// Setup and audience are fixed once students may have started it; only the
// listing details, window and attempt allowance can change.
export const updateAssignedInterviewSchema = z
  .object({
    title: z.string().trim().min(3).max(150).optional(),
    description: z.string().trim().max(2000).optional(),
    startTime: optionalDate,
    endTime: optionalDate,
    maxAttempts: z.coerce.number().int().min(1).max(10).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "Nothing to update.",
  });
