// The sources runner (03 「sources」), ported from core/src/sources.ts: a registry of SourcePlugins by kind, one poll
// per source per `every`, status, cursor, and half-open circuit breaker in kv. Built in: git, fetch, command (plugins),
// feishu-mail. Adding a source, or handing a plugin a secret, is a config write through widening() (W1c), not here.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { latestTraceStep, recordTraceAmbient } from "../audit/traces.ts";
import { sourcesConf, type SourceSpec } from "../config/load.ts";
import { db as ambientDb, kvGet, kvSet } from "../db/ambient.ts";
import { home } from "../home.ts";
import { log } from "../log.ts";
import type { Lark } from "../channels/feishu/user.ts";
import { commandPoll, pluginsDir, type PluginRunner } from "./command.ts";
import { fetchPage } from "./fetch.ts";
import { gitPoll } from "./git.ts";
import { ingestItems } from "./ingest.ts";
import { feishuMail } from "./mail.ts";
import type { SourcePlugin } from "./types.ts";
import { importActive } from "../import/quiet.ts";

const TICK_MS = 60_000;
const OVERLAP_MS = 5 * 60_000;

export const SOURCE_CONCURRENCY = 4;
export const DEFAULT_SOURCE_TIMEOUT_MS = 45_000;
export const BREAKER_FAILURE_THRESHOLD = 3;
export const BREAKER_BASE_COOLDOWN_MS = 60_000;      // 1 min base backoff, exponential 2^(failures - threshold)
export const BREAKER_MAX_COOLDOWN_MS = 60 * 60_000;  // capped at 60 min

export interface SourceBreakerState {
  state: "closed" | "open" | "half_open";
  failures: number;
  opened_at: number | null;
  open_until: number | null;
  last_err?: string;
}

export interface PollSourceOpts {
  timeoutMs?: number;
  now?: () => number;
  breakerThreshold?: number;
  baseCooldownMs?: number;
  /** true when triggered manually via runSourceNow(): bypasses open_until cooldown as an immediate half-open probe */
  manual?: boolean;
}

export interface SourcesOpts extends Omit<PollSourceOpts, "manual"> {
  concurrency?: number;
}

const DEFAULT_BREAKER: SourceBreakerState = {
  state: "closed",
  failures: 0,
  opened_at: null,
  open_until: null,
};

/** what main wires in: lark-cli for mail, and who runs command plugins (none on Linux until worker-exec has a plugin mode) */
const wiring: { lark?: Lark; runner?: PluginRunner } = {};
export function configureSources(o: { lark?: Lark; runner?: PluginRunner }) { Object.assign(wiring, o); }

const kinds = new Map<string, SourcePlugin>();
export function registerSource(p: SourcePlugin) { kinds.set(p.kind, p); }
export const sourceKind = (k: string) => kinds.get(k);
registerSource({ kind: "git", zh: "代码仓库的新提交", poll: gitPoll() });
registerSource({ kind: "fetch", zh: "网页的变化", poll: fetchPage });
registerSource({ kind: "command", zh: "插件", poll: commandPoll(() => wiring.runner) });
registerSource({ kind: "feishu-mail", zh: "飞书邮箱", poll: feishuMail(() => wiring.lark) });

/** "15m" / "2h" / "1d" → ms; at least a minute, 30 min by default */
export function everyMs(s?: unknown): number {
  const m = /^(\d+)([mhd])$/.exec(String(s ?? ""));
  const n = m ? Number(m[1]) * ({ m: 60_000, h: 3600_000, d: 86400_000 } as Record<string, number>)[m[2]!]! : 30 * 60_000;
  return Math.max(n, 60_000);
}

export interface SourceStatus { at: number; ok: boolean; n: number; err?: string; ms: number }
export const sourceStatus = (id: string): SourceStatus | null => JSON.parse(kvGet(`source.${id}.last`) ?? "null");

export function sourceBreaker(id: string): SourceBreakerState {
  const raw = kvGet(`source.${id}.breaker`);
  if (!raw) return { ...DEFAULT_BREAKER };
  try {
    const p = JSON.parse(raw) as Partial<SourceBreakerState>;
    const state = p.state === "open" || p.state === "half_open" ? p.state : "closed";
    const failures = typeof p.failures === "number" && Number.isFinite(p.failures) && p.failures >= 0 ? Math.trunc(p.failures) : 0;
    const opened_at = typeof p.opened_at === "number" && Number.isFinite(p.opened_at) ? p.opened_at : null;
    const open_until = typeof p.open_until === "number" && Number.isFinite(p.open_until) ? p.open_until : null;
    return { state, failures, opened_at, open_until, ...(typeof p.last_err === "string" ? { last_err: p.last_err } : {}) };
  } catch {
    return { ...DEFAULT_BREAKER };
  }
}

function setSourceBreaker(id: string, b: SourceBreakerState): void {
  kvSet(`source.${id}.breaker`, JSON.stringify(b));
}

function safeAmbientDb() {
  try { return ambientDb(); } catch { return undefined; }
}

const inflight = new Set<string>();

/** poll one source now with timeout isolation, circuit-breaker update, and action_traces telemetry. */
export async function pollSource(s: SourceSpec, opts: PollSourceOpts = {}): Promise<SourceStatus> {
  if (inflight.has(s.id)) throw new Error(`${s.id} 正在拉`);
  inflight.add(s.id);
  const nowFn = opts.now ?? (() => Date.now());
  const t0 = nowFn();
  const wallT0 = Date.now();
  const timeoutMs = Math.max(1, opts.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS);
  const threshold = Math.max(1, opts.breakerThreshold ?? BREAKER_FAILURE_THRESHOLD);
  const baseCooldownMs = Math.max(1, opts.baseCooldownMs ?? BREAKER_BASE_COOLDOWN_MS);
  const prev = sourceBreaker(s.id);
  const traceId = `source:${s.id}`;

  let st: SourceStatus;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const kind = kinds.get(s.kind);
    if (!kind) throw new Error(`不认识的 kind：${s.kind}`);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(s.id)) throw new Error(`源 id 不对：${s.id}`);   // it names a directory
    const dir = join(home().root, "sources", s.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const since = Number(kvGet(`source.${s.id}.since`) ?? t0 - 86400_000);
    const pollPromise = Promise.resolve().then(() =>
      kind.poll(
        s,
        {
          dir,
          get: (k) => kvGet(`source.${s.id}.${k}`),
          // Prevent a late-resolving timed-out poll from mutating kv after timeout.
          set: (k, v) => { if (!timedOut) kvSet(`source.${s.id}.${k}`, v); },
        },
        since - OVERLAP_MS,
        kvGet(`source.${s.id}.cursor`),
      ),
    );
    // Attach no-op rejection listener so a late rejection after timeout never crashes the process.
    pollPromise.catch(() => {});
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`拉取超时 (${timeoutMs}ms)`));
      }, timeoutMs);
      timer.unref?.();
    });
    const r = await Promise.race([pollPromise, timeoutPromise]);
    const n = ingestItems(s, r.items);
    kvSet(`source.${s.id}.since`, String(t0));
    if (r.cursor !== undefined) kvSet(`source.${s.id}.cursor`, r.cursor);
    st = { at: t0, ok: true, n, ms: Math.max(0, Date.now() - wallT0) };
    if (n) log("sources", "polled", { id: s.id, n });
  } catch (e) {
    st = {
      at: t0,
      ok: false,
      n: 0,
      err: String((e as Error)?.message ?? e).slice(0, 300),
      ms: Math.max(0, Date.now() - wallT0),
    };
    log("sources", "poll failed", { id: s.id, err: st.err });
  } finally {
    if (timer) clearTimeout(timer);
    inflight.delete(s.id);
  }

  kvSet(`source.${s.id}.last`, JSON.stringify(st));

  if (st.ok) {
    if (prev.failures > 0 || prev.state !== "closed") {
      setSourceBreaker(s.id, { ...DEFAULT_BREAKER });
      recordTraceAmbient({
        trace_id: traceId,
        category: "source",
        actor: s.kind,
        stage: "recover",
        status: "done",
        summary: `信息源 ${s.id} 恢复正常（新增 ${st.n} 条）`,
        duration_ms: st.ms,
        refs: [traceId],
        ts: t0,
      });
    } else if (st.n > 0) {
      recordTraceAmbient({
        trace_id: traceId,
        category: "source",
        actor: s.kind,
        stage: "poll",
        status: "done",
        summary: `信息源 ${s.id} 拉取完成（新增 ${st.n} 条）`,
        duration_ms: st.ms,
        refs: [traceId],
        ts: t0,
      });
    }
  } else {
    const failures = prev.failures + 1;
    const errText = st.err ?? "拉取失败";
    const tripBreaker = failures >= threshold || prev.state === "half_open" || (opts.manual && prev.state === "open");
    if (tripBreaker) {
      const cooldown = Math.min(baseCooldownMs * Math.pow(2, Math.max(0, failures - threshold)), BREAKER_MAX_COOLDOWN_MS);
      const openUntil = t0 + cooldown;
      setSourceBreaker(s.id, {
        state: "open",
        failures,
        opened_at: t0,
        open_until: openUntil,
        last_err: errText,
      });
      recordTraceAmbient({
        trace_id: traceId,
        category: "source",
        actor: s.kind,
        stage: "circuit_open",
        status: "blocked",
        summary: `信息源 ${s.id} 连续失败 ${failures} 次，已触发熔断退避`,
        reason: errText,
        blocker_reason: `连续失败 ${failures} 次触发熔断（退避 ${Math.round(cooldown / 1000)}s）：${errText}`,
        action_hint: "settings:config:sources.yaml",
        duration_ms: st.ms,
        refs: [traceId],
        detail: {
          source_id: s.id,
          kind: s.kind,
          consecutive_failures: failures,
          breaker: "open",
          open_until: openUntil,
        },
        ts: t0,
      });
    } else {
      setSourceBreaker(s.id, {
        state: "closed",
        failures,
        opened_at: null,
        open_until: null,
        last_err: errText,
      });
      recordTraceAmbient({
        trace_id: traceId,
        category: "source",
        actor: s.kind,
        stage: "poll",
        status: "failed",
        summary: `信息源 ${s.id} 拉取失败（连续第 ${failures} 次）`,
        reason: errText,
        blocker_reason: errText,
        action_hint: "settings:config:sources.yaml",
        duration_ms: st.ms,
        refs: [traceId],
        detail: {
          source_id: s.id,
          kind: s.kind,
          consecutive_failures: failures,
          breaker: "closed",
        },
        ts: t0,
      });
    }
  }
  return st;
}

export async function runSourceNow(id: string, opts: Omit<PollSourceOpts, "manual"> = {}): Promise<SourceStatus> {
  const s = sourcesConf().sources.find((x) => x.id === id);
  if (!s) throw new Error(`sources.yaml 里没有 ${id}`);
  return pollSource(s, { ...opts, manual: true });
}

/** a page address without user info or query (either may carry a token) */
const bareUrl = (u?: unknown) => { try { const x = new URL(String(u)); return x.origin + x.pathname; } catch { return ""; } };

/** for clients: each configured source with its last poll */
export const sourcesView = () => ({
  dm: sourcesConf().feishu.dm, plugins: pluginsDir(),
  sources: sourcesConf().sources.map((s) => ({ id: s.id, kind: s.kind, zh: kinds.get(s.kind)?.zh ?? "?", every: s.every ?? "30m", domain: s.domain ?? "work",
    enabled: s.enabled !== false, what: s.kind === "git" ? s.repo : s.kind === "fetch" ? bareUrl(s.url) : s.kind === "feishu-mail" ? "收件箱和已发送，只读" : s.run,
    env: s.env ?? [], last: sourceStatus(s.id) })),
});

export class Sources {
  #timer?: NodeJS.Timeout;
  #busy = false;
  readonly #opts: SourcesOpts;

  constructor(opts: SourcesOpts = {}) {
    this.#opts = opts;
  }

  start() { this.#timer = setInterval(() => void this.tick(), TICK_MS); void this.tick(); }
  stop() { clearInterval(this.#timer); }

  async tick() {
    if (this.#busy) return;
    if (importActive()) return;   // `sbot import` is reading these sources' history right now

    this.#busy = true;
    try {
      const nowFn = this.#opts.now ?? (() => Date.now());
      const now = nowFn();
      const due: SourceSpec[] = [];
      const db = safeAmbientDb();

      for (const s of sourcesConf().sources) {
        if (s.enabled === false || inflight.has(s.id)) continue;
        const br = sourceBreaker(s.id);
        if (br.state === "open") {
          if (now < (br.open_until ?? 0)) {
            const traceId = `source:${s.id}`;
            const latest = latestTraceStep(db, traceId);
            if (!(latest?.stage === "circuit_open" && latest?.status === "blocked")) {
              const remainSec = Math.max(1, Math.round(((br.open_until ?? now) - now) / 1000));
              const errText = br.last_err ?? "连续失败触发熔断";
              recordTraceAmbient({
                trace_id: traceId,
                category: "source",
                actor: s.kind,
                stage: "circuit_open",
                status: "blocked",
                summary: `信息源 ${s.id} 处于熔断退避中（剩余约 ${remainSec}s）`,
                reason: errText,
                blocker_reason: `连续失败 ${br.failures} 次触发熔断（退避中）：${errText}`,
                action_hint: "settings:config:sources.yaml",
                refs: [traceId],
                detail: {
                  source_id: s.id,
                  kind: s.kind,
                  consecutive_failures: br.failures,
                  breaker: "open",
                  open_until: br.open_until,
                },
                ts: now,
              });
            }
            continue;
          }
          setSourceBreaker(s.id, { ...br, state: "half_open" });
          const traceId = `source:${s.id}`;
          recordTraceAmbient({
            trace_id: traceId,
            category: "source",
            actor: s.kind,
            stage: "half_open",
            status: "running",
            summary: `信息源 ${s.id} 冷却到期，发起半开探测`,
            refs: [traceId],
            detail: {
              source_id: s.id,
              kind: s.kind,
              consecutive_failures: br.failures,
              breaker: "half_open",
            },
            ts: now,
          });
          due.push(s);
          continue;
        }
        if (br.state === "half_open") {
          due.push(s);
          continue;
        }
        if (now - (sourceStatus(s.id)?.at ?? 0) < everyMs(s.every)) continue;
        due.push(s);
      }

      if (due.length === 0) return;

      const concurrency = Math.max(1, this.#opts.concurrency ?? SOURCE_CONCURRENCY);
      const pollOpts: PollSourceOpts = {
        ...(this.#opts.timeoutMs !== undefined ? { timeoutMs: this.#opts.timeoutMs } : {}),
        ...(this.#opts.now !== undefined ? { now: this.#opts.now } : {}),
        ...(this.#opts.breakerThreshold !== undefined ? { breakerThreshold: this.#opts.breakerThreshold } : {}),
        ...(this.#opts.baseCooldownMs !== undefined ? { baseCooldownMs: this.#opts.baseCooldownMs } : {}),
      };

      let idx = 0;
      const workers = Array.from({ length: Math.min(concurrency, due.length) }, async () => {
        while (idx < due.length) {
          const cur = due[idx++]!;
          try { await pollSource(cur, pollOpts); } catch { /* isolated per source */ }
        }
      });
      await Promise.all(workers);
    } catch (e) { log("sources", "tick failed", { err: String((e as Error)?.message ?? e).slice(0, 200) }); }
    finally { this.#busy = false; }
  }
}
