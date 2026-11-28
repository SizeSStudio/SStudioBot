// Suggestions and dismissals (DESIGN §寸1, §触1): what it thought I might want to do, and my 不要了 that keeps a thing
// from coming back. New in W5 (core only said suggestions in Feishu and kept no row), so nothing is ported.
//   suggest — the agent's suggestion tool: at most gate.push.suggestions.agent_daily a day, checked against dismissals
//             by fingerprint first; one push (cat suggestion) each, which the push queue's own cap still governs
//   act     — 去做: the opener goes into a thread as my message, so the main agent picks it up in that conversation
//   dismiss — suggestion / outlook item / tidy question / self candidate → one dismissals row per (kind, fp)
//   expire  — new ones nobody touched for expire_days become expired (kept, not deleted)
import { all, db, emit, one, run, tx } from "../db/ambient.ts";
import { gateConf } from "../config/load.ts";
import { ingest } from "../inbox.ts";
import { log } from "../log.ts";
import { enqueue } from "../push/queue.ts";
import { redact } from "../tools/redact.ts";
import { candidateFp, startOfDay } from "./life.ts";

type Row = Record<string, any>;
const DAY = 86400_000;
const MAIN_LANE = "console:main";

export class SuggestError extends Error {
  readonly status: 400 | 404 | 409 | 429;
  constructor(msg: string, status: 400 | 404 | 409 | 429) { super(msg); this.status = status; }
}

/** same thing, said a little differently, gives the same fingerprint */
export const textFp = (s: string) => s.replace(/[\s\p{P}\p{S}]+/gu, "").toLowerCase().slice(0, 200);
const dismissed = (kind: string, fp: string) => one("SELECT * FROM dismissals WHERE kind=? AND fp=? AND status IN ('active','final')", kind, fp);

// ───────── suggestions ─────────

export function suggest(o: { text: string; whyNow?: string | null; opener?: string | null; domain?: "work" | "personal"; matterId?: number | null; refs?: string[]; runId?: string | null }): Row {
  const text = o.text.trim();
  if (!text) throw new SuggestError("建议不能是空的", 400);
  const fp = textFp(text);
  const no = dismissed("suggestion", fp);
  if (no) throw new SuggestError(`这条我说过不要了（不要了 #${no.id}）；有新的理由再换个说法提`, 409);
  if (one("SELECT 1 FROM suggestions WHERE fp=? AND status='new'", fp)) throw new SuggestError("同样的建议还在等我看", 409);
  const cap = gateConf().push.suggestions.agent_daily;
  const n = Number(one("SELECT COUNT(*) n FROM suggestions WHERE origin='agent' AND ts>=?", startOfDay())?.n ?? 0);
  if (n >= cap) throw new SuggestError(`今天的建议已经 ${n} 条了（每天最多 ${cap} 条），留到明天`, 429);
  const domain = o.domain === "personal" ? "personal" : "work";
  const row = tx(() => {
    const id = Number(run("INSERT INTO suggestions(ts, origin, fp, text, why_now, opener, domain, matter_id, refs_json, run_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
      Date.now(), "agent", fp, text.slice(0, 1000), o.whyNow?.trim().slice(0, 500) || null, o.opener?.trim().slice(0, 2000) || null, domain,
      o.matterId ?? null, o.refs?.length ? JSON.stringify(o.refs.slice(0, 20)) : null, o.runId ?? null).lastInsertRowid);
    emit("suggestion", id);
    return one("SELECT * FROM suggestions WHERE id=?", id)!;
  });
  // personal ones go to me only (push table domain); the text is the agent's, redacted like any outgoing model text
  enqueue(db(), { cat: "suggestion", ref: `suggestion:${row.id}`, domain, text: `建议：${redact(text).slice(0, 200)}`, expires_at: Date.now() + gateConf().push.suggestions.expire_days * DAY });
  return row;
}

export function suggestionsList(status = "new"): Row[] {
  return all("SELECT * FROM suggestions WHERE status=? ORDER BY ts DESC, id DESC LIMIT 200", status);
}

/** 去做: the opener (or what I typed instead) goes into the thread as my message; the suggestion becomes acted */
export function actOnSuggestion(id: number, o: { threadId?: string; text?: string; deviceId: string }): { row: Row; inputId: number | null } {
  const cur = one("SELECT * FROM suggestions WHERE id=?", id);
  if (!cur) throw new SuggestError(`没有建议 #${id}`, 404);
  if (cur.status !== "new") throw new SuggestError(`这条建议已经是 ${cur.status}`, 409);
  const t = o.threadId ? one("SELECT * FROM threads WHERE id=?", o.threadId) : one("SELECT * FROM threads WHERE lane=?", MAIN_LANE);
  if (!t) throw new SuggestError(o.threadId ? "没有这个 thread" : "主对话还没建好", 404);
  if (t.kind === "feishu" || t.kind === "task") throw new SuggestError("这个 thread 在客户端不能直接说话", 409);
  const said = (o.text?.trim() || cur.opener || cur.text) as string;
  const lane = String(t.lane), now = Date.now();
  const r = ingest(db(), {
    lane, kind: "user", source: `device:${o.deviceId}`, source_msg_id: `suggestion:${id}`, device_id: o.deviceId, ts: now,
    payload: { text: said, ts: now, suggestion: id },
    turn: { channel: "client", surface: "client", lane, device_id: o.deviceId },
  });
  tx(() => {
    if (!r.dup) run(`INSERT OR IGNORE INTO messages(id, surface, sender_id, sender_kind, ts, text, domain, lane) VALUES (?, 'console', ?, 'owner', ?, ?, ?, ?)`,
      `console:${o.deviceId}:suggestion:${id}`, o.deviceId, now, redact(said), String(t.domain), lane);
    run("UPDATE suggestions SET status='acted', decided_at=? WHERE id=?", now, id);
    emit("suggestion", id);
  });
  return { row: one("SELECT * FROM suggestions WHERE id=?", id)!, inputId: r.id };
}

/** daily: untouched ones fold away (kept for the record) */
export function expireSuggestions(now = Date.now()): number {
  const days = gateConf().push.suggestions.expire_days;
  const rows = all("SELECT id FROM suggestions WHERE status='new' AND ts<?", now - days * DAY);
  tx(() => { for (const r of rows) { run("UPDATE suggestions SET status='expired', decided_at=? WHERE id=?", now, r.id); emit("suggestion", r.id); } });
  return rows.length;
}

// ───────── dismissals ─────────

/**
 * POST /api/v1/dismissals { ref } — 不要了. The same thing twice answers with the row that's there (re-activated if it
 * was lifted). The source row changes too: a suggestion is dismissed, a tidy question answered, a self candidate 不认.
 */
export function dismiss(ref: string, o: { reason?: string; src: string }): Row {
  const m = /^(suggestion|outlook|tidy|self_item):(\d{1,15})$/.exec(ref);
  if (!m) throw new SuggestError("只能对建议、前瞻条目、整理问题、习气 / 节律候选说不要了", 400);
  const id = Number(m[2]);
  const src = (() => {
    switch (m[1]) {
      case "suggestion": { const r = one("SELECT * FROM suggestions WHERE id=?", id); return r && { kind: "suggestion", fp: String(r.fp), text: String(r.text) }; }
      case "outlook": { const r = one("SELECT * FROM outlooks WHERE id=?", id); return r && { kind: "outlook_item", fp: textFp(String(r.text)), text: String(r.text) }; }
      case "tidy": { const r = one("SELECT * FROM matter_reviews WHERE id=?", id); return r && { kind: "tidy", fp: String(r.fp), text: String(r.why ?? r.kind) }; }
      default: {
        const r = one("SELECT * FROM self_items WHERE id=?", id);
        if (r && r.status !== "candidate") throw new SuggestError("认可过的条目用「放下」或删除，不用不要了", 409);
        return r && { kind: "self_candidate", fp: candidateFp(String(r.kind), String(r.text)), text: String(r.text) };
      }
    }
  })();
  if (!src) throw new SuggestError(`没有 ${ref}`, 404);
  const now = Date.now();
  return tx(() => {
    run(`INSERT INTO dismissals(ts, kind, fp, text, ref, reason, src) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(kind, fp) DO UPDATE SET status=CASE status WHEN 'lifted' THEN 'active' ELSE status END, ts=CASE status WHEN 'lifted' THEN excluded.ts ELSE ts END`,
      now, src.kind, src.fp, src.text.slice(0, 1000), ref, o.reason?.trim().slice(0, 1000) || null, o.src);
    if (m[1] === "suggestion") { run("UPDATE suggestions SET status='dismissed', decided_at=? WHERE id=? AND status='new'", now, id); emit("suggestion", id); }
    if (m[1] === "tidy") {
      run("UPDATE matter_reviews SET status='ok', action='dismiss', decided_at=?, decided_by=? WHERE id=? AND status IN ('pending','shown')", now, o.src, id);
      emit("tidy", id);
    }
    if (m[1] === "self_item") {
      run("UPDATE self_items SET status='dropped', updated_at=? WHERE id=? AND status='candidate'", now, id);
      emit("self_item", id);
    }
    log("dismiss", "added", { kind: src.kind, ref });
    return one("SELECT * FROM dismissals WHERE kind=? AND fp=?", src.kind, src.fp)!;
  });
}

/** 恢复: it may come back. A tidy question I'd answered goes back to void, so the next pass raises it if it still holds. */
export function liftDismissal(id: number, src: string): Row {
  return tx(() => {
    const cur = one("SELECT * FROM dismissals WHERE id=?", id);
    if (!cur) throw new SuggestError(`没有不要了 #${id}`, 404);
    if (cur.status === "lifted") return cur;
    run("UPDATE dismissals SET status='lifted' WHERE id=?", id);
    const t = /^tidy:(\d+)$/.exec(String(cur.ref ?? ""));
    if (t) { run("UPDATE matter_reviews SET status='void' WHERE id=? AND action='dismiss'", Number(t[1])); emit("tidy", Number(t[1])); }
    log("dismiss", "lifted", { id, kind: cur.kind, src });
    return one("SELECT * FROM dismissals WHERE id=?", id)!;
  });
}

export function dismissalsList(o: { kind?: string; status?: string }): Row[] {
  const w: string[] = [], a: unknown[] = [];
  if (o.kind) { w.push("kind=?"); a.push(o.kind); }
  if (o.status) { w.push("status=?"); a.push(o.status); }
  return all(`SELECT * FROM dismissals ${w.length ? `WHERE ${w.join(" AND ")}` : ""} ORDER BY ts DESC, id DESC LIMIT 300`, ...(a as never[]));
}

export const dismissalView = (r: Row) => ({
  id: String(r.id), ts: Number(r.ts), kind: String(r.kind), text: redact(String(r.text)), ref: r.ref == null ? null : String(r.ref),
  reason: r.reason == null ? null : String(r.reason), src: r.src == null ? null : String(r.src), status: String(r.status),
  reraised_at: r.reraised_at == null ? null : Number(r.reraised_at), reraise_ref: r.reraise_ref == null ? null : String(r.reraise_ref),
});
