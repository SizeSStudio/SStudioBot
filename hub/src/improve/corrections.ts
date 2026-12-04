// His corrections of triage, said in a conversation (#161, DESIGN §读2.7): 「这个我回了」「这是闲聊，不是要跟进的事」.
// The main agent fixes the ledger with event_resolve / matter_update (matter_ops, undoable) and this file keeps what the
// correction teaches, in the three places the rest of improve already reads:
//   signals       owner_correction, src owner — counts toward the improve cadence and shows in its evidence
//   eval_cases    kind triage, expected ignore (it should not have been raised) or already_replied (raised right,
//                 closed wrong: shown as evidence, not scored in replay), src owner@chat
//   learned_items kind triage_rule, live at once: triageSystem reads it on the next batch; I can veto it like any
//                 learned item, and undoing the op that taught it vetoes it too
// Only his words make a case: the tools that call this are owner-only (typed column).
import type { Db, Row } from "../db/db.ts";
import { putBlob } from "../blobs.ts";
import { log } from "../log.ts";
import { triageContext, triageUserText } from "../triage/prompts.ts";
import { addLearned, veto } from "./learned.ts";

export const VERDICTS = ["ignore", "already_replied", "wrong_level", "wrong_matter"] as const;
export type Verdict = (typeof VERDICTS)[number];
const VERDICT_ZH: Record<Verdict, string> = { ignore: "不是要他跟进的事", already_replied: "他已经回过了", wrong_level: "级别判错了", wrong_matter: "挂错了事" };

export interface Correction {
  verdict: Verdict;
  eventIds: number[];
  matterId?: number | null;
  /** his words, as said */
  quote: string;
  /** a general lesson the agent drew from what he said (optional); else one is written from the event */
  rule?: string;
  opIds: number[];
  runId?: string | null;
}

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** what Triage saw for this event: its messages as the batch, the chat before them as context */
function triageInputFor(db: Db, e: Row): string | undefined {
  const ids: string[] = (() => { try { return JSON.parse(String(e.msg_ids_json ?? "[]")); } catch { return []; } })();
  const msgs = ids.length ? db.all<Row>(`SELECT * FROM messages WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY ts, id`, ...ids) : [];
  if (!msgs.length) return undefined;
  const chat = String(msgs[0]!.chat_id);
  const mine = new Set(ids);
  const ctx = triageContext(chat, Number(msgs[0]!.ts)).filter((r) => !mine.has(String(r.id)));
  return triageUserText(chat, ctx, msgs);
}

export function recordCorrection(db: Db, blobs: string, c: Correction, now = Date.now()): { signal: number; cases: number; learned: number | null } {
  const events = c.eventIds.length
    ? db.all<Row>(`SELECT * FROM events WHERE id IN (${c.eventIds.map(() => "?").join(",")}) ORDER BY ts, id`, ...c.eventIds)
    : [];
  const matter = c.matterId ? db.one<Row>("SELECT id, title FROM matters WHERE id=?", c.matterId) : undefined;
  const signal = Number(db.run("INSERT INTO signals(ts, kind, role, run_id, value_json, src) VALUES (?,?,?,?,?,?)",
    now, "owner_correction", "triage", c.runId ?? null,
    JSON.stringify({ verdict: c.verdict, events: events.map((e) => Number(e.id)), matter: matter ? Number(matter.id) : null, quote: clip(c.quote, 500), ops: c.opIds }),
    "owner").lastInsertRowid);

  // a level or matter fix is a correction too, but there is no single label replay could score
  let cases = 0;
  if (c.verdict === "ignore" || c.verdict === "already_replied") {
    for (const e of events) {
      const input = triageInputFor(db, e);
      if (!input) continue;   // imported events have no messages to replay
      const meta = { event: Number(e.id), matter: e.matter_id ?? null, was: e.level, msgs: JSON.parse(String(e.msg_ids_json ?? "[]")), ops: c.opIds, quote: clip(c.quote, 300), signal };
      cases += Number(db.run("INSERT OR IGNORE INTO eval_cases(kind, ref, input_ref, expected, meta_json, src, ts) VALUES (?,?,?,?,?,?,?)",
        "triage", `fix:e${e.id}`, putBlob(blobs, input), c.verdict, JSON.stringify(meta), "owner@chat", now).changes);
    }
  }

  // already_replied is a closing bug, not a triage lesson: a rule only when the agent drew one from his words
  let learned: number | null = null;
  const first = events[0];
  const auto = c.verdict === "already_replied" ? "" : `${first?.place ? `「${clip(first.place, 20)}」` : ""}${first?.actor ? `${clip(first.actor, 20)}：` : ""}${
    matter ? `立成事「${clip(matter.title, 30)}」` : `「${clip(first?.summary, 60)}」`}——${VERDICT_ZH[c.verdict]}（他说：${clip(c.quote, 80)}）`;
  const text = clip(c.rule, 300) || (first || matter ? auto : "");
  if (text) {
    learned = addLearned(db, {
      kind: "triage_rule", scope: first?.place_id ? `place:${first.place_id}` : null, text, visibility: "work", now,
      src: [...events.map((e) => `event:${e.id}`), ...(matter ? [`matter:${matter.id}`] : []), ...c.opIds.map((o) => `matter_op:${o}`), `signal:${signal}`],
      ref: first ? `event:${first.id}` : matter ? `matter:${matter.id}` : null,
    });
  }
  log("improve", "owner correction", { verdict: c.verdict, events: events.length, cases, learned, signal });
  return { signal, cases, learned };
}

/**
 * He undid the op a correction came with: the correction is withdrawn. Its rule is vetoed (so it leaves the prompt
 * and won't be written back) and its eval cases go; the signal stays as history.
 */
export function withdrawCorrection(db: Db, opId: number, o: { by: string; agentHome: string }): { vetoed: number; cases: number } {
  const tag = `%"matter_op:${opId}"%`;
  let vetoed = 0;
  for (const l of db.all<Row>("SELECT id FROM learned_items WHERE kind='triage_rule' AND status='live' AND src_json LIKE ?", tag)) {
    const r = veto(db, Number(l.id), { reason: `撤销了操作 #${opId}`, by: o.by, agentHome: o.agentHome });
    if (r.ok) { r.after(); vetoed++; }
  }
  const cases = Number(db.run("DELETE FROM eval_cases WHERE src='owner@chat' AND kind='triage' AND EXISTS (SELECT 1 FROM json_each(json_extract(meta_json, '$.ops')) WHERE value = ?)", opId).changes);
  return { vetoed, cases };
}
