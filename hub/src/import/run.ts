// `sbot import plan | run | verify` (09 「重建数据」「sbot import」「演练和对账」). Everything here runs inside
// runQuiet() (quiet.ts): it reads Feishu and the old db and writes only this hub's own tables.
//
//   plan    counts only (no bodies): conversations, mail, imports → cost and time. Stored in kv import.plan.
//   run     1 carry over (life_notes, pending follow-ups, task.seq, id floors)   kv import.carry.done
//           2 pull history into messages with the original ts                    chat_cursors(<chat>, 'import'),
//                                                                                kv import.mail.*, import.source.*
//           3 triage + matters in time order, historical (no release)            messages.triage_status = 'import'
//           4 re-apply the old `applied` imports from their originals            imports.sha
//           then pages and the graph. Each step resumes where it stopped; the run's `until` is fixed on its first start.
//           A run started after a finished one is a delta (11 「先导后补」): the full history goes in while the old core
//           still runs, and at the cutover a second plan + run from a fresh snapshot only adds what came since: chats
//           from their cursors, mail down to the first page it already has, sources from their own state, life_notes
//           and follow-ups the old core made since, and follow-ups it fired or cancelled since are cancelled here.
//   verify  the 对账 table, numbers only.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Db } from "../db/db.ts";
import type { Home } from "../home.ts";
import { channelsConf, gateConf, modelsConf, sourcesConf, type SourceSpec } from "../config/load.ts";
import { activationOf } from "../channels/feishu/observer.ts";
import { ownerFeishu } from "../ledgers/conf.ts";
import { OWNER_DM_LANE, ownerDmChat } from "../channels/feishu/state.ts";
import { Triage } from "../triage/triage.ts";
import { closeAnswered } from "../ledgers/events.ts";
import type { TierCall } from "../triage/complete.ts";
import { ingestItems } from "../sources/ingest.ts";
import type { SourceItem } from "../sources/types.ts";
import { sourceKind } from "../sources/index.ts";
import { mailItem } from "../sources/mail.ts";
import { applyImport, previewImport, setImportComplete } from "../ledgers/imports.ts";
import { syncPages, rebuildIndex } from "../memory/wiki.ts";
import { rebuildGraph } from "../ledgers/graph.ts";
import { log } from "../log.ts";
import { OldDb } from "./old-db.ts";
import { IMPORT_SRC, runQuiet } from "./quiet.ts";
import type { Conv, FMsg, MailReader, Reader } from "./feishu-read.ts";

const DAY = 86400_000;
const STEPS = ["carry", "pull", "triage", "reapply", "rebuild"] as const;
export type Step = (typeof STEPS)[number];

// ───────── wiring ─────────

export interface ImportDeps {
  db: Db; h: Home;
  /** the copy of the old sbot.db (opened read-only) */
  oldDb: string;
  /** the old $SBOT_HOME (or a copy): imports/<id>.txt and config/ are read from it, never written */
  oldHome?: string;
  user?: Reader; bot?: Reader; mail?: MailReader;
  /** proxy calls labelled for the import (requester system@import) */
  call?: TierCall;
  now?: () => number;
}

export interface Costs { max_usd: number; per_message_usd: number; per_event_usd: number; per_raw_import_usd: number }
/** models.yaml `import:` (money lives there); defaults from 04 §13 / W0-5 */
export function costsConf(): Costs {
  let c: Record<string, unknown> = {};
  try { c = ((modelsConf() as unknown as { import?: Record<string, unknown> }).import ?? {}); } catch { /* no models.yaml: defaults */ }
  const n = (v: unknown, d: number) => (typeof v === "number" && v >= 0 ? v : d);
  return { max_usd: n(c.max_usd, 30), per_message_usd: n(c.per_message_usd, bulkPerMessage() ?? 0.0018), per_event_usd: n(c.per_event_usd, 0), per_raw_import_usd: n(c.per_raw_import_usd, 0.3) };
}

/** tokens per message the plan counts, times tiers.bulk's price when that tier is set ※. Measured in the W6b 7-day
 *  rehearsal on Qwen 3.8 Flash Next with thinking_budget 2048 (421,825 in / 247,138 out over 6,528 counted messages;
 *  08 「W6 导入演练」). Output includes the thinking; another model or budget wants its own measure. */
export const TOKENS_PER_MESSAGE = { input: 65, output: 38 };
function bulkPerMessage(): number | undefined {
  let p: { in: number; out: number } | undefined;
  try { p = modelsConf().tiers?.bulk?.price; } catch { return undefined; }
  if (!p) return undefined;
  // 8 places: a cheap model's per-message cost is around 2e-5, and 6 would round a few percent off it
  return +((TOKENS_PER_MESSAGE.input * p.in + TOKENS_PER_MESSAGE.output * p.out) / 1e6).toFixed(8);
}

// ───────── conversations ─────────

type Surface = "feishu:dm" | "feishu:console" | "feishu:workbench" | "feishu:p2p" | "feishu:group";
export interface ConvPlan extends Conv { surface: Surface; old: number; skip?: string }

/** what to read and how: bot DM, admin chat and workbench as the bot; my groups and DMs as me; the old db's chats too */
export async function conversations(d: ImportDeps, old: OldDb): Promise<{ convs: ConvPlan[]; errors: string[] }> {
  const errors: string[] = [];
  const { admin_chat, workbench_chat } = channelsConf().feishu;
  const botDm = ownerDmChat() ?? old.ownerDm();
  const src = sourcesConf();
  const listed = async (r: Reader | undefined) => {
    if (!r) return [] as Conv[];
    try { return await r.chats(); } catch (e) { errors.push(`${r.via} 列会话失败：${String((e as Error).message).slice(0, 160)}`); return [] as Conv[]; }
  };
  const mine = await listed(d.user), bots = await listed(d.bot);
  const oldN = new Map<string, { surface: string; n: number }>();
  for (const c of old.conversations()) if (c.surface.startsWith("feishu:")) oldN.set(c.chat_id, { surface: c.surface, n: (oldN.get(c.chat_id)?.n ?? 0) + c.n });
  const out = new Map<string, ConvPlan>();
  const put = (c: Conv, surface: Surface) => {
    const via = surface === "feishu:dm" || surface === "feishu:console" || surface === "feishu:workbench"
      ? (d.bot ? "bot" : "user") : c.via === "bot" && d.bot ? "bot" : d.user ? "user" : "bot";
    out.set(c.chat_id, { ...c, via, surface, old: oldN.get(c.chat_id)?.n ?? 0 });
  };
  const surfaceOf = (id: string, p2p: boolean, oldSurface?: string): Surface =>
    id === botDm ? "feishu:dm" : id === admin_chat ? "feishu:console" : id === workbench_chat ? "feishu:workbench"
      : p2p || oldSurface === "feishu:p2p" ? "feishu:p2p" : oldSurface === "feishu:dm" ? "feishu:dm" : "feishu:group";
  for (const c of bots) put(c, surfaceOf(c.chat_id, c.p2p));
  for (const c of mine) put({ ...c, via: "user" }, surfaceOf(c.chat_id, c.p2p));   // I'm in it: read as me (the bot may not see older history)
  for (const id of [botDm, admin_chat, workbench_chat]) if (id && !out.has(id)) put({ chat_id: id, name: old.chatName(id) ?? "", p2p: id === botDm, via: "bot" }, surfaceOf(id, id === botDm));
  for (const [id, o] of oldN) if (!out.has(id)) put({ chat_id: id, name: old.chatName(id) ?? "", p2p: o.surface === "feishu:p2p", via: d.user ? "user" : "bot" }, surfaceOf(id, false, o.surface));
  for (const c of out.values()) {
    if (src.exclude.chats.includes(c.chat_id)) c.skip = "exclude";
    else if (c.surface === "feishu:p2p" && !src.feishu.dm) c.skip = "sources.yaml feishu.dm 关着";
    else if (c.surface === "feishu:group" && activationOf(c.chat_id, c.name).act === "disabled") c.skip = "群开关：关闭";
    else if (c.via === "bot" && !d.bot || c.via === "user" && !d.user) c.skip = `${c.via} 身份不可用`;
  }
  return { convs: [...out.values()].sort((a, b) => a.chat_id.localeCompare(b.chat_id)), errors };
}

/** the chats table: names and flags for activation (external / muted → digest) and for verify */
function rememberChats(db: Db, convs: ConvPlan[]) {
  db.tx(() => {
    for (const c of convs) db.run(`INSERT INTO chats(chat_id, channel, name, external, muted, chat_mode, seen_at) VALUES(?, 'feishu', ?,?,?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET name=CASE WHEN excluded.name<>'' THEN excluded.name ELSE chats.name END,
      external=excluded.external, muted=excluded.muted, chat_mode=CASE WHEN excluded.chat_mode<>'' THEN excluded.chat_mode ELSE chats.chat_mode END`,
      c.chat_id, c.name, c.external ? 1 : 0, c.muted ? 1 : 0, c.chat_mode ?? (c.p2p ? "p2p" : ""), Date.now());
  });
}

const mailSources = (): SourceSpec[] => sourcesConf().sources.filter((s) => s.kind === "feishu-mail" && s.enabled !== false);
const localSources = (): SourceSpec[] => sourcesConf().sources.filter((s) => s.kind !== "feishu-mail" && s.enabled !== false);
const FOLDERS = ["INBOX", "SENT"];

// ───────── plan ─────────

export interface Plan {
  at: number; days: number | null; from: number; until: number;
  convs: { chat_id: string; surface: string; via: string; n: number; old: number; skip?: string }[];
  mail: { source: string; folder: string; n: number }[];
  sources: { id: string; kind: string }[];
  imports: { old_id: number; raw: "json" | "text"; found: boolean }[];
  messages: number; events_expected: number;
  cost: { triage: number; events: number; imports: number; total: number; per_message: number; max_usd: number };
  duration_min: number;
  errors: string[];
}

const fromOf = (days: number | null | undefined, until: number) => (days ? until - days * DAY : 0);

/** the original of an old applied import: <old home>/imports/<id>.txt (the old core put it there, recorded in raw_path) */
function originalOf(oldHome: string | undefined, row: Record<string, any>): string | undefined {
  if (!oldHome) return undefined;
  const cands = [row.raw_path ? join(oldHome, "imports", basename(String(row.raw_path))) : "", join(oldHome, "imports", `${row.id}.txt`)].filter(Boolean);
  return cands.find((p) => existsSync(p));
}

export async function plan(d: ImportDeps, o: { days?: number | null } = {}): Promise<Plan> {
  return runQuiet(async () => {
    const until = (d.now ?? Date.now)(), days = o.days ?? null, from = fromOf(days, until);
    const old = new OldDb(d.oldDb);
    try {
      const { convs, errors } = await conversations(d, old);
      rememberChats(d.db, convs);
      const rows: Plan["convs"] = [];
      for (const c of convs) {
        if (c.skip) { rows.push({ chat_id: c.chat_id, surface: c.surface, via: c.via, n: 0, old: c.old, skip: c.skip }); continue; }
        const r = c.via === "bot" ? d.bot! : d.user!;
        // from where run would read it: a chat already pulled (a delta, or a run that stopped) counts only what's left
        const cur = Number(d.db.one<{ t: number }>("SELECT last_msg_ts t FROM chat_cursors WHERE chat_id=? AND surface='import'", c.chat_id)?.t ?? 0);
        try { rows.push({ chat_id: c.chat_id, surface: c.surface, via: c.via, n: await r.count(c.chat_id, Math.max(from, cur), until), old: c.old }); }
        catch (e) { errors.push(`数 ${c.chat_id.slice(0, 10)} 失败：${String((e as Error).message).slice(0, 120)}`); rows.push({ chat_id: c.chat_id, surface: c.surface, via: c.via, n: 0, old: c.old, skip: "数不出来" }); }
      }
      const mail: Plan["mail"] = [];
      for (const s of mailSources()) {
        if (!d.mail) { errors.push(`${s.id}：飞书邮箱读不了（user 身份不可用）`); continue; }
        for (const folder of FOLDERS) {
          try { mail.push({ source: s.id, folder, n: await countMail(d.mail, folder, from) }); }
          catch (e) { errors.push(`${s.id}/${folder} 数不出来：${String((e as Error).message).slice(0, 120)}`); }
        }
      }
      const imports = old.appliedImports().map((r) => {
        const f = originalOf(d.oldHome, r);
        let raw: "json" | "text" = "text";
        if (f) { try { const fmt = JSON.parse(readFileSync(f, "utf8"))?.format; raw = fmt === "ut-import/1" || fmt === "sbot-import/1" ? "json" : "text"; } catch { /* text */ } }
        return { old_id: Number(r.id), raw, found: !!f };
      });
      if (imports.some((i) => !i.found)) errors.push(d.oldHome ? "有旧 import 的原件找不到（<旧 home>/imports/<id>.txt）" : "没给 --old-home：旧 import 的原件读不到");
      const triaged = rows.filter((r) => r.surface === "feishu:group" || r.surface === "feishu:p2p").reduce((a, r) => a + r.n, 0) + mail.reduce((a, m) => a + m.n, 0);
      const messages = rows.reduce((a, r) => a + r.n, 0) + mail.reduce((a, m) => a + m.n, 0);
      const oc = old.counts();
      // the old system's events per message, as the guess for how many events re-sorting makes
      const events_expected = Math.round(triaged * (oc.messages ? oc.events / oc.messages : 0.1));
      const k = costsConf();
      const cost = {
        triage: +(triaged * k.per_message_usd).toFixed(2), events: +(events_expected * k.per_event_usd).toFixed(2),
        imports: +(imports.filter((i) => i.raw === "text").length * k.per_raw_import_usd).toFixed(2), total: 0, per_message: k.per_message_usd, max_usd: k.max_usd,
      };
      cost.total = +(cost.triage + cost.events + cost.imports).toFixed(2);
      // reads: a page of 50 per call, paced; sorting: one light call per ~25 messages, ~6 s each ※
      const pages = rows.reduce((a, r) => a + Math.ceil(r.n / 50), 0) + mail.reduce((a, m) => a + Math.ceil(m.n / 20) * 2, 0);
      const duration_min = Math.ceil((pages * 0.8 + (triaged / 25) * 6) / 60);
      const p: Plan = { at: until, days, from, until, convs: rows, mail, sources: localSources().map((s) => ({ id: s.id, kind: s.kind })), imports, messages, events_expected, cost, duration_min, errors };
      d.db.kvSet("import.plan", JSON.stringify(p));
      log("import", "plan", { convs: rows.length, messages, cost: cost.total });
      return p;
    } finally { old.close(); }
  });
}

/** mail ids in a folder (newest first); with a floor, metadata is read to find where the window ends (no bodies) */
async function countMail(m: MailReader, folder: string, from: number): Promise<number> {
  let n = 0, token: string | undefined;
  for (let i = 0; i < 5000; i++) {
    const page = await m.ids(folder, token);
    if (!from) n += page.ids.length;
    else {
      const meta = await m.get(page.ids, "metadata");
      const inside = meta.filter((x) => Number(x.internal_date) >= from).length;
      n += inside;
      if (inside < meta.length) break;
    }
    if (!page.next) break;
    token = page.next;
  }
  return n;
}

// ───────── run ─────────

export interface RunState {
  state: "running" | "done" | "failed"; step: Step | null; started_at: number; until: number; from: number; days: number | null;
  ended_at?: number; error?: string;
  /** started after a finished run: only what came since (header) */
  delta?: boolean;
  progress: { carried?: Record<string, number>; read?: number; chats_done?: number; chats?: number; mail?: number; sources?: number;
    sorted?: number; rules_only?: number; reapplied?: number; read_errors?: string[] };
}

export const runState = (db: Db): RunState | null => JSON.parse(db.kvGet("import.run") ?? "null");
const saveState = (db: Db, s: RunState) => db.kvSet("import.run", JSON.stringify(s));

let running: Promise<RunState> | undefined;
export const runInProgress = () => !!running;

export class ImportRefused extends Error { status: number; constructor(m: string, status = 409) { super(m); this.status = status; } }

/**
 * Starts (or resumes) the run in the background and returns its state. Refuses without a plan for the same window,
 * and when the plan's estimate is over import.max_usd unless acceptCost covers it.
 */
export function startRun(d: ImportDeps, o: { days?: number | null; acceptCost?: number }): RunState {
  if (running) throw new ImportRefused("导入已经在跑了：sbot import status 看进度");
  const p: Plan | null = JSON.parse(d.db.kvGet("import.plan") ?? "null");
  const days = o.days ?? null;
  const prev = runState(d.db);
  if (!p || (p.days ?? null) !== days) throw new ImportRefused(`先跑 sbot import plan${days ? ` --days ${days}` : ""}（同样的窗口），看过成本再 run`);
  const max = costsConf().max_usd;
  if (p.cost.total > max && !(typeof o.acceptCost === "number" && o.acceptCost >= p.cost.total)) {
    throw new ImportRefused(`估算 ${p.cost.total} 美元，超过 import.max_usd（${max}）。确认就加 --accept-cost ${Math.ceil(p.cost.total)}`, 402);
  }
  const resume = prev && prev.state !== "done" && (prev.days ?? null) === days;
  const delta = resume ? !!prev!.delta : prev?.state === "done";
  const s: RunState = resume ? { ...prev!, state: "running", error: undefined, ended_at: undefined }
    : { state: "running", step: null, started_at: (d.now ?? Date.now)(), until: p.until, from: p.from, days, progress: {}, ...(delta ? { delta } : {}) };
  // a delta walks mail and the local sources again (their "done" was for the last run's `until`); what's there is skipped
  if (delta && !resume) d.db.tx(() => {
    for (const k of d.db.all<{ k: string }>("SELECT k FROM kv WHERE k LIKE 'import.mail.%'")) d.db.kvSet(k.k, "{}");
    d.db.run("DELETE FROM kv WHERE k LIKE 'import.source.%.done'");
  });
  saveState(d.db, s);
  running = runQuiet(() => steps(d, s)).finally(() => { running = undefined; });
  running.catch(() => { /* recorded in the state */ });
  return s;
}

/** for tests and the CLI's --wait: the run in progress, if any */
export const currentRun = () => running;

async function steps(d: ImportDeps, s: RunState): Promise<RunState> {
  const old = new OldDb(d.oldDb);
  try {
    for (const step of STEPS) {
      s.step = step; saveState(d.db, s);
      if (step === "carry") s.progress.carried = carry(d.db, old, (d.now ?? Date.now)());
      if (step === "pull") await pull(d, old, s);
      if (step === "triage") await sortHistory(d, s);
      if (step === "reapply") await reapply(d, old, s);
      if (step === "rebuild") { syncPages(); rebuildIndex(); rebuildGraph(); }
      saveState(d.db, s);
    }
    // groups are read up to `until`: the observer (idle until groups.yaml is reviewed, 11 C7) goes on from there, not
    // from "now" when it first polls, so the minutes between the delta and going live aren't lost (it looks back ≤ 6 h) ※
    if (s.until > Number(d.db.kvGet("observer.cursor") ?? 0)) d.db.kvSet("observer.cursor", String(s.until));
    s.state = "done"; s.step = null; s.ended_at = (d.now ?? Date.now)();
    log("import", "run done", { read: s.progress.read ?? 0, sorted: s.progress.sorted ?? 0 });
  } catch (e) {
    s.state = "failed"; s.error = String((e as Error)?.message ?? e).slice(0, 400); s.ended_at = (d.now ?? Date.now)();
    log("import", "run failed", { step: s.step, err: s.error });
  } finally {
    old.close();
    saveState(d.db, s);
  }
  return s;
}

// step 1 ─ the few things carried over as they are (04 §14)

const turnOf = (j: unknown): Record<string, unknown> => { try { const v = JSON.parse(String(j ?? "{}")); return v && typeof v === "object" ? v : {}; } catch { return {}; } };

export function carry(db: Db, old: OldDb, now: number): Record<string, number> {
  const done = db.kvGet("import.carry.done"), fmapRaw = db.kvGet("import.carry.followups");
  // a home carried before deltas existed has no map: as before, carried once
  if (done && fmapRaw === undefined) return JSON.parse(done);
  // what came over before, by old id: a later run (the delta at the cutover) adds only what the old core made since
  const notesMax = Number(db.kvGet("import.carry.notes_max") ?? 0);
  const fmap: Record<string, number> = JSON.parse(fmapRaw ?? "{}");
  return db.tx(() => {
    let notes = 0, followups = 0, cancelled = 0, maxNote = notesMax;
    for (const n of old.lifeNotes()) {
      const oid = Number(n.id);
      if (oid <= notesMax) continue;
      maxNote = Math.max(maxNote, oid);
      const people = String(n.people ?? "").split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
      // matter ids don't carry: matters are re-made by sorting, so the old number would point at something else ※
      db.run("INSERT INTO life_notes(ts, text, domain, matter_id, people_json, src) VALUES(?,?,?,NULL,?,?)",
        n.ts ?? null, String(n.text ?? ""), n.domain ?? null, people.length ? JSON.stringify(people) : null, n.src ?? null);
      notes++;
    }
    const pending = old.followups();
    // fired or cancelled by the old core since it was carried: it mustn't fire a second time here
    const still = new Set(pending.map((t) => String(t.id)));
    for (const [oid, nid] of Object.entries(fmap)) {
      if (still.has(oid)) continue;
      cancelled += Number(db.run("UPDATE timers SET status='cancelled' WHERE id=? AND status='pending'", nid).changes ?? 0);
      delete fmap[oid];
    }
    for (const t of pending) {
      if (fmap[String(t.id)] !== undefined) continue;
      const o = turnOf(t.turn_json);
      // the old turn: {chat_id, thread_id, surface, lane, in_thread}; the new one is TurnContext
      const surface = String(o.surface ?? "feishu:dm");
      const turn = { channel: "feishu", surface, lane: t.lane ?? (surface === "feishu:dm" ? OWNER_DM_LANE : undefined),
        chat: (o.chat_id ?? o.chat) as string | undefined, thread: (o.thread_id ?? o.thread) as string | undefined };
      const by = t.created_by === "owner" || t.created_by === "agent" ? t.created_by : "agent";
      const runId = by === "agent" && t.created_by && t.created_by !== "agent" ? String(t.created_by) : null;   // the old code kept the run id here
      const r = db.run("INSERT INTO timers(kind, lane, turn_json, due_at, note, status, created_by, run_id, matter_id, ts) VALUES('followup',?,?,?,?,'pending',?,?,NULL,?)",
        turn.lane ?? null, JSON.stringify(turn), Number(t.due_at), t.note ?? null, by, runId, t.ts ?? now);
      fmap[String(t.id)] = Number(r.lastInsertRowid);
      followups++;
    }
    // task ids and approval / outbox ids go on upward from the old db (04 §14)
    const seq = Math.max(Number(old.kv("task.seq") ?? 0), Number(db.kvGet("task.seq") ?? 0));
    if (seq) db.kvSet("task.seq", String(seq));
    for (const t of ["approvals", "outbox"] as const) {
      const floor = old.maxId(t);
      if (!floor) continue;
      if (db.one("SELECT 1 FROM sqlite_sequence WHERE name=?", t)) db.run("UPDATE sqlite_sequence SET seq=MAX(seq, ?) WHERE name=?", floor, t);
      else db.run("INSERT INTO sqlite_sequence(name, seq) VALUES(?, ?)", t, floor);
    }
    // the totals so far (a delta adds to them); `cancelled` only when a delta cancelled any
    const before: Record<string, number> = done ? JSON.parse(done) : {};
    const out: Record<string, number> = { life_notes: (before.life_notes ?? 0) + notes, followups: (before.followups ?? 0) + followups, task_seq: seq };
    if (cancelled || before.cancelled) out.cancelled = (before.cancelled ?? 0) + cancelled;
    db.kvSet("import.carry.done", JSON.stringify(out));
    db.kvSet("import.carry.notes_max", String(maxNote));
    db.kvSet("import.carry.followups", JSON.stringify(fmap));
    return out;
  });
}

// step 2 ─ history into messages, original ts

const TRIAGED_SURFACES = new Set(["feishu:group", "feishu:p2p"]);

function writeMessages(db: Db, c: ConvPlan, items: FMsg[], owner: string | undefined, excludedPersons: string[]): number {
  let n = 0;
  const act = c.surface === "feishu:group" ? activationOf(c.chat_id, c.name).act : "always";
  for (const m of items) {
    if (m.deleted || (m.sender_id && excludedPersons.includes(m.sender_id))) continue;
    const isOwner = !!owner && m.sender_id === owner, isBot = !!m.sender_type && m.sender_type !== "user";
    // the live loops never see `import`: only step 3 sorts these, in time order, and releases nothing
    const status = isOwner ? "done" : isBot ? "skipped" : !TRIAGED_SURFACES.has(c.surface) ? "done" : act === "digest" ? "digest" : "import";
    const lane = c.surface === "feishu:dm" ? OWNER_DM_LANE : null;
    const domain = c.surface === "feishu:dm" ? "personal" : c.surface === "feishu:p2p" ? null : "work";
    if (c.surface === "feishu:p2p" && !isOwner && !isBot && m.sender_name) {
      db.run("UPDATE chats SET name=? WHERE chat_id=? AND (name IS NULL OR name='')", m.sender_name, c.chat_id);
    }
    const r = db.run(`INSERT OR IGNORE INTO messages(id, surface, chat_id, thread_id, sender_id, sender_kind, ts, text, raw_json, domain, lane, triage_status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, m.message_id, c.surface, c.chat_id, m.thread_id ?? null, m.sender_id ?? null,
      isOwner ? "owner" : isBot ? "bot" : "other", m.ts, m.text.slice(0, 20_000),
      JSON.stringify({ chat_name: c.name || undefined, sender_name: m.sender_name, msg_type: m.msg_type, link: m.link, reply_to: m.reply_to, pos: m.pos,
        mentions: m.mentions.map((x) => x.id), names: m.mentions.map((x) => x.name), via: "import" }),
      domain, lane, status);
    n += Number(r.changes);
  }
  return n;
}

async function pull(d: ImportDeps, old: OldDb, s: RunState) {
  const { convs, errors } = await conversations(d, old);
  rememberChats(d.db, convs);
  const todo = convs.filter((c) => !c.skip);
  const owner = ownerFeishu(), ex = sourcesConf().exclude.persons;
  s.progress.read ??= 0; s.progress.chats = todo.length; s.progress.chats_done = 0; s.progress.read_errors = [...errors];
  for (const c of todo) {
    const r = c.via === "bot" ? d.bot! : d.user!;
    // resume from this chat's own cursor (inclusive: Feishu times are per second at best; INSERT OR IGNORE drops repeats)
    const cur = Number(d.db.one<{ t: number }>("SELECT last_msg_ts t FROM chat_cursors WHERE chat_id=? AND surface='import'", c.chat_id)?.t ?? 0);
    let from = Math.max(cur, s.from), token: string | undefined;
    try {
      for (let i = 0; i < 100_000; i++) {
        const page = await r.page(c.chat_id, from, s.until, token);
        d.db.tx(() => {
          s.progress.read! += writeMessages(d.db, c, page.items, owner, ex);
          const last = page.items.reduce<FMsg | undefined>((a, m) => (!a || m.ts >= a.ts ? m : a), undefined);
          // my DM with the bot also moves its live cursor: going live, catch-up (plugin.ts) starts from the last DM read
          // here, not "an hour ago", so DMs between the import and the switch to live are answered and none is lost ※
          for (const surface of c.surface === "feishu:dm" ? ["import", "feishu:dm"] : ["import"]) {
            if (last) d.db.run(`INSERT INTO chat_cursors(chat_id, surface, last_msg_ts, last_msg_id, updated_at) VALUES(?, ?, ?, ?, ?)
              ON CONFLICT(chat_id, surface) DO UPDATE SET last_msg_ts=MAX(last_msg_ts, excluded.last_msg_ts), last_msg_id=excluded.last_msg_id, updated_at=excluded.updated_at`,
              c.chat_id, surface, last.ts, last.message_id, Date.now());
          }
        });
        saveState(d.db, s);
        if (!page.next) break;
        token = page.next;
      }
      s.progress.chats_done! += 1;
    } catch (e) {
      if ((e as Error)?.name === "QuietViolation") throw e;
      // one chat that can't be read doesn't stop the rest; verify lists it, a re-run tries it again
      s.progress.read_errors!.push(`${c.chat_id.slice(0, 10)}：${String((e as Error)?.message ?? e).slice(0, 120)}`);
      log("import", "chat read failed", { via: c.via, err: String((e as Error)?.message ?? e).slice(0, 160) });
    }
    saveState(d.db, s);
  }
  await pullMail(d, s);
  await pullSources(d, s);
}

async function pullMail(d: ImportDeps, s: RunState) {
  s.progress.mail ??= 0;
  const sources = mailSources();
  if (!sources.length) return;
  if (!d.mail) { s.progress.read_errors!.push("飞书邮箱：user 身份不可用，没读"); return; }
  const mine = await d.mail.mine();
  const sensitive = gateConf().sensitive_words.filter(Boolean);
  for (const src of sources) {
    for (const folder of FOLDERS) {
      const key = `import.mail.${src.id}.${folder}`;
      const st: { token?: string; done?: boolean } = JSON.parse(d.db.kvGet(key) ?? "{}");
      while (!st.done) {
        const page = await d.mail.ids(folder, st.token);
        const fresh = page.ids.filter((id) => !d.db.one("SELECT 1 FROM messages WHERE id=?", `src:${src.id}:${id.slice(0, 200)}`));
        let reachedOld = false;
        const items: SourceItem[] = [];
        for (const m of await d.mail.get(fresh, "plain_text_full")) {
          if (!(Number(m.internal_date) >= s.from)) { reachedOld = true; continue; }
          if (Number(m.internal_date) > s.until) continue;   // after the run started: the live source takes it
          if (sensitive.some((w) => String(m.subject ?? "").includes(w))) continue;   // as the live source: never read on
          items.push(mailItem(m, folder, mine, src.id));
        }
        // newest first: in a delta, a page with nothing new means the rest came over last time
        const caughtUp = !!s.delta && page.ids.length > 0 && fresh.length === 0;
        d.db.tx(() => {
          s.progress.mail! += ingestItems(src, items, { status: "import" });
          st.token = page.next; st.done = reachedOld || caughtUp || !page.next;
          d.db.kvSet(key, JSON.stringify(st));
        });
        saveState(d.db, s);
      }
    }
  }
}

/** local sources (git, fetch, command): one poll from the window's start, under the import's own state keys */
async function pullSources(d: ImportDeps, s: RunState) {
  s.progress.sources ??= 0;
  for (const src of localSources()) {
    const key = `import.source.${src.id}`;
    if (d.db.kvGet(`${key}.done`)) continue;
    const kind = sourceKind(src.kind);
    try {
      if (!kind) throw new Error(`不认识的 kind：${src.kind}`);
      const dir = join(d.h.root, "sources", src.id);
      const r = await kind.poll(src, { dir, get: (k) => d.db.kvGet(`${key}.${k}`), set: (k, v) => d.db.kvSet(`${key}.${k}`, v) }, s.from, undefined);
      d.db.tx(() => { s.progress.sources! += ingestItems(src, r.items, { status: "import" }); d.db.kvSet(`${key}.done`, "1"); });
    } catch (e) {
      s.progress.read_errors!.push(`源 ${src.id}：${String((e as Error)?.message ?? e).slice(0, 120)}`);
    }
    saveState(d.db, s);
  }
}

// step 3 ─ sorting in time order, historical

const WINDOW = 300, PER_CALL = 50;

async function sortHistory(d: ImportDeps, s: RunState) {
  if (!d.call) throw new Error("没接模型（proxy）");
  const call = d.call;
  // history goes to tiers.bulk (a cheaper model can take the volume; unset it is light); live triage stays on light
  const t = new Triage({ historical: true, complete: (o) => call({ ...o, tier: o.tier === "light" ? "bulk" : o.tier, requester: IMPORT_SRC }) });
  const rulesOnly = new Triage({ historical: true });
  s.progress.sorted ??= 0; s.progress.rules_only ??= 0;
  for (;;) {
    const rows = d.db.all<Record<string, any>>("SELECT * FROM messages WHERE triage_status='import' ORDER BY ts, id LIMIT ?", WINDOW);
    if (!rows.length) break;
    // per chat, in the order of each batch's first message; at most PER_CALL a call so the answer isn't cut off
    const batches: { chat: string; rows: Record<string, any>[] }[] = [];
    const byChat = new Map<string, Record<string, any>[]>();
    for (const r of rows) byChat.set(r.chat_id, [...(byChat.get(r.chat_id) ?? []), r]);
    for (const [chat, list] of byChat) for (let i = 0; i < list.length; i += PER_CALL) batches.push({ chat, rows: list.slice(i, i + PER_CALL) });
    batches.sort((a, b) => Number(a.rows[0]!.ts) - Number(b.rows[0]!.ts));
    for (const b of batches) {
      try { await t.classify(b.chat, b.rows); }
      catch (e1) {
        if ((e1 as Error)?.name === "QuietViolation") throw e1;
        try { await t.classify(b.chat, b.rows); }
        catch (e2) {
          if ((e2 as Error)?.name === "QuietViolation") throw e2;
          // twice no usable answer: rules for this batch, counted, so one odd chat doesn't hold up the whole import ※
          log("import", "sorting fell back to rules", { n: b.rows.length, err: String((e2 as Error)?.message ?? e2).slice(0, 160) });
          await rulesOnly.classify(b.chat, b.rows);
          s.progress.rules_only! += b.rows.length;
        }
      }
      // classify marks what it decided `done`; anything it passed over (it shouldn't) mustn't loop forever
      d.db.run(`UPDATE messages SET triage_status='done' WHERE triage_status='import' AND id IN (${b.rows.map(() => "?").join(",")})`, ...b.rows.map((r) => String(r.id)));
      s.progress.sorted! += b.rows.length;
      saveState(d.db, s);
    }
  }
  // a word of mine pulled after its ask was sorted (a resumed run, a chat read late) closes it too; classify only
  // weighs my words against the events it just made. Each word is spent once (markReplied), so this is idempotent.
  for (const { p } of d.db.all<{ p: string }>("SELECT DISTINCT place_id p FROM events WHERE state='open' AND place_id IS NOT NULL")) {
    closeAnswered(p, d.db.all<{ id: number }>("SELECT id FROM events WHERE state='open' AND place_id=?", p).map((r) => Number(r.id)));
  }
  d.db.run("UPDATE messages SET attn='answered' WHERE attn='import' AND event_id IN (SELECT id FROM events WHERE state<>'open')");
}

// step 4 ─ old imports again, from their originals

async function reapply(d: ImportDeps, old: OldDb, s: RunState) {
  if (d.call) { const call = d.call; setImportComplete((o) => call({ ...o, requester: IMPORT_SRC })); }
  const done: { old_id: number; new_id: number }[] = JSON.parse(d.db.kvGet("import.reapplied") ?? "[]");
  for (const r of old.appliedImports()) {
    if (done.some((x) => x.old_id === Number(r.id))) continue;
    const f = originalOf(d.oldHome, r);
    if (!f) { s.progress.read_errors = [...(s.progress.read_errors ?? []), `旧 import #${r.id} 的原件找不到`]; continue; }
    const text = readFileSync(f, "utf8");
    const pv = await previewImport(text, String(r.origin ?? "") || undefined);
    const id = pv.already ?? (await applyImport(pv.sha)).id;   // the same material (sha) applies once
    done.push({ old_id: Number(r.id), new_id: Number(id) });
    d.db.kvSet("import.reapplied", JSON.stringify(done));
  }
  s.progress.reapplied = done.length;
}

// ───────── verify ─────────

export interface Verify {
  /** the run's window: with `--days N` the old side is counted from `from` too (messages, open asks) */
  window: { days: number | null; from: number };
  conversations: { chat_id: string; surface: string; old: number; now: number }[];
  totals: { old: number; now: number; fewer: number };
  /** the old originals (imports/*.txt, and raw/ if the old home has one) against raw/ here: every old one must be here */
  raw: { old_files: number; old_sha: string; files: number; sha: string; missing: number };
  carried: { life_notes: [number, number]; followups: [number, number] };
  imports: { old_applied: number; reapplied: number };
  derived: { events: number; matters: number; open_asks: number; old_events: number; old_matters: number };
  old_open_asks: { total: number; found_open: number; found_closed: number; missing: number[] };
  exits: { outbox: number; push_queue: number; outbox_since_run: number; push_since_run: number };
  cost: { actual: number; estimate: number | null; diff_pct: number | null };
  run: { state: string | null; rules_only: number; read_errors: number };
}

/** regular files under dir, recursively (pending/ previews and dot files left out) */
function filesUnder(dir: string, keep: (name: string) => boolean = () => true): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && !e.name.startsWith(".") && !e.name.includes(".tmp-") && keep(e.name) && !join(e.parentPath, e.name).includes(`${dir}/pending`))
    .map((e) => join(e.parentPath, e.name));
}

const shaList = (shas: string[]) => createHash("sha256").update([...shas].sort().join("\n")).digest("hex").slice(0, 16);

export function verify(d: ImportDeps): Verify {
  const db = d.db, old = new OldDb(d.oldDb);
  try {
    const s = runState(db);
    const from = s?.days ? s.from : 0;
    const now = new Map(db.all<{ chat_id: string; n: number }>("SELECT chat_id, COUNT(*) n FROM messages WHERE surface LIKE 'feishu:%' OR surface LIKE 'source:%' GROUP BY chat_id").map((r) => [r.chat_id, Number(r.n)]));
    const conversations = old.conversations(from).filter((c) => c.surface.startsWith("feishu:") || c.surface.startsWith("source:"))
      .map((c) => ({ chat_id: c.chat_id, surface: c.surface, old: c.n, now: now.get(c.chat_id) ?? 0 }));
    // the old originals (imports/<id>.txt; raw/ too if the old home has one, 04 §14) vs what raw/ holds now
    const oldShas = d.oldHome ? [...filesUnder(join(d.oldHome, "imports"), (f) => f.endsWith(".txt")), ...filesUnder(join(d.oldHome, "raw"))]
      .map((f) => createHash("sha256").update(readFileSync(f)).digest("hex")) : [];
    const files = filesUnder(join(d.h.raw, "sha256")).map((f) => basename(f)).filter((f) => /^[0-9a-f]{64}$/.test(f));
    const have = new Set(files);
    const reapplied: { old_id: number; new_id: number }[] = JSON.parse(db.kvGet("import.reapplied") ?? "[]");
    // each old open ask: is there an open event here with one of its messages (or, for an imported one, its ref)?
    const asks = old.openAsks(from);
    let found_open = 0, found_closed = 0;
    const missing: number[] = [];
    const refMap = new Map(reapplied.map((x) => [String(x.old_id), String(x.new_id)]));
    for (const a of asks) {
      let hit: { state: string } | undefined;
      for (const m of a.msg_ids) {
        hit = db.one<{ state: string }>("SELECT e.state FROM messages m JOIN events e ON e.id = m.event_id WHERE m.id = ?", m)
          ?? db.one<{ state: string }>("SELECT e.state FROM events e, json_each(e.msg_ids_json) j WHERE j.value = ? ORDER BY e.state = 'open' DESC LIMIT 1", m);
        if (hit?.state === "open") break;
      }
      // an ask an import made: ref <old import id>:<n> → <new import id>:<n>
      if (!hit && a.source === "import") {
        const [oid, k] = a.ref.split(":");
        const nid = refMap.get(oid ?? "");
        if (nid) hit = db.one<{ state: string }>("SELECT state FROM events WHERE source='import' AND ref=?", `${nid}:${k}`);
      }
      if (hit?.state === "open") found_open++;
      else if (hit) found_closed++;
      else missing.push(a.id);
    }
    const runAt = s?.started_at ?? 0;
    const n = (sql: string, ...a: (string | number)[]) => Number(db.one<{ n: number }>(sql, ...a)?.n ?? 0);
    const actual = +(Number(db.one<{ c: number }>("SELECT COALESCE(SUM(cost), 0) c FROM usage WHERE requester_id = ?", IMPORT_SRC)?.c ?? 0)).toFixed(4);
    const p: Plan | null = JSON.parse(db.kvGet("import.plan") ?? "null");
    const oc = old.counts();
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    return {
      window: { days: s?.days ?? null, from },
      conversations,
      totals: { old: sum(conversations.map((c) => c.old)), now: sum(conversations.map((c) => c.now)), fewer: conversations.filter((c) => c.now < c.old).length },
      raw: { old_files: oldShas.length, old_sha: shaList(oldShas), files: files.length, sha: shaList(files), missing: oldShas.filter((x) => !have.has(x)).length },
      carried: {
        life_notes: [oc.life_notes, n("SELECT COUNT(*) n FROM life_notes")],
        followups: [oc.followups, n("SELECT COUNT(*) n FROM timers WHERE kind='followup' AND status='pending'")],
      },
      imports: { old_applied: oc.imports_applied, reapplied: reapplied.length },
      derived: {
        events: n("SELECT COUNT(*) n FROM events"), matters: n("SELECT COUNT(*) n FROM matters"),
        open_asks: n("SELECT COUNT(*) n FROM events WHERE state='open' AND level IN ('reply','decide')"), old_events: oc.events, old_matters: oc.matters,
      },
      old_open_asks: { total: asks.length, found_open, found_closed, missing },
      exits: {
        outbox: n("SELECT COUNT(*) n FROM outbox"), push_queue: n("SELECT COUNT(*) n FROM push_queue"),
        outbox_since_run: n("SELECT COUNT(*) n FROM outbox WHERE ts >= ?", runAt), push_since_run: n("SELECT COUNT(*) n FROM push_queue WHERE enq_at >= ?", runAt),
      },
      cost: { actual, estimate: p?.cost.total ?? null, diff_pct: p?.cost.total ? Math.round(((actual - p.cost.total) / p.cost.total) * 100) : null },
      run: { state: s?.state ?? null, rules_only: s?.progress.rules_only ?? 0, read_errors: s?.progress.read_errors?.length ?? 0 },
    };
  } finally { old.close(); }
}
