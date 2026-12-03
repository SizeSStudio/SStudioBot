// Action traces on /api/v1 (#117): read-only structured audit trail for Hub glue layers
// (triage, push, approval, lens, task, guard). Additive only; never carries raw secrets or private self/ content.
import { z } from "zod";

const ms = z.number().int();
const int = z.number().int();

export const TraceCategory = z.enum(["triage", "push", "approval", "lens", "task", "guard", "source"]);
export type TraceCategory = z.infer<typeof TraceCategory>;

export const TraceStatus = z.enum(["queued", "running", "blocked", "done", "failed"]);
export type TraceStatus = z.infer<typeof TraceStatus>;

export const ActionTraceStep = z.object({
  id: z.string(),
  trace_id: z.string(),
  category: z.string(),
  actor: z.string().nullable(),
  stage: z.string(),
  status: z.string(),
  summary: z.string(),
  reason: z.string().nullable(),
  blocker_reason: z.string().nullable(),
  action_hint: z.string().nullable(),
  duration_ms: int.nonnegative().nullable(),
  refs: z.array(z.string()),
  detail: z.record(z.string(), z.unknown()).nullable(),
  ts: ms,
});
export type ActionTraceStep = z.infer<typeof ActionTraceStep>;

export const ActionTraceSummary = z.object({
  trace_id: z.string(),
  category: z.string(),
  actor: z.string().nullable(),
  stage: z.string(),
  status: z.string(),
  summary: z.string(),
  input_summary: z.string().nullable(),
  reason: z.string().nullable(),
  blocker_reason: z.string().nullable(),
  action_hint: z.string().nullable(),
  step_count: int.nonnegative(),
  duration_ms: int.nonnegative().nullable(),
  refs: z.array(z.string()),
  started_at: ms,
  updated_at: ms,
});
export type ActionTraceSummary = z.infer<typeof ActionTraceSummary>;

export const TraceCounts = z.object({
  total: int.nonnegative(),
  queued: int.nonnegative(),
  running: int.nonnegative(),
  blocked: int.nonnegative(),
  done: int.nonnegative(),
  failed: int.nonnegative(),
  by_category: z.record(z.string(), int.nonnegative()),
});
export type TraceCounts = z.infer<typeof TraceCounts>;

/** GET /api/v1/traces?category=&status=&ref=&limit= — grouped action traces, newest first. */
export const TracesQuery = z.object({
  category: z.string().max(40).optional(),
  status: z.string().max(40).optional(),
  ref: z.string().max(200).optional(),
  limit: z.string().regex(/^\d{1,4}$/).optional(),
});
export type TracesQuery = z.infer<typeof TracesQuery>;

export const TracesRes = z.object({
  traces: z.array(ActionTraceSummary),
  counts: TraceCounts,
  blocked_count: int.nonnegative(),
  failed_count: int.nonnegative(),
});
export type TracesRes = z.infer<typeof TracesRes>;

/** GET /api/v1/traces/:traceId — full ordered step timeline for one trace_id. */
export const TraceDetailRes = z.object({
  trace: ActionTraceSummary,
  steps: z.array(ActionTraceStep),
});
export type TraceDetailRes = z.infer<typeof TraceDetailRes>;
