// 红尘里修, the data layer (DESIGN §读5, §觉, §改1, §寸3), ported from core/src/life.ts: 随手记, the timeline, 前瞻,
// 复盘, 习气 / 节律 and 谁先看见. Everything here is owner or personal level (ledgers.ts PRIVACY); who may read it whole
// is memory/self-guard.ts. The rules that matter are in code, not prompts:
//   - an outlook is frozen once written; later feelings are appended as revisits (§觉2, §参1)
//   - a review without my own words is stored as 未聊; the agent's 对照 is dropped then (§觉4)
//   - a noticing credited to me must quote words I actually said in that review (§寸3)
//   - habit / rhythm candidates need evidence; only I endorse or drop them; 送一程 and 淡了 are decided by code (§寸4)
// self/habits.md and self/rhythms.md are rendered from self_items: nobody edits them by hand.
// The timeline is a function (04 §12: timeline_query, not a SQL view), merged here from each table.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { all, emit, kvGet, kvSet, one, run, tx } from "../db/ambient.ts";
import { measureConf } from "../config/load.ts";
import { home } from "../home.ts";
import { log } from "../log.ts";
import { appendJournal } from "../memory/pages.ts";
import { commitMemory } from "../memory/wiki.ts";
import { localStamp, parseLocal } from "../time.ts";
import { familyIds, inList } from "./matters.ts";
import type { LifeLine } from "../../../protocol/api/ledgers.ts";

export const DOMAINS = ["work", "family", "friends", "body", "mind"] as const;
export const DOMAIN_ZH: Record<string, string> = { work: "工作", family: "家庭", friends: "朋友", body: "身体", mind: "心" };
const DAY = 86400_000;
const jr = (text: string, src: string, run_id?: string) => { void appendJournal(text, { src, run: run_id }).catch(() => undefined); };
const parse = <T>(s: unknown, d: T): T => { try { return typeof s === "string" && s ? (JSON.parse(s) as T) : d; } catch { return d; } };

// ───────────── time helpers ─────────────

export const today = (ms = Date.now()) => localStamp(ms).slice(0, 10);
export const startOfDay = (ms = Date.now()) => parseLocal(`${today(ms)} 00:00`)!;
/** ISO week of the local date, "2026-W47" */
export function isoWeek(ms = Date.now()): string {
  const dt = new Date(`${today(ms)}T00:00:00Z`);
  const wd = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - wd);
  const y = dt.getUTCFullYear();
  return `${y}-W${String(Math.ceil(((dt.getTime() - Date.UTC(y, 0, 1)) / DAY + 1) / 7)).padStart(2, "0")}`;
}
/** local Monday 00:00 of the week containing ms */
export function weekStart(ms = Date.now()): number {
  const wd = new Date(`${today(ms)}T12:00:00Z`).getUTCDay() || 7;
  return startOfDay(startOfDay(ms) - (wd - 1) * DAY + 12 * 3600_000);
}
export const monthOf = (ms = Date.now()) => today(ms).slice(0, 7);
export const monthStart = (ms = Date.now()) => parseLocal(`${monthOf(ms)}-01 00:00`)!;
/** a local date's start, or its last ms with end */
export const dateMs = (d: string, end = false) => parseLocal(`${d} 00:00`)! + (end ? DAY - 1 : 0);

// ───────────── 随手记 ─────────────

export function addNote(o: { text: string; domain?: string; matterId?: number; people?: string[]; src: string; runId?: string }): number {
  const id = tx(() => {
    const r = run("INSERT INTO life_notes(ts, text, domain, matter_id, people_json, src) VALUES(?,?,?,?,?,?)",
      Date.now(), o.text.trim(), o.domain ?? null, o.matterId ?? null, o.people?.length ? JSON.stringify(o.people) : null, o.src);
    const id = Number(r.lastInsertRowid);
    emit("note", id);
    return id;
  });
  jr(`随手记 #${id}${o.domain ? `（${DOMAIN_ZH[o.domain] ?? o.domain}）` : ""}：${o.text}`, o.src, o.runId);
  return id;
}

// ───────────── timeline (§读5.3) ─────────────

export const TIMELINE_KINDS = ["said", "said_group", "note", "sent", "approval", "task", "matter", "event", "outlook", "revisit", "review"] as const;
const KIND_ZH: Record<string, string> = { said: "我说", said_group: "我在群里", note: "随手记", sent: "代发", approval: "审批", task: "任务", matter: "事", event: "事件", outlook: "前瞻", revisit: "回看", review: "复盘" };
const LEVEL_TAG: Record<string, string> = { decide: "〔要你拍板〕", reply: "〔要你回〕", watch: "〔要盯〕" };
const STATE_TAG: Record<string, string> = { open: "（等我）", dropped: "（不用了）" };
const workOnly = (d: unknown) => (d === "work" ? "work" : null);

export interface TimelineOpts { from: number; to: number; kinds?: string[]; matter?: number; domain?: string; person?: number; q?: string; limit?: number }

/** Every line in [from, to], all kinds, oldest first. Filters other than the time window are applied by `timeline`. */
function lines(from: number, to: number): LifeLine[] {
  const out: LifeLine[] = [];
  const L = (kind: string, ts: unknown, ref: string, text: unknown, domain: string | null, matter: unknown, people: string[] = [], place: unknown = null) => {
    if (ts == null) return;
    out.push({ kind, ts: Number(ts), ref, text: String(text ?? ""), domain, matter_id: matter == null ? null : Number(matter), people, place: place == null ? null : String(place) });
  };
  const w = (col: string) => `${col} >= ? AND ${col} <= ?`;
  for (const m of all(`SELECT id, ts, text FROM messages WHERE lane='feishu:dm:owner' AND sender_kind='owner' AND ${w("ts")}`, from, to)) L("said", m.ts, `msg:${m.id}`, m.text, null, null);
  // what I typed into a client: the inbox row is the message (W3a)
  for (const r of all(`SELECT id, ts, payload_json FROM inbox WHERE kind='user' AND device_id IS NOT NULL AND lane LIKE 'console:%' AND ${w("ts")}`, from, to))
    L("said", r.ts, `input:${r.id}`, parse<{ text?: string }>(r.payload_json, {}).text ?? "", null, null);
  for (const m of all(`SELECT id, ts, text FROM messages WHERE surface='feishu:group' AND sender_kind='owner' AND ${w("ts")}`, from, to)) L("said_group", m.ts, `msg:${m.id}`, m.text, "work", null);
  for (const n of all(`SELECT * FROM life_notes WHERE ${w("ts")}`, from, to)) L("note", n.ts, `note:${n.id}`, n.text, n.domain ?? null, n.matter_id, parse<string[]>(n.people_json, []));
  for (const o of all(`SELECT o.ts, o.approval_id, o.payload, a.matter_id FROM outbox o JOIN approvals a ON a.id = o.approval_id WHERE o.status='sent' AND ${w("o.ts")}`, from, to))
    L("sent", o.ts, `approval:${o.approval_id}`, o.payload, null, o.matter_id);
  for (const a of all(`SELECT id, decided_at, title, status, draft_version, decide_note, matter_id FROM approvals WHERE decided_at IS NOT NULL AND ${w("decided_at")}`, from, to))
    L("approval", a.decided_at, `approval:${a.id}`, `${a.title ?? ""} → ${a.status}${Number(a.draft_version) > 1 ? `（改了 ${Number(a.draft_version) - 1} 次）` : ""}${a.decide_note ? `；我的话：${a.decide_note}` : ""}`, null, a.matter_id);
  for (const t of all(`SELECT id, COALESCE(started, ts) AS s, ended, status, goal, matter_id FROM tasks WHERE (${w("COALESCE(started, ts)")}) OR (ended IS NOT NULL AND ${w("ended")})`, from, to, from, to)) {
    if (t.s >= from && t.s <= to) L("task", t.s, `task:${t.id}`, `开工：${t.goal}`, null, t.matter_id);
    if (t.ended != null && t.ended >= from && t.ended <= to) L("task", t.ended, `task:${t.id}`, `${t.status === "done" ? "完成：" : t.status === "failed" ? "失败：" : `${t.status}：`}${t.goal}`, null, t.matter_id);
  }
  for (const m of all(`SELECT id, title, domain, status, opened_at, closed_at FROM matters WHERE (${w("opened_at")}) OR (closed_at IS NOT NULL AND ${w("closed_at")})`, from, to, from, to)) {
    if (m.opened_at >= from && m.opened_at <= to) L("matter", m.opened_at, `matter:${m.id}`, `起：${m.title}`, workOnly(m.domain), m.id);
    if (m.closed_at != null && m.closed_at >= from && m.closed_at <= to) L("matter", m.closed_at, `matter:${m.id}`, `${m.status}：${m.title}`, workOnly(m.domain), m.id);
  }
  // §读2.5: events on a matter or that needed me; the rest (fyi noise) stays in the ledger only
  for (const e of all(`SELECT * FROM events WHERE (matter_id IS NOT NULL OR level IN ('reply','decide')) AND ${w("ts")}`, from, to))
    L("event", e.ts, `event:${e.id}`, `${LEVEL_TAG[e.level] ?? ""}${e.place ? `「${e.place}」` : ""}${e.actor ? `${e.actor}：` : ""}${e.summary}${STATE_TAG[e.state] ?? ""}`, workOnly(e.domain), e.matter_id, e.actor ? [String(e.actor)] : [], e.place);
  for (const o of all(`SELECT * FROM outlooks WHERE ${w("ts")}`, from, to)) L("outlook", o.ts, `outlook:${o.id}`, `${o.horizon} ${o.period}：${o.text}`, null, o.matter_id);
  for (const r of all(`SELECT * FROM outlook_revisits WHERE ${w("ts")}`, from, to)) L("revisit", r.ts, `outlook:${r.outlook_id}`, `回看：${r.text ?? ""}`, null, null);
  for (const r of all(`SELECT * FROM reviews WHERE ${w("ts")}`, from, to))
    L("review", r.ts, `review:${r.id}`, `${r.kind} ${r.period} 复盘${r.status !== "unchatted" ? "" : r.delivery === "not_sent" ? "（没发出）" : r.delivery === "replied" ? "（我回过，没落档）" : "（未聊）"}`, null, r.matter_id);
  return out.sort((a, b) => a.ts - b.ts || a.ref.localeCompare(b.ref));
}

const personNames = (id: number): string[] => {
  const p = one("SELECT name FROM persons WHERE id=?", id);
  if (!p) return [];
  return [String(p.name), ...all("SELECT alias FROM person_aliases WHERE person_id=? AND kind IN ('name','aka')", id).map((a) => String(a.alias))].filter(Boolean);
};

/** timeline_query (§读5.3): the window's lines after filters, newest `limit` kept (oldest first), and the per-kind counts. */
export function timeline(o: TimelineOpts): { lines: LifeLine[]; kinds: Record<string, number>; truncated: boolean } {
  let xs = lines(o.from, o.to);
  if (o.matter) { const fam = new Set(familyIds(o.matter)); xs = xs.filter((l) => l.matter_id != null && fam.has(l.matter_id)); }   // a 主线 includes its 子事
  if (o.domain) xs = xs.filter((l) => l.domain === o.domain);
  if (o.person) { const names = personNames(o.person); xs = xs.filter((l) => names.some((n) => l.people.includes(n) || l.text.includes(n))); }
  if (o.q) xs = xs.filter((l) => l.text.includes(o.q!));
  const kinds: Record<string, number> = {};
  for (const l of xs) kinds[l.kind] = (kinds[l.kind] ?? 0) + 1;
  if (o.kinds?.length) xs = xs.filter((l) => o.kinds!.includes(l.kind));
  const limit = Math.min(o.limit ?? 500, 2000);
  return { lines: xs.slice(-limit), kinds, truncated: xs.length > limit };
}

export function timelineText(o: TimelineOpts, width = 200): string {
  const { lines: rows, truncated } = timeline({ limit: 200, ...o });
  const head = `时间线 ${localStamp(o.from).slice(0, 16)} ~ ${localStamp(o.to).slice(0, 16)}，${rows.length} 条${truncated ? "（太多，只给最近的）" : ""}`;
  if (!rows.length) return `${head}\n（这段时间没有记录）`;
  return `${head}\n${rows.map((r) => {
    const t = r.text.replace(/\s*\n\s*/g, " / ");
    return `${localStamp(r.ts).slice(5, 16)} [${KIND_ZH[r.kind] ?? r.kind}] ${t.length > width ? t.slice(0, width) + "…" : t}${r.matter_id ? `（事 #${r.matter_id}）` : ""}${/^(note|approval|task|outlook|review|event):/.test(r.ref) ? ` ‹${r.ref}›` : ""}`;
  }).join("\n")}`;
}

/** anything I did or said in this window (decides whether a day review is worth sending) */
export function ownerActivity(from: number, to: number): number {
  return timeline({ from, to: to - 1, kinds: ["said", "said_group", "note", "approval", "matter"] }).lines.length;
}

// ───────────── 前瞻 (§觉2) ─────────────

const CAP: Record<string, number> = { day: 1, week: 3, month: 3, matter: 3 };
export interface OutlookItem { text: string; why_refs?: string[]; look_for?: string; revisit_at?: string }

export function periodOk(horizon: string, period: string): boolean {
  return horizon === "day" ? /^\d{4}-\d{2}-\d{2}$/.test(period) : horizon === "week" ? /^\d{4}-W\d{2}$/.test(period)
    : horizon === "month" ? /^\d{4}-\d{2}$/.test(period) : horizon === "matter" ? /^matter:\d+$/.test(period) : false;
}

const frozen = (...parts: unknown[]) => createHash("sha256").update(parts.map((p) => JSON.stringify(p ?? null)).join("\u0000")).digest("hex");

export function submitOutlook(o: { horizon: string; period: string; items: OutlookItem[]; runId: string; matterId?: number; lane?: string }): number[] {
  if (!periodOk(o.horizon, o.period)) throw new Error(`period for ${o.horizon} must look like ${({ day: "2026-11-18", week: "2026-W47", month: "2026-11", matter: "matter:3" } as Record<string, string>)[o.horizon] ?? "day|week|month|matter"}`);
  const ids = tx(() => {
    const have = Number(one("SELECT COUNT(*) n FROM outlooks WHERE horizon=? AND period=?", o.horizon, o.period)!.n);
    if (have + o.items.length > CAP[o.horizon]!) throw new Error(`${o.horizon} 前瞻最多 ${CAP[o.horizon]} 条，${o.period} 已经有 ${have} 条（写下后不能改；少而准）`);
    const matterId = o.matterId ?? (o.horizon === "matter" ? Number(o.period.slice(7)) : null);
    return o.items.map((it) => {
      const why = JSON.stringify(it.why_refs ?? []);
      const id = Number(run(
        "INSERT INTO outlooks(horizon, period, lane, text, why_refs_json, look_for, revisit_at, frozen_hash, matter_id, run_id, ts) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        o.horizon, o.period, o.lane ?? null, it.text.trim(), why, it.look_for ?? null, it.revisit_at ?? null,
        frozen(it.text.trim(), why, it.look_for, it.revisit_at), matterId, o.runId, Date.now()).lastInsertRowid);
      emit("outlook", id);
      return id;
    });
  });
  for (const [i, it] of o.items.entries()) jr(`前瞻 #${ids[i]}（${o.horizon} ${o.period}）：${it.text}${it.look_for ? `；到时留意：${it.look_for}` : ""}`, "outlook", o.runId);
  if (o.horizon === "week" || o.horizon === "month") {
    const rel = `self/outlooks/${o.period}.md`, f = join(home().agentHome, rel);
    mkdirSync(dirname(f), { recursive: true });
    const cur = existsSync(f) ? readFileSync(f, "utf8") : `---\nvisibility: owner\n---\n# ${o.horizon === "week" ? "周" : "月"}前瞻 ${o.period}\n\n写下后不改；回看追加在 outlook_revisits 里。\n`;
    writeFileSync(f, `${cur.trimEnd()}\n\n${o.items.map((it, i) => `## #${ids[i]} ${it.text}\n- 依据：${(it.why_refs ?? []).join("、") || "（无）"}\n- 到时留意：${it.look_for ?? "—"}\n- 回看：${it.revisit_at ?? "下一期复盘"}`).join("\n\n")}\n`);
    void commitMemory(`outlook: ${o.horizon} ${o.period}`);
  }
  return ids;
}

export function revisitOutlook(id: number, o: { text: string; feeling?: string; src: string; runId?: string }): number {
  const ol = one("SELECT * FROM outlooks WHERE id=?", id);
  if (!ol) throw new Error(`没有前瞻 #${id}`);
  const rid = tx(() => {
    const r = Number(run("INSERT INTO outlook_revisits(outlook_id, ts, text, feeling, src, run_id) VALUES(?,?,?,?,?,?)", id, Date.now(), o.text.trim(), o.feeling ?? null, o.src, o.runId ?? null).lastInsertRowid);
    run("UPDATE outlooks SET status='revisited' WHERE id=?", id);
    emit("outlook", id);
    return r;
  });
  jr(`回看前瞻 #${id}（${String(ol.text).slice(0, 40)}）：${o.text}`, o.src, o.runId);
  return rid;
}

export function outlooksText(horizon: string, period: string): string {
  const rows = all("SELECT * FROM outlooks WHERE horizon=? AND period=? ORDER BY id", horizon, period);
  if (!rows.length) return "（没有）";
  return rows.map((o) => {
    const rv = all("SELECT text FROM outlook_revisits WHERE outlook_id=? ORDER BY id", o.id).map((r) => r.text);
    return `#${o.id} ${o.text}${o.look_for ? `（到时留意：${o.look_for}）` : ""}${rv.length ? `\n  已回看：${rv.join(" / ")}` : ""}`;
  }).join("\n");
}

// ───────────── 习气 / 节律 (§改1, §寸3) ─────────────

const STATUS_ZH: Record<string, string> = { candidate: "候选", endorsed: "我认可", seeing_off: "送一程", dropped: "不认", faded: "淡了", let_go: "放下" };
export type SelfStatus = "candidate" | "endorsed" | "seeing_off" | "dropped" | "faded" | "let_go";

/** §寸4: status changes the morning diff counts (counts only: the content of self/ stays out of groups) */
function noteSelfChange(kind: "seeing_off" | "faded" | "let_go" | "back") {
  const c = parse<Record<string, number>>(kvGet("self.changes"), {});
  c[kind] = (c[kind] ?? 0) + 1;
  kvSet("self.changes", JSON.stringify(c));
}
export function takeSelfChanges(peek = false): Record<string, number> {
  const c = parse<Record<string, number>>(kvGet("self.changes"), {});
  if (!peek) kvSet("self.changes", "{}");
  return c;
}

export function listSelfItems(o: { kind?: string; statuses?: string[] } = {}) {
  const where: string[] = [], args: unknown[] = [];
  if (o.kind) { where.push("kind=?"); args.push(o.kind); }
  if (o.statuses?.length) { where.push(`status IN (${inList(o.statuses)})`); args.push(...o.statuses); }
  return all(`SELECT * FROM self_items ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY kind, status, id`, ...args);
}

export function selfItemsText(o: { kind?: string; statuses?: string[] } = {}): string {
  const rows = listSelfItems(o);
  if (!rows.length) return "（还没有）";
  return rows.map((r) => `#${r.id} [${r.kind === "habit" ? "习气" : "节律"} · ${STATUS_ZH[r.status] ?? r.status}${r.side ? ` · ${r.side === "drain" ? "耗" : "养"}` : ""}] ${r.text}（证据 ${parse<string[]>(r.evidence_json, []).length} 条，最近 ${r.last_seen ? today(r.last_seen) : "—"}）`).join("\n");
}

/** dream: a new candidate, or more evidence for an existing one. A dismissed candidate (dismissals self_candidate) isn't raised again. */
export function upsertCandidate(o: { id?: number; kind: "habit" | "rhythm"; text: string; evidence: string[]; ownerSaid: boolean; side?: "drain" | "nourish" | null }): number {
  const now = Date.now();
  if (o.id) {
    const cur = one("SELECT * FROM self_items WHERE id=?", o.id);
    if (!cur) throw new Error(`没有条目 #${o.id}`);
    if (cur.status === "let_go") throw new Error(`#${o.id} 我放下了：不再为它攒证据，也不要换个说法重提`);
    const ev = [...new Set([...parse<string[]>(cur.evidence_json, []), ...o.evidence])];
    // §寸4: new evidence brings a faded item back only as a candidate; I have to endorse it again
    const status = cur.status === "faded" ? "candidate" : cur.status;
    tx(() => {
      run("UPDATE self_items SET evidence_json=?, owner_said=MAX(owner_said, ?), last_seen=?, updated_at=?, status=? WHERE id=?", JSON.stringify(ev), o.ownerSaid ? 1 : 0, now, now, status, o.id!);
      emit("self_item", o.id!);
    });
    if (status !== cur.status) {
      jr(`${cur.kind === "habit" ? "习气" : "节律"} #${o.id}「${String(cur.text).slice(0, 40)}」淡了之后又有新证据 → 回到候选，要我再认一次`, "system");
      noteSelfChange("back");
    }
    renderSelf();
    return o.id;
  }
  if (isDismissedCandidate(o.kind, o.text)) throw new Error("这条我删过（不要了），没有新证据不再提");
  const id = tx(() => {
    const id = Number(run("INSERT INTO self_items(kind, side, text, status, evidence_json, owner_said, first_seen, last_seen, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
      o.kind, o.side ?? null, o.text.trim(), "candidate", JSON.stringify(o.evidence), o.ownerSaid ? 1 : 0, now, now, now).lastInsertRowid);
    emit("self_item", id);
    return id;
  });
  renderSelf();
  return id;
}

/** the fingerprint a deleted candidate leaves in dismissals (kind self_candidate) */
export const candidateFp = (kind: string, text: string) => `${kind}:${text.replace(/[\s\p{P}]+/gu, "").toLowerCase().slice(0, 200)}`;
const isDismissedCandidate = (kind: string, text: string) =>
  !!one("SELECT 1 FROM dismissals WHERE kind='self_candidate' AND fp=? AND status IN ('active','final')", candidateFp(kind, text));

/** my word only: endorse, drop (不认), let go (放下), back to candidate, or bring back from 送一程 / 淡了 / 放下 */
export function markSelfItem(id: number, status: Exclude<SelfStatus, "faded">, note?: string, src = "owner@self"): string {
  const cur = one("SELECT * FROM self_items WHERE id=?", id);
  if (!cur) throw new Error(`没有条目 #${id}`);
  tx(() => {
    run("UPDATE self_items SET status=?, note=?, updated_at=? WHERE id=?", status, note ?? cur.note, Date.now(), id);
    emit("self_item", id);
  });
  jr(`${cur.kind === "habit" ? "习气" : "节律"} #${id}「${String(cur.text).slice(0, 40)}」：${STATUS_ZH[cur.status]} → ${STATUS_ZH[status]}${note ? `（${note}）` : ""}`, src);
  if (status === "let_go" && cur.status !== "let_go") noteSelfChange("let_go");
  renderSelf();
  return `#${id} ${STATUS_ZH[cur.status]} → ${STATUS_ZH[status]}`;
}

/** I fix the wording, side or note (PATCH /api/v1/self/items/:id). */
export function editSelfItem(id: number, p: { text?: string; side?: string | null; note?: string | null }, src = "owner@client") {
  const cur = one("SELECT * FROM self_items WHERE id=?", id);
  if (!cur) throw new Error(`没有条目 #${id}`);
  tx(() => {
    run("UPDATE self_items SET text=?, side=?, note=?, updated_at=? WHERE id=?",
      p.text?.trim() ?? cur.text, p.side === undefined ? cur.side : p.side, p.note === undefined ? cur.note : p.note, Date.now(), id);
    emit("self_item", id);
  });
  jr(`${cur.kind === "habit" ? "习气" : "节律"} #${id} 我改了${p.text ? `：${p.text.slice(0, 60)}` : "备注或耗养"}`, src);
  renderSelf();
}

/** I name one myself (owner_said, endorsed). */
export function createSelfItem(o: { kind: "habit" | "rhythm"; text: string; side?: string | null }, src = "owner@client"): number {
  const now = Date.now();
  const id = tx(() => {
    const id = Number(run("INSERT INTO self_items(kind, side, text, status, evidence_json, owner_said, first_seen, last_seen, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
      o.kind, o.side ?? null, o.text.trim(), "endorsed", JSON.stringify([`said:${src}`]), 1, now, now, now).lastInsertRowid);
    emit("self_item", id);
    return id;
  });
  jr(`${o.kind === "habit" ? "习气" : "节律"} #${id} 我自己写下：${o.text.slice(0, 60)}`, src);
  renderSelf();
  return id;
}

/** Gone from self_items and the rendered pages. A candidate also leaves a dismissal so it isn't raised again without new evidence. */
export function deleteSelfItem(id: number, o: { src: string; reason?: string }) {
  const cur = one("SELECT * FROM self_items WHERE id=?", id);
  if (!cur) throw new Error(`没有条目 #${id}`);
  tx(() => {
    if (cur.status === "candidate")
      run(`INSERT INTO dismissals(ts, kind, fp, text, ref, reason, src) VALUES(?,?,?,?,?,?,?) ON CONFLICT(kind, fp) DO UPDATE SET status='active', ts=excluded.ts`,
        Date.now(), "self_candidate", candidateFp(cur.kind, cur.text), cur.text, `self_item:${id}`, o.reason ?? null, o.src);
    run("DELETE FROM self_items WHERE id=?", id);
    emit("self_item", id, "delete");
  });
  jr(`${cur.kind === "habit" ? "习气" : "节律"} #${id}「${String(cur.text).slice(0, 40)}」删了`, o.src);
  renderSelf();
  return cur;
}

/** §寸4 淡了: endorsed (or 送一程) with no new evidence, mention or word from me for fade_days stops being cited. Nightly. */
export function fadeSelfItems(now = Date.now()): number[] {
  const { fade_days } = measureConf();
  const cutoff = now - fade_days * DAY;
  const stale = all(`SELECT s.id, s.kind, s.text FROM self_items s
    WHERE s.status IN ('endorsed','seeing_off')
      AND MAX(COALESCE(s.last_seen,0), COALESCE(s.updated_at,0), COALESCE((SELECT MAX(ts) FROM noticings n WHERE n.item_id=s.id),0)) < ?`, cutoff);
  for (const s of stale) {
    tx(() => { run("UPDATE self_items SET status='faded', updated_at=? WHERE id=?", now, s.id); emit("self_item", Number(s.id)); });
    jr(`${s.kind === "habit" ? "习气" : "节律"} #${s.id}「${String(s.text).slice(0, 40)}」→ 淡了（${fade_days} 天没有新证据；不再引用，条目留着）`, "system");
    noteSelfChange("faded");
  }
  if (stale.length) renderSelf();
  return stale.map((s) => Number(s.id));
}

export function renderSelf() {
  let changed = false;
  for (const [kind, file, title] of [["habit", "habits.md", "习气观察"], ["rhythm", "rhythms.md", "节律"]] as const) {
    const rows = listSelfItems({ kind });
    const sec = (st: string) => rows.filter((r) => r.status === st).map((r) => {
      const ev = parse<string[]>(r.evidence_json, []);
      return `- **#${r.id}** ${r.text}${r.side ? `（${r.side === "drain" ? "耗" : "养"}）` : ""}\n  - 证据：${ev.join("、") || "—"}${r.owner_said ? "（含我的原话）" : ""}\n  - 首次 ${r.first_seen ? today(r.first_seen) : "—"}，最近 ${r.last_seen ? today(r.last_seen) : "—"}${r.note ? `\n  - 备注：${r.note}` : ""}`;
    }).join("\n") || "（无）";
    const text = `---\nvisibility: owner\n---\n# ${title}\n\n由代码按 self_items 生成，不要手改：要认可、不认、放下或改写，直接跟 agent 说，或在客户端里改。只描述行为，不下人格结论。\n\n## 我认可\n${sec("endorsed")}\n\n## 送一程（最近几次都是我自己先看见的；不再主动提）\n${sec("seeing_off")}\n\n## 候选\n${sec("candidate")}\n\n## 淡了（很久没有新证据；不再引用，再出现会回到候选）\n${sec("faded")}\n\n## 放下（我决定不再背着它；不再提，说「恢复」才回来）\n${sec("let_go")}\n\n## 不认\n${sec("dropped")}\n`;
    const f = join(home().agentHome, "self", file);
    mkdirSync(dirname(f), { recursive: true });
    if (!existsSync(f) || readFileSync(f, "utf8") !== text) { writeFileSync(f, text); changed = true; }
  }
  if (changed) void commitMemory("self: habits and rhythms");
}

// ───────────── 复盘 (§觉4) + 谁先看见 ─────────────

export interface Noticing { item_id?: number; item_text: string; who: "owner" | "agent"; prompted?: boolean; echo?: boolean; quote?: string }
export interface QuestionFeedback { q: string; response: "talked" | "short" | "declined" | "none" }

export function submitReview(o: {
  kind: "day" | "week" | "month" | "matter"; period: string; matterId?: number; facts: string; ownerWords: string[]; agentNotes?: string;
  noticings: Noticing[]; questions: QuestionFeedback[]; runId: string;
  /** only when code files it (§觉4): how the round ended, and a line saying so in place of my words */
  delivery?: "sent" | "replied" | "not_sent"; deliveryNote?: string;
}): { id: number; rel: string; hints: string[] } {
  const words = o.ownerWords.map((w) => w.trim()).filter(Boolean);
  const chatted = words.length > 0;
  // §寸3: credit to me only with a quote of what I said here
  for (const n of o.noticings) {
    if (n.who === "owner" && (!n.quote || !words.some((w) => w.includes(n.quote!.trim()) || n.quote!.includes(w))))
      throw new Error(`noticing「${n.item_text}」记成我先看见，需要 quote 是我在这次复盘里的原话（owner_words 里的一句）`);
    if (n.item_id && !one("SELECT 1 FROM self_items WHERE id=?", n.item_id)) throw new Error(`没有条目 #${n.item_id}`);
  }
  // code's 未聊 is a placeholder: a real conversation filed later replaces the row, and an empty filing adds nothing
  const placeholder = o.kind === "matter" ? undefined : one("SELECT id, file_path FROM reviews WHERE kind=? AND period=? AND delivery IS NOT NULL", o.kind, o.period);
  if (placeholder && !chatted) return { id: Number(placeholder.id), rel: String(placeholder.file_path), hints: [] };
  const notes = chatted ? (o.agentNotes?.trim() || "") : "";
  const md = `## 事实\n${o.facts.trim()}\n\n## 我说的（原话）\n${chatted ? words.map((w) => `- ${w}`).join("\n") : `未聊${o.deliveryNote ? `（${o.deliveryNote}）` : ""}`}\n\n## 对照（agent 从记录里注意到的，不是结论）\n${notes || (chatted ? "（无）" : "未聊时不写")}\n`;
  let rel: string;
  const ah = home().agentHome;
  if (o.kind === "matter") {
    if (!o.matterId) throw new Error("事收复盘要带 matter_id");
    const m = one("SELECT * FROM matters WHERE id=?", o.matterId);
    if (!m) throw new Error(`没有事 #${o.matterId}`);
    rel = m.file_path ?? `matters/${o.matterId}.md`;
    const f = join(ah, rel);
    mkdirSync(dirname(f), { recursive: true });
    const cur = existsSync(f) ? readFileSync(f, "utf8") : `# ${m.title}\n`;
    writeFileSync(f, `${cur.trimEnd()}\n\n# 复盘（${today()}）\n\n${md.replace(/^## /gm, "### ")}`);
  } else {
    rel = `self/reviews/${o.period}-${o.kind}.md`;
    const f = join(ah, rel);
    mkdirSync(dirname(f), { recursive: true });
    const cur = existsSync(f) ? readFileSync(f, "utf8").trimEnd() + "\n\n---\n\n" : `---\nvisibility: owner\n---\n# ${({ day: "日", week: "周", month: "月" } as Record<string, string>)[o.kind]}复盘 ${o.period}\n\n`;
    writeFileSync(f, `${cur}${md}`);
  }
  const hints: string[] = [];
  const id = tx(() => {
    if (placeholder) { run("DELETE FROM reviews WHERE id=?", placeholder.id); emit("review", Number(placeholder.id), "delete"); }
    if (o.kind === "matter") run("UPDATE matters SET status='reviewed', reviewed_at=? WHERE id=?", Date.now(), o.matterId!);
    const id = Number(run("INSERT INTO reviews(kind, period, matter_id, facts, owner_words_json, agent_notes, status, file_path, run_id, ts, delivery) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      o.kind, o.period, o.matterId ?? null, o.facts, JSON.stringify(words), notes || null, chatted ? "chatted" : "unchatted", rel, o.runId, Date.now(), o.delivery ?? null).lastInsertRowid);
    emit("review", id);
    // §进2.2 陪伴: how each question landed is a signal for improve
    for (const q of o.questions) run("INSERT INTO signals(ts, kind, role, run_id, value_json, src) VALUES(?,?,?,?,?,?)", Date.now(), "review_question", "reflect", o.runId, JSON.stringify({ review: id, kind: o.kind, ...q }), "owner");
    for (const n of o.noticings)
      run("INSERT INTO noticings(ts, item_id, item_text, who, prompted, echo, quote, review_id, run_id) VALUES(?,?,?,?,?,?,?,?,?)",
        Date.now(), n.item_id ?? null, n.item_text, n.who, n.prompted ? 1 : 0, n.echo ? 1 : 0, n.quote ?? null, id, o.runId);
    return id;
  });
  for (const n of o.noticings) if (n.item_id) { const h = seeOff(n.item_id); if (h) hints.push(h); }
  for (const w of words) jr(`复盘 #${id}（${o.kind} ${o.period}）我说：${w}`, `review@${o.kind}`, o.runId);
  void commitMemory(`review: ${o.kind} ${o.period}`);
  log("life", "review", { id, kind: o.kind, period: o.period, chatted, noticings: o.noticings.length });
  return { id, rel, hints };
}

/** §寸3 送一程: the last N noticings of an endorsed item were all mine → seeing_off. The way back needs my word. */
export function seeOff(itemId: number): string | undefined {
  const item = one("SELECT * FROM self_items WHERE id=?", itemId);
  if (!item) return;
  const { see_off_after, restore_after } = measureConf();
  if (item.status === "endorsed") {
    const last = all("SELECT who FROM noticings WHERE item_id=? AND echo=0 ORDER BY id DESC LIMIT ?", itemId, see_off_after);
    if (last.length === see_off_after && last.every((r) => r.who === "owner")) {
      tx(() => { run("UPDATE self_items SET status='seeing_off', updated_at=? WHERE id=?", Date.now(), itemId); emit("self_item", itemId); });
      jr(`习气 #${itemId}「${String(item.text).slice(0, 40)}」→ 送一程（最近 ${see_off_after} 次都是我自己先看见的）`, "system");
      noteSelfChange("seeing_off");
      renderSelf();
      return `#${itemId}「${item.text}」最近 ${see_off_after} 次都是我自己先看见的，转为「送一程」：以后起局、前瞻里不再主动提，我问才说。可以轻轻说一声，不用夸。`;
    }
  }
  if (item.status === "seeing_off") {
    const last = all("SELECT who FROM noticings WHERE item_id=? ORDER BY id DESC LIMIT ?", itemId, restore_after);
    if (last.length === restore_after && last.every((r) => r.who === "agent"))
      return `#${itemId}「${item.text}」送一程之后，最近 ${restore_after} 次都是你从记录里看出来的。问一句：「这条我又开始提醒了，你觉得需要吗？」我说需要才用 self_mark 改回 endorsed；说不需要就不动。`;
  }
  return undefined;
}

/** a mirror, not a KPI (§寸3): how many mentions this period were seen first by me */
export function noticingsSummary(from: number, to: number): string {
  const rows = all("SELECT who, COUNT(*) n FROM noticings WHERE ts>=? AND ts<? GROUP BY who", from, to);
  const n = (w: string) => Number(rows.find((r) => r.who === w)?.n ?? 0);
  return n("owner") + n("agent") ? `这段时间提到习气 / 节律 ${n("owner") + n("agent")} 次，其中 ${n("owner")} 次是我自己先看见的` : "这段时间没有提到习气 / 节律";
}
