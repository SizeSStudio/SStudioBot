// Unified lightweight live plan step structure (#195), shared across protocol/, node/, hub/, and clients/.
// Additive-only, zero runtime state. All titles are treated as untrusted text and normalized defensively.
import { z } from "zod";

export const PLAN_STEP_STATUSES = ["pending", "in_progress", "done", "failed", "skipped"] as const;
export const PlanStepStatus = z.enum(PLAN_STEP_STATUSES);
export type PlanStepStatus = z.infer<typeof PlanStepStatus>;

export const PlanStep = z.object({
  title: z.string(),
  status: PlanStepStatus,
});
export type PlanStep = z.infer<typeof PlanStep>;

export const DEFAULT_MAX_PLAN_STEPS = 50;
export const DEFAULT_MAX_PLAN_TITLE_LEN = 240;

const STATUS_ALIASES: Record<string, PlanStepStatus> = {
  done: "done",
  completed: "done",
  complete: "done",
  finished: "done",
  success: "done",
  succeeded: "done",
  in_progress: "in_progress",
  inprogress: "in_progress",
  running: "in_progress",
  active: "in_progress",
  working: "in_progress",
  doing: "in_progress",
  started: "in_progress",
  pending: "pending",
  todo: "pending",
  queued: "pending",
  not_started: "pending",
  notstarted: "pending",
  waiting: "pending",
  open: "pending",
  failed: "failed",
  error: "failed",
  errored: "failed",
  blocked: "failed",
  skipped: "skipped",
  cancelled: "skipped",
  canceled: "skipped",
  dropped: "skipped",
  aborted: "skipped",
};

/** Normalize arbitrary executor step statuses (ACP / Codex camelCase / Claude TodoWrite) into canonical PlanStepStatus. */
export function normalizePlanStatus(raw: unknown): PlanStepStatus {
  if (typeof raw !== "string") return "pending";
  const key = raw
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return STATUS_ALIASES[key] ?? "pending";
}

function cleanTitle(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  const compact = raw.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, Math.max(1, maxLen - 1))}…`;
}

export interface NormalizePlanOpts {
  maxSteps?: number;
  maxTitleLength?: number;
}

/**
 * Pure defensive normalizer for executor plan arrays (ACP `entries`, Codex `plan`, Claude `TodoWrite.todos`).
 * Tolerates dirty/partial payloads, trims whitespace, caps step count & title length, and never throws.
 */
export function normalizePlanSteps(raw: unknown, opts: NormalizePlanOpts = {}): PlanStep[] {
  if (!Array.isArray(raw)) return [];
  const maxSteps = Math.max(1, Math.floor(opts.maxSteps ?? DEFAULT_MAX_PLAN_STEPS));
  const maxTitleLen = Math.max(8, Math.floor(opts.maxTitleLength ?? DEFAULT_MAX_PLAN_TITLE_LEN));
  const out: PlanStep[] = [];
  for (const entry of raw) {
    if (out.length >= maxSteps) break;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const title =
      cleanTitle(obj.title, maxTitleLen) ||
      cleanTitle(obj.content, maxTitleLen) ||
      cleanTitle(obj.step, maxTitleLen) ||
      cleanTitle(obj.text, maxTitleLen) ||
      cleanTitle(obj.label, maxTitleLen);
    if (!title) continue;
    let status: PlanStepStatus;
    if (typeof obj.status === "string" && obj.status.trim()) {
      status = normalizePlanStatus(obj.status);
    } else if (obj.completed === true) {
      status = "done";
    } else {
      status = "pending";
    }
    out.push({ title, status });
  }
  return out;
}
