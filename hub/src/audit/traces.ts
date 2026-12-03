// Unified append-only glue-layer action trace ledger (#117): triage, push, approval, lens, task, guard.
// - Never throws on write (audit logging must never abort or roll back business paths).
// - Always sanitizes secrets/tokens and strips private body/birth/self content (§读5.1).
// - Enforces non-empty structured `blocker_reason` on every `queued` / `blocked` / `failed` step.
import type {
  ActionTraceStep, ActionTraceSummary, TraceCategory, TraceCounts, TraceDetailRes, TraceStatus, TracesRes,
} from "../../../protocol/api/traces.ts";
import { db as ambientDb } from "../db/ambient.ts";
import type { Db, Row } from "../db/db.ts";
import { redact, redactDeep } from "../tools/redact.ts";

export type { TraceCategory, TraceStatus };

export interface RecordTraceInput {
  trace_id: string;
  category: TraceCategory;
  actor?: string | null;
  stage: string;
  status: TraceStatus;
  summary: string;
  reason?: string | null;
  blocker_reason?: string | null;
  action_hint?: string | null;
  duration_ms?: number | null;
  refs?: readonly string[] | null;
  detail?: Record<string, unknown> | null;
  ts?: number;
}

export interface ListTracesOpts {
  category?: string;
  status?: string;
  ref?: string;
  limit?: number;
}

const MASK = "[已打码]";
const OMIT = "[已省略]";
const SUMMARY_MAX = 300;
const REASON_MAX = 600;
const DETAIL_STR_MAX = 240;
const DETAIL_JSON_MAX = 2048;

// Additional defensive scrubbing beyond tools/redact.ts (covers arbitrary bearer/auth/secret assignments).
const EXTRA_SECRET_RES: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi,
  /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|app[_-]?secret|auth[_-]?token|password|passwd|secret[_-]?key|private[_-]?key)\s*[:=]\s*["']?[^\s"',;}{]+["']?/gi,
  /\b(?:cli|t|u)-[A-Za-z0-9]{16,}\b/g,
];

// Detail keys whose values must never be persisted in action_traces (secrets, raw user/self/birth/draft/reading text).
const SENSITIVE_DETAIL_KEY = /(?:^|_)(?:secret|token|password|passwd|api_?key|auth|authorization|cookie|private_?key|birth|chart_?input|self_?content|self_?yaml|raw_?input|draft|reading|body|content|prompt|text|cmd|command)(?:$|_)/i;

function clip(s: string, max: number): string {
  const clean = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function sanitizeTraceText(raw: string, maxLen = REASON_MAX): string {
  if (!raw) return "";
  let out = redact(raw);
  for (const re of EXTRA_SECRET_RES) out = out.replace(re, MASK);
  return clip(out, maxLen);
}

function sanitizeDetailValue(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean" || typeof v === "number") return Number.isFinite(v) || typeof v === "boolean" ? v : null;
  if (typeof v === "string") return sanitizeTraceText(v, DETAIL_STR_MAX);
  if (depth >= 3) return OMIT;
  if (Array.isArray(v)) return v.slice(0, 12).map((x) => sanitizeDetailValue(x, depth + 1));
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 20)) {
      if (SENSITIVE_DETAIL_KEY.test(k)) {
        out[k] = OMIT;
      } else {
        out[k] = sanitizeDetailValue(val, depth + 1);
      }
    }
    return out;
  }
  return null;
}

function serializeDetail(detail: Record<string, unknown> | null | undefined): string | null {
  if (!detail || typeof detail !== "object") return null;
  const cleaned = sanitizeDetailValue(redactDeep(detail), 0) as Record<string, unknown>;
  if (!cleaned || Object.keys(cleaned).length === 0) return null;
  const raw = JSON.stringify(cleaned);
  if (raw.length <= DETAIL_JSON_MAX) return raw;
  // Fall back to keeping only compact primitive keys so JSON stays valid and bounded.
  const compact: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cleaned)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null) {
      compact[k] = typeof v === "string" ? clip(v, 80) : v;
    }
    if (JSON.stringify(compact).length > DETAIL_JSON_MAX - 120) break;
  }
  compact._truncated = true;
  return JSON.stringify(compact);
}

function serializeRefs(refs: readonly string[] | null | undefined): string | null {
  if (!refs || refs.length === 0) return null;
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const raw of refs) {
    const s = sanitizeTraceText(String(raw ?? ""), 120);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    uniq.push(s);
    if (uniq.length >= 20) break;
  }
  return uniq.length ? JSON.stringify(uniq) : null;
}

function defaultBlockerReason(status: TraceStatus, reason: string | null, summary: string): string {
  if (reason) return reason;
  if (summary) return summary;
  if (status === "queued") return "已入队等待前置条件或调度窗口";
  if (status === "blocked") return "被前置条件、权限或安全守卫阻断";
  return "执行失败（未返回具体错误详情）";
}

/** Normalize trace_id so it is always canonical and safe as a raw `/api/v1/traces/:traceId` path segment (no /, \, %, ?, #, ..). */
function normalizeTraceId(raw: string): string {
  return sanitizeTraceText(raw, 160)
    .replace(/[\\/%?#\s]+/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Append one structured action trace step. Never throws — audit persistence must never break primary business flows.
 * Guarantees non-empty `blocker_reason` for `queued` / `blocked` / `failed` steps.
 */
export function recordTrace(db: Db | undefined | null, input: RecordTraceInput): number | null {
  if (!db) return null;
  try {
    const traceId = normalizeTraceId(input.trace_id);
    const stage = sanitizeTraceText(input.stage, 64);
    const summary = sanitizeTraceText(input.summary, SUMMARY_MAX) || `${input.category}:${stage}`;
    if (!traceId || !stage) return null;
    const actor = input.actor ? sanitizeTraceText(input.actor, 100) || null : null;
    const reason = input.reason ? sanitizeTraceText(input.reason, REASON_MAX) || null : null;
    const needsBlocker = input.status === "queued" || input.status === "blocked" || input.status === "failed";
    const explicitBlocker = input.blocker_reason ? sanitizeTraceText(input.blocker_reason, REASON_MAX) || null : null;
    const blockerReason = needsBlocker
      ? explicitBlocker ?? defaultBlockerReason(input.status, reason, summary)
      : explicitBlocker;
    const actionHint = input.action_hint ? sanitizeTraceText(input.action_hint, 120) || null : null;
    const durationMs = input.duration_ms != null && Number.isFinite(input.duration_ms)
      ? Math.max(0, Math.round(input.duration_ms))
      : null;
    const refsJson = serializeRefs(input.refs);
    const detailJson = serializeDetail(input.detail);
    const ts = Math.round(input.ts ?? Date.now());
    const r = db.run(
      `INSERT INTO action_traces(trace_id, category, actor, stage, status, summary, reason, blocker_reason, action_hint, duration_ms, refs_json, detail_json, ts)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      traceId, input.category, actor, stage, input.status, summary, reason, blockerReason, actionHint, durationMs, refsJson, detailJson, ts,
    );
    return Number(r.lastInsertRowid);
  } catch {
    return null;
  }
}

/** Convenience wrapper for modules using ambient DB (`db/ambient.ts`). Safe no-op when ambient DB is unbound. */
export function recordTraceAmbient(input: RecordTraceInput): number | null {
  try {
    return recordTrace(ambientDb(), input);
  } catch {
    return null;
  }
}

/** Check latest recorded step for a trace_id (used to deduplicate periodic blocker heartbeats). */
export function latestTraceStep(db: Db | undefined | null, traceId: string): { status: string; stage: string; blocker_reason: string | null } | undefined {
  if (!db) return undefined;
  try {
    const normalized = normalizeTraceId(traceId);
    if (!normalized) return undefined;
    return db.one<{ status: string; stage: string; blocker_reason: string | null }>(
      "SELECT status, stage, blocker_reason FROM action_traces WHERE trace_id = ? ORDER BY id DESC LIMIT 1",
      normalized,
    );
  } catch {
    return undefined;
  }
}

function parseRefs(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseDetail(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function rowToStep(r: Row): ActionTraceStep {
  return {
    id: String(r.id),
    trace_id: String(r.trace_id),
    category: String(r.category),
    actor: r.actor == null ? null : String(r.actor),
    stage: String(r.stage),
    status: String(r.status),
    summary: String(r.summary),
    reason: r.reason == null ? null : String(r.reason),
    blocker_reason: r.blocker_reason == null ? null : String(r.blocker_reason),
    action_hint: r.action_hint == null ? null : String(r.action_hint),
    duration_ms: r.duration_ms == null ? null : Number(r.duration_ms),
    refs: parseRefs(r.refs_json),
    detail: parseDetail(r.detail_json),
    ts: Number(r.ts),
  };
}

function summarizeGroup(steps: ActionTraceStep[]): ActionTraceSummary {
  const first = steps[0]!;
  const last = steps[steps.length - 1]!;
  const refs: string[] = [];
  const seenRef = new Set<string>();
  let latestActor: string | null = null;
  let latestReason: string | null = null;
  let latestHint: string | null = null;
  let durationSum = 0;
  let hasStepDuration = false;
  for (const s of steps) {
    if (s.actor) latestActor = s.actor;
    if (s.reason) latestReason = s.reason;
    if (s.action_hint) latestHint = s.action_hint;
    if (s.duration_ms != null) {
      durationSum += s.duration_ms;
      hasStepDuration = true;
    }
    for (const ref of s.refs) {
      if (!seenRef.has(ref)) {
        seenRef.add(ref);
        refs.push(ref);
      }
    }
  }
  const activeIssue = last.status === "blocked" || last.status === "failed" || last.status === "queued";
  const spanMs = last.ts - first.ts;
  const durationMs = hasStepDuration ? Math.max(durationSum, spanMs) : spanMs > 0 ? spanMs : null;
  return {
    trace_id: last.trace_id,
    category: last.category,
    actor: last.actor ?? latestActor,
    stage: last.stage,
    status: last.status,
    summary: last.summary,
    input_summary: first.summary,
    reason: last.reason ?? latestReason,
    blocker_reason: activeIssue ? (last.blocker_reason ?? defaultBlockerReason(last.status as TraceStatus, last.reason, last.summary)) : null,
    action_hint: activeIssue ? (last.action_hint ?? latestHint) : null,
    step_count: steps.length,
    duration_ms: durationMs,
    refs,
    started_at: first.ts,
    updated_at: last.ts,
  };
}

function matchesStatusFilter(status: string, filter: string | undefined): boolean {
  if (!filter || filter === "all") return true;
  if (filter === "issues") return status === "blocked" || status === "failed";
  if (filter === "active") return status === "queued" || status === "running";
  return status === filter;
}

/** Count distinct trace_ids by their latest effective status. */
export function countActiveBlockers(db: Db): { blocked: number; failed: number; queued: number; running: number } {
  const out = { blocked: 0, failed: 0, queued: 0, running: 0 };
  try {
    const rows = db.all<{ status: string; n: number }>(
      `SELECT status, COUNT(*) AS n
         FROM action_traces
        WHERE id IN (SELECT MAX(id) FROM action_traces GROUP BY trace_id)
        GROUP BY status`,
    );
    for (const r of rows) {
      const s = String(r.status);
      const n = Number(r.n ?? 0);
      if (s === "blocked") out.blocked = n;
      else if (s === "failed") out.failed = n;
      else if (s === "queued") out.queued = n;
      else if (s === "running") out.running = n;
    }
  } catch {
    // older schema or closed DB
  }
  return out;
}

/**
 * List traces grouped by `trace_id`, newest first, with optional `category`, `status`
 * (`all|issues|active|queued|running|blocked|done|failed`), `ref`, and `limit` filters.
 */
export function listTraceGroups(db: Db, opts: ListTracesOpts = {}): TracesRes {
  const limit = Math.min(Math.max(Number(opts.limit ?? 60), 1), 200);
  const categoryFilter = opts.category && opts.category !== "all" ? opts.category : undefined;
  const statusFilter = opts.status && opts.status !== "all" ? opts.status : undefined;
  const refFilter = opts.ref?.trim() || undefined;

  // Latest row per trace_id gives accurate global counts and candidate ordering via (trace_id, id) index.
  const latestRows = db.all<Row>(
    `SELECT * FROM action_traces
      WHERE id IN (SELECT MAX(id) FROM action_traces GROUP BY trace_id)
      ORDER BY ts DESC, id DESC`,
  );

  // If filtering by ref, pre-resolve matching trace_ids from any step carrying that ref.
  let refTraceIds: Set<string> | undefined;
  if (refFilter) {
    const like = `%${refFilter.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const hits = db.all<{ trace_id: string; refs_json: string | null }>(
      "SELECT trace_id, refs_json FROM action_traces WHERE refs_json LIKE ? ESCAPE '\\'",
      like,
    );
    refTraceIds = new Set<string>();
    for (const h of hits) {
      const refs = parseRefs(h.refs_json);
      if (refs.includes(refFilter)) refTraceIds.add(String(h.trace_id));
    }
  }

  const counts: TraceCounts = {
    total: 0,
    queued: 0,
    running: 0,
    blocked: 0,
    done: 0,
    failed: 0,
    by_category: {},
  };

  const matchedIds: string[] = [];
  for (const r of latestRows) {
    const tid = String(r.trace_id);
    if (refTraceIds && !refTraceIds.has(tid)) continue;
    const cat = String(r.category);
    const st = String(r.status);
    counts.by_category[cat] = (counts.by_category[cat] ?? 0) + 1;
    if (!categoryFilter || cat === categoryFilter) {
      counts.total++;
      if (st === "queued") counts.queued++;
      else if (st === "running") counts.running++;
      else if (st === "blocked") counts.blocked++;
      else if (st === "done") counts.done++;
      else if (st === "failed") counts.failed++;
    }
    if (categoryFilter && cat !== categoryFilter) continue;
    if (!matchesStatusFilter(st, statusFilter)) continue;
    if (matchedIds.length < limit) matchedIds.push(tid);
  }

  if (matchedIds.length === 0) {
    return { traces: [], counts, blocked_count: counts.blocked, failed_count: counts.failed };
  }

  const placeholders = matchedIds.map(() => "?").join(",");
  const stepRows = db.all<Row>(
    `SELECT * FROM action_traces WHERE trace_id IN (${placeholders}) ORDER BY id ASC`,
    ...matchedIds,
  );
  const grouped = new Map<string, ActionTraceStep[]>();
  for (const r of stepRows) {
    const step = rowToStep(r);
    const arr = grouped.get(step.trace_id);
    if (arr) arr.push(step);
    else grouped.set(step.trace_id, [step]);
  }

  const traces: ActionTraceSummary[] = [];
  for (const tid of matchedIds) {
    const steps = grouped.get(tid);
    if (steps && steps.length) traces.push(summarizeGroup(steps));
  }

  return {
    traces,
    counts,
    blocked_count: counts.blocked,
    failed_count: counts.failed,
  };
}

/** Return the ordered step timeline and group summary for one `trace_id`, or `null` if unknown. */
export function getTraceTimeline(db: Db, traceId: string): TraceDetailRes | null {
  const rows = db.all<Row>("SELECT * FROM action_traces WHERE trace_id = ? ORDER BY id ASC", traceId);
  if (rows.length === 0) return null;
  const steps = rows.map(rowToStep);
  return {
    trace: summarizeGroup(steps),
    steps,
  };
}
