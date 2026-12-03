// 单事全貌 (#107): one matter — or one KB project — on one line. The hub's own strands (events, threads, tasks,
// approvals, matter_ops of the matter and its 子事) and, when the matter is bound to KB entities (matter_kb, 04) and a
// local or federated KB transport is ready, that entity's commits / documents / claims (via KbNodeTransport with `rows: true`).
// Callers here are client devices or the CLI (authz.ts: a node gets 403 on /api/v1), i.e. me: the KB is asked at
// `owner` scope like /api/v1/memory/kb-query. Every text is untrusted data; nothing is rendered here.
import type { z } from "zod";
import {
  MatterKbBindReq, MatterTimelineQuery, TIMELINE_KINDS,
  type KbBinding, type KbClaim, type KbEntityCandidate, type TimelineItem,
} from "../../../protocol/api/ledgers.ts";
import type { Req } from "../../../protocol/frames.ts";
import { KbQueryRes, type KbQueryReq, type KbToolName } from "../../../protocol/node/kb.ts";
import type { Db, Row } from "../db/db.ts";
import { NodeOffline } from "../tasks/nodes.ts";
import type { KbNodeTransport } from "../tools/registry.ts";
import type { Caller } from "./authz.ts";
import { matterView } from "./ledger-views.ts";
import { withOp, type Out } from "./ops.ts";
import { headSeq } from "./views.ts";

type H = (req: Req, c: Caller, m: RegExpExecArray) => Out | Promise<Out>;
export interface MatterTimelineRoute { method: Req["method"]; path: string; fn: H }

const KB_TIMEOUT_MS = 12_000;
const LIMIT_DEFAULT = 80, LIMIT_MAX = 200;
const ENDED_TASK = new Set(["done", "failed", "cancelled"]);
const OPEN_CLAIM = new Set(["active", "disputed"]);
const SETTLED_CLAIM = new Set(["superseded", "rejected"]);

const bad = (error: string, status = 400): Out => ({ status, body: { error } });
function parse<T extends z.ZodType>(s: T, v: unknown): z.infer<T> | undefined {
  const r = s.safeParse(v ?? {});
  return r.success ? r.data : undefined;
}
const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const clip = (v: unknown, n: number): string => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const isHttp = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u);
const who = (c: Caller) => (c.device_id === "cli" ? "owner@cli" : "owner@client");

// ── which matters ─────────────────────────────────────────────────────────────────────────────────────────────

/** the matter this id is now (follows merges); null if there is no such matter */
function liveIdOf(db: Db, id: number): number | null {
  let m = db.one<Row>("SELECT id, merged_into FROM matters WHERE id = ?", id);
  for (let i = 0; m?.merged_into && i < 20; i++) m = db.one<Row>("SELECT id, merged_into FROM matters WHERE id = ?", Number(m.merged_into));
  return m ? Number(m.id) : null;
}
/** a 主线 and its 子事 (one level, 04 matters); a 子事 is just itself */
function familyOf(db: Db, id: number): number[] {
  return [id, ...db.all<Row>("SELECT id FROM matters WHERE parent_id = ? AND status <> 'merged' ORDER BY id", id).map((r) => Number(r.id))];
}
const qs = (xs: unknown[]) => xs.map(() => "?").join(",");

const bindingView = (r: Row): KbBinding => ({
  matter_id: String(r.matter_id), entity_id: String(r.entity_id), entity_name: str(r.entity_name), by: String(r.by),
  created_at: Number(r.created_at),
});
/** The bindings that count for a matter: its own, its 子事' and its 主线's (a 子事 of a project belongs to it). */
export function bindingsFor(db: Db, id: number): KbBinding[] {
  const ids = new Set(familyOf(db, id));
  const parent = db.one<Row>("SELECT parent_id FROM matters WHERE id = ?", id)?.parent_id;
  if (parent != null) { const p = liveIdOf(db, Number(parent)); if (p != null) ids.add(p); }
  const list = [...ids];
  return db.all<Row>(`SELECT * FROM matter_kb WHERE matter_id IN (${qs(list)}) ORDER BY created_at, entity_id`, ...list).map(bindingView);
}

// ── the hub's own strands ───────────────────────────────────────────────────────────────────────────────────────

/** Events, threads, tasks, approvals and matter_ops of these matters, as timeline items (newest first per table). */
export function localItems(db: Db, ids: number[]): TimelineItem[] {
  if (!ids.length) return [];
  const q = qs(ids);
  const out: TimelineItem[] = [];
  for (const e of db.all<Row>(`SELECT * FROM events WHERE matter_id IN (${q}) ORDER BY ts DESC, id DESC LIMIT 300`, ...ids)) {
    out.push({
      id: `event:${e.id}`, ts: Number(e.ts), kind: "comms", source: String(e.source),
      title: clip(e.summary, 200), summary: e.actor || e.place ? clip([e.actor, e.place].filter(Boolean).join(" · "), 120) : null,
      ref: `event:${e.id}`,
      meta: {
        level: String(e.level), state: String(e.state), event_kind: String(e.kind), matter_id: Number(e.matter_id),
        link: isHttp(e.link) ? String(e.link) : null,
        waiting: e.state === "open" && (e.level === "reply" || e.level === "decide" || e.level === "watch"),
      },
    });
  }
  for (const t of db.all<Row>(`SELECT * FROM threads WHERE matter_id IN (${q}) ORDER BY created_at DESC LIMIT 100`, ...ids)) {
    out.push({
      id: `thread:${t.id}`, ts: Number(t.last_item_at ?? t.created_at), kind: "chat", source: "thread",
      title: clip(t.title || "未命名对话", 200), summary: null, ref: `thread:${t.id}`,
      meta: { status: String(t.status), thread_kind: String(t.kind), created_at: Number(t.created_at), matter_id: Number(t.matter_id) },
    });
  }
  for (const t of db.all<Row>(`SELECT id, goal, status, agent, repo, error, ts, started, ended, matter_id FROM tasks WHERE matter_id IN (${q}) ORDER BY ts DESC LIMIT 100`, ...ids)) {
    const status = String(t.status);
    out.push({
      id: `task:${t.id}`, ts: Number(t.ended ?? t.started ?? t.ts), kind: "task", source: "task",
      title: clip(t.goal, 200), summary: t.error ? clip(t.error, 200) : null, ref: `task:${t.id}`,
      meta: { status, agent: str(t.agent), repo: str(t.repo), matter_id: Number(t.matter_id), waiting: !ENDED_TASK.has(status) },
    });
  }
  for (const a of db.all<Row>(`SELECT id, kind, title, status, decided_at, ts, matter_id FROM approvals WHERE matter_id IN (${q}) ORDER BY ts DESC LIMIT 100`, ...ids)) {
    const status = String(a.status);
    out.push({
      id: `approval:${a.id}`, ts: Number(a.decided_at ?? a.ts), kind: "task", source: "approval",
      title: clip(a.title || `审批 #${a.id}`, 200), summary: null, ref: `approval:${a.id}`,
      meta: { status, approval_kind: String(a.kind), matter_id: Number(a.matter_id), waiting: status === "pending" },
    });
  }
  const tags = ids.map((id) => `%"m${id}"%`);
  for (const o of db.all<Row>(`SELECT * FROM matter_ops WHERE ${tags.map(() => "touches_json LIKE ?").join(" OR ")} ORDER BY id DESC LIMIT 100`, ...tags)) {
    out.push({
      id: `matter_op:${o.id}`, ts: Number(o.ts), kind: "task", source: "matter_op",
      title: clip(o.summary || o.kind, 200), summary: o.why ? clip(o.why, 200) : null, ref: null,
      meta: { op: String(o.kind), by: String(o.by), undone: o.undone_at != null },
    });
  }
  return out;
}

// ── the KB's strands ───────────────────────────────────────────────────────────────────────────────────────────

export interface KbAnswer { connected: boolean; rows: Record<string, unknown>[]; error: string | null }

/** One read-only KB call with structured rows; never throws (offline / old node / error → an honest answer). */
export async function kbRows(t: KbNodeTransport | undefined, tool: KbToolName, args: Record<string, unknown>): Promise<KbAnswer> {
  const target = t?.kbNode();
  if (!t || !target) return { connected: false, rows: [], error: null };
  const req: KbQueryReq = { tool, args: { ...args, rows: true }, scope: "owner", client: "untread-hub-timeline" };
  try {
    const res = await t.request(target.deviceId, "POST", "/node/v1/kb/query", req, KB_TIMEOUT_MS);
    if (res.status === 503) return { connected: false, rows: [], error: null };
    if (res.status !== 200) return { connected: true, rows: [], error: (res.body as { error?: string } | undefined)?.error ?? `HTTP ${res.status}` };
    const p = KbQueryRes.safeParse(res.body);
    if (!p.success) return { connected: true, rows: [], error: "知识库节点返回格式异常" };
    if (!p.data.ok) return { connected: true, rows: [], error: p.data.error ?? "知识库查询失败" };
    // a node from before #107 answers text only
    if (!p.data.rows) return { connected: true, rows: [], error: "知识库节点版本较旧，不返回结构化结果；升级节点后可见代码与决策" };
    return { connected: true, rows: p.data.rows, error: null };
  } catch (e) {
    if (e instanceof NodeOffline) return { connected: false, rows: [], error: null };
    return { connected: false, rows: [], error: String((e as Error)?.message ?? e).slice(0, 200) };
  }
}

const tsOf = (...vs: unknown[]): number | null => {
  for (const v of vs) {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v) { const n = Date.parse(v); if (Number.isFinite(n)) return n; }
  }
  return null;
};

/** kb_timeline rows (commits, PRs, agent sessions, decisions) → items. A `decision` event is a decision; the rest is code. */
export function kbEventItems(rows: Record<string, unknown>[], entityId: string): TimelineItem[] {
  const out: TimelineItem[] = [];
  for (const r of rows) {
    const ts = tsOf(r.ts);
    if (ts == null) continue;
    const kind = String(r.kind ?? "event");
    out.push({
      id: `kb_event:${String(r.id)}`, ts, kind: kind === "decision" ? "decision" : "code", source: `kb:${kind}`,
      title: clip(r.summary || r.artifact_title || kind, 200), summary: r.artifact_title ? clip(r.artifact_title, 160) : null,
      ref: r.artifact_id ? `kb:${String(r.artifact_id)}` : null,
      meta: { agent: str(r.agent), entity_id: entityId, entity: str(r.entity_name), decision_cues: Number(r.decision_cues ?? 0) },
    });
  }
  return out;
}

/** kb_recent rows (documents added or changed) → items. A local path is never sent as a link, only http(s). */
export function kbDocItems(rows: Record<string, unknown>[], entityId: string): TimelineItem[] {
  const out: TimelineItem[] = [];
  for (const r of rows) {
    const ts = tsOf(r.mtime);
    if (ts == null) continue;
    out.push({
      id: `kb_doc:${String(r.id)}`, ts, kind: "code", source: "kb:doc",
      title: clip(r.title || r.id, 200), summary: r.summary ? clip(r.summary, 200) : null,
      ref: `kb:${String(r.id)}`,
      meta: { category: str(r.category), doc_kind: str(r.kind), entity_id: entityId, entity: str(r.entity_name), link: isHttp(r.uri) ? String(r.uri) : null },
    });
  }
  return out;
}

export const claimView = (r: Record<string, unknown>): KbClaim => ({
  id: String(r.id), status: String(r.status ?? ""), topic: clip(r.topic, 200), text: clip(r.text, 600),
  doc_date: str(r.doc_date), superseded_by: str(r.superseded_by), entity_id: str(r.entity_id),
});

/** kb_claims rows → items (kind decision), dated by the document they came from. */
export function kbClaimItems(rows: Record<string, unknown>[]): TimelineItem[] {
  const out: TimelineItem[] = [];
  for (const r of rows) {
    const ts = tsOf(r.doc_date, r.updated_at);
    if (ts == null) continue;
    out.push({
      id: `claim:${String(r.id)}`, ts, kind: "decision", source: "kb:claim",
      title: clip(r.topic, 200), summary: clip(r.text, 400), ref: r.source_artifact ? `kb:${String(r.source_artifact)}` : null,
      meta: { status: String(r.status ?? ""), superseded_by: str(r.superseded_by), entity_id: str(r.entity_id), entity: str(r.entity_name) },
    });
  }
  return out;
}

/** Everything the KB has for these entities: items and claims, plus whether the node answered. */
export async function kbStrands(t: KbNodeTransport | undefined, entityIds: string[]): Promise<{ items: TimelineItem[]; claims: KbClaim[]; connected: boolean; error: string | null }> {
  if (!entityIds.length) return { items: [], claims: [], connected: !!t?.kbNode(), error: null };
  const per = await Promise.all(entityIds.map(async (id) => {
    const [ev, docs, cl] = await Promise.all([
      kbRows(t, "kb_timeline", { entity_id: id, limit: 150 }),
      kbRows(t, "kb_recent", { entity_id: id, days: 365, limit: 100 }),
      kbRows(t, "kb_claims", { entity_id: id, include_rejected: true, limit: 120 }),
    ]);
    return { id, ev, docs, cl };
  }));
  const items: TimelineItem[] = [], claims: KbClaim[] = [];
  let connected = false, error: string | null = null;
  for (const p of per) {
    for (const a of [p.ev, p.docs, p.cl]) { connected ||= a.connected; error ??= a.error; }
    items.push(...kbEventItems(p.ev.rows, p.id), ...kbDocItems(p.docs.rows, p.id), ...kbClaimItems(p.cl.rows));
    claims.push(...p.cl.rows.map(claimView));
  }
  return { items, claims, connected, error };
}

// ── putting the line together ───────────────────────────────────────────────────────────────────────────────────

export interface LineOpts { kinds?: string[]; limit?: number; before_ts?: number }

/** Dedupe, count per kind (before the kinds filter), filter, newest first, one page. */
export function mergeLine(items: TimelineItem[], o: LineOpts = {}) {
  const byId = new Map<string, TimelineItem>();
  for (const it of items) if (!byId.has(it.id)) byId.set(it.id, it);
  const all = [...byId.values()].filter((it) => o.before_ts === undefined || it.ts < o.before_ts);
  const counts: Record<string, number> = Object.fromEntries(TIMELINE_KINDS.map((k) => [k, 0]));
  for (const it of all) counts[it.kind] = (counts[it.kind] ?? 0) + 1;
  const kinds = o.kinds?.length ? new Set(o.kinds) : null;
  const shown = all.filter((it) => !kinds || kinds.has(it.kind)).sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id));
  const limit = Math.min(Math.max(o.limit ?? LIMIT_DEFAULT, 1), LIMIT_MAX);
  const page = shown.slice(0, limit);
  return { items: page, counts, next_before_ts: shown.length > limit ? page.at(-1)!.ts : null };
}

const byDateDesc = (a: KbClaim, b: KbClaim) => String(b.doc_date ?? "").localeCompare(String(a.doc_date ?? "")) || b.id.localeCompare(a.id);
/** active / disputed decisions first (at most 8), and the last few superseded / rejected ones */
export function claimOverview(claims: KbClaim[]) {
  const uniq = [...new Map(claims.map((c) => [c.id, c])).values()].sort(byDateDesc);
  return { decisions: uniq.filter((c) => OPEN_CLAIM.has(c.status)).slice(0, 8), settled: uniq.filter((c) => SETTLED_CLAIM.has(c.status)).slice(0, 5) };
}

function lineQuery(q: z.infer<typeof MatterTimelineQuery>): LineOpts | string {
  const kinds = q.kinds ? q.kinds.split(",").map((k) => k.trim()).filter(Boolean) : undefined;
  if (kinds?.some((k) => !(TIMELINE_KINDS as readonly string[]).includes(k))) return `kinds 是 ${TIMELINE_KINDS.join("、")} 里的，用逗号分开`;
  return { ...(kinds ? { kinds } : {}), ...(q.limit ? { limit: Number(q.limit) } : {}), ...(q.before_ts ? { before_ts: Number(q.before_ts) } : {}) };
}

// ── suggestions: which KB entity this matter is probably about ───────────────────────────────────────────────────

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(/[^a-z0-9一-鿿]+/).filter((w) => w.length >= 3);

/**
 * How well the matter's title and keys name this entity: 1 when a name / alias of 4+ characters appears in them,
 * 0.6 for a shorter one, 0.5 when a key appears inside a name, 0.4 when only whole words overlap. Deterministic and
 * free — a suggestion for me to confirm, never written on its own.
 */
export function matchScore(hay: string[], e: { name: string; aliases: string[] }): number {
  const hs = hay.map(norm).filter((h) => h.length >= 2);
  const names = [e.name, ...e.aliases].map(norm).filter((n) => n.length >= 2);
  let s = 0;
  for (const h of hs) for (const n of names) {
    if (h.includes(n)) s = Math.max(s, [...n].length >= 4 ? 1 : 0.6);
    else if (n.includes(h) && [...h].length >= 3) s = Math.max(s, 0.5);
  }
  if (s === 0) {
    const hw = new Set(hs.flatMap(words));
    if (names.flatMap(words).some((w) => hw.has(w))) s = 0.4;
  }
  return s;
}

export function candidatesFor(rows: Record<string, unknown>[], hay: string[]): KbEntityCandidate[] {
  return rows
    .filter((r) => typeof r.id === "string" && typeof r.name === "string")
    .map((r) => {
      const aliases = Array.isArray(r.aliases) ? r.aliases.filter((a): a is string => typeof a === "string") : [];
      const e = { id: String(r.id), kind: String(r.kind ?? ""), domain: String(r.domain ?? ""), name: String(r.name), aliases };
      return { ...e, score: matchScore(hay, e) };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 200);
}

// ── routes ─────────────────────────────────────────────────────────────────────────────────────────────────────

const ID = "(\\d{1,15})";

export function matterTimelineRoutes(d: { db: Db; kbNodes?: KbNodeTransport }): MatterTimelineRoute[] {
  const { db } = d;
  const matterRow = (id: number) => db.one<Row>("SELECT * FROM matters WHERE id = ?", id);
  const hayOf = (r: Row): string[] => {
    let keys: string[] = [];
    try { const v = JSON.parse(String(r.keys_json ?? "[]")); if (Array.isArray(v)) keys = v.map(String); } catch { /* no keys */ }
    return [String(r.title ?? ""), ...keys];
  };

  return [
    { method: "GET", path: `/api/v1/matters/${ID}/kb`, fn: async (_q, _c, m) => {
      const live = liveIdOf(db, Number(m[1]));
      const r = live == null ? undefined : matterRow(live);
      if (!r || live == null) return bad("没有这件事", 404);
      const bindings = bindingsFor(db, live);
      const ov = await kbRows(d.kbNodes, "kb_overview", {});
      const bound = new Set(bindings.map((b) => b.entity_id));
      const candidates = candidatesFor(ov.rows, hayOf(r)).filter((c) => !bound.has(c.id));
      return { status: 200, body: { bindings, candidates, kb: { connected: ov.connected, error: ov.error } } };
    } },

    { method: "POST", path: `/api/v1/matters/${ID}/kb`, fn: (req, c, m) => withOp(db, c, req, "matter.kb.bind", () => {
      const b = parse(MatterKbBindReq, req.body);
      if (!b) return bad("body: { entity_id, entity_name? }");
      const id = liveIdOf(db, Number(m[1]));
      if (id == null) return bad("没有这件事", 404);
      db.run(
        `INSERT INTO matter_kb(matter_id, entity_id, entity_name, by, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(matter_id, entity_id) DO UPDATE SET entity_name = COALESCE(excluded.entity_name, entity_name)`,
        id, b.entity_id, b.entity_name || null, who(c), Date.now(),
      );
      return { status: 200, body: { bindings: bindingsFor(db, id) } };
    }) },

    { method: "POST", path: `/api/v1/matters/${ID}/kb/unbind`, fn: (req, c, m) => withOp(db, c, req, "matter.kb.unbind", () => {
      const b = parse(MatterKbBindReq, req.body);
      if (!b) return bad("body: { entity_id }");
      const id = liveIdOf(db, Number(m[1]));
      if (id == null) return bad("没有这件事", 404);
      if (!db.run("DELETE FROM matter_kb WHERE matter_id = ? AND entity_id = ?", id, b.entity_id).changes) return bad("这件事没有绑这个实体", 404);
      return { status: 200, body: { bindings: bindingsFor(db, id) } };
    }) },

    { method: "GET", path: `/api/v1/matters/${ID}/timeline`, fn: async (req, _c, m) => {
      const q = parse(MatterTimelineQuery, req.query);
      const opts = q ? lineQuery(q) : "kinds, limit, before_ts";
      if (typeof opts === "string") return bad(opts);
      const live = liveIdOf(db, Number(m[1]));
      const r = live == null ? undefined : matterRow(live);
      if (!r || live == null) return bad("没有这件事", 404);
      // the hub's part first, in one transaction with its seq
      const local = db.tx(() => ({ seq: headSeq(db), matter: matterView(db, r), bindings: bindingsFor(db, live), items: localItems(db, familyOf(db, live)) }));
      const kb = await kbStrands(d.kbNodes, [...new Set(local.bindings.map((b) => b.entity_id))]);
      const line = mergeLine([...local.items, ...kb.items], opts);
      return { status: 200, body: {
        seq: local.seq, matter: local.matter, bindings: local.bindings,
        overview: {
          status: local.matter.status,
          ...claimOverview(kb.claims),
          waiting: local.items.filter((it) => it.meta.waiting === true).sort((a, b) => b.ts - a.ts).slice(0, 20),
        },
        ...line,
        kb: { connected: kb.connected, error: kb.error },
      } };
    } },

    { method: "GET", path: "/api/v1/kb/entities/([^/]{1,240})/timeline", fn: async (req, _c, m) => {
      const q = parse(MatterTimelineQuery, req.query);
      const opts = q ? lineQuery(q) : "kinds, limit, before_ts";
      if (typeof opts === "string") return bad(opts);
      // raw, not %-encoded: roleCheck refuses `%` in any path (link/roles.ts); KB ids are ent:<kind>:<slug>, no `/`
      const entityId = m[1]!;
      const local = db.tx(() => {
        const mids = db.all<Row>("SELECT DISTINCT matter_id FROM matter_kb WHERE entity_id = ? ORDER BY matter_id", entityId)
          .map((x) => liveIdOf(db, Number(x.matter_id))).filter((x): x is number => x != null);
        const rows = [...new Set(mids)].map((id) => matterRow(id)).filter((x): x is Row => !!x);
        const ids = [...new Set(rows.flatMap((x) => familyOf(db, Number(x.id))))];
        return { seq: headSeq(db), matters: rows.map((x) => matterView(db, x)), items: localItems(db, ids) };
      });
      const kb = await kbStrands(d.kbNodes, [entityId]);
      return { status: 200, body: {
        seq: local.seq, entity_id: entityId, matters: local.matters, decisions: claimOverview(kb.claims).decisions,
        ...mergeLine([...local.items, ...kb.items], opts),
        kb: { connected: kb.connected, error: kb.error },
      } };
    } },
  ];
}
