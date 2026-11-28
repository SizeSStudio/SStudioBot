// dismissals (04 §9, DESIGN §寸1, §进2.4) for the two kinds improve owns: `proposal` (a rejected proposal) and
// `learned` (an item I vetoed). One row per fingerprint (UNIQUE(kind, fp)):
//   active   — blocked; a later proposal with new cases as evidence may raise it once more
//   reraised — raised once more, waiting on me (nothing like it is proposed meanwhile)
//   final    — rejected again: never again
//   lifted   — I said it may come back
// Synchronous, for the caller's transaction.
import { createHash } from "node:crypto";
import type { Dismissal } from "../../../protocol/api/ledgers.ts";
import type { Db, Row } from "../db/db.ts";
import { redact } from "../tools/redact.ts";

/** text normalised before hashing: case, spaces and punctuation don't make a new one */
const norm = (s: string) => s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
export const fpOf = (...parts: string[]) => createHash("sha256").update(parts.map(norm).join("\0")).digest("hex").slice(0, 32);

/** Character-bigram Jaccard (core/src/improve.ts): a reworded copy of a rejected proposal still matches. */
const bigrams = (s: string) => { const t = s.replace(/\s+/g, ""); const out = new Set<string>(); for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2)); return out; };
export function similarity(a: string, b: string): number {
  const x = bigrams(a), y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const g of x) if (y.has(g)) inter++;
  return inter / (x.size + y.size - inter);
}

export const dismissalView = (r: Row): Dismissal => ({
  id: String(r.id), ts: Number(r.ts), kind: String(r.kind), text: String(r.text), ref: r.ref == null ? null : String(r.ref),
  reason: r.reason == null ? null : String(r.reason), src: r.src == null ? null : String(r.src), status: String(r.status),
  reraised_at: r.reraised_at == null ? null : Number(r.reraised_at), reraise_ref: r.reraise_ref == null ? null : String(r.reraise_ref),
});

/**
 * Record (or re-record) a dismissal. The same fingerprint again: a re-raised one turns final, an active one keeps its
 * status with the newer reason, a lifted one is active again. Returns the row.
 */
export function dismiss(db: Db, d: { kind: "proposal" | "learned"; fp: string; text: string; ref: string; reason?: string | null; src?: string | null; now?: number }): Row {
  const now = d.now ?? Date.now();
  const reason = d.reason ? redact(d.reason).slice(0, 1000) : null;
  const old = db.one<Row>("SELECT * FROM dismissals WHERE kind = ? AND fp = ?", d.kind, d.fp);
  if (!old) {
    const id = Number(db.run("INSERT INTO dismissals(ts, kind, fp, text, ref, reason, src, status) VALUES (?,?,?,?,?,?,?, 'active')",
      now, d.kind, d.fp, redact(d.text).slice(0, 2000), d.ref, reason, d.src ?? null).lastInsertRowid);
    return db.one<Row>("SELECT * FROM dismissals WHERE id = ?", id)!;
  }
  const status = old.status === "reraised" ? "final" : old.status === "lifted" ? "active" : String(old.status);
  db.run("UPDATE dismissals SET ts = ?, reason = COALESCE(?, reason), src = COALESCE(?, src), status = ?, ref = ? WHERE id = ?",
    now, reason, d.src ?? null, status, d.ref, Number(old.id));
  return db.one<Row>("SELECT * FROM dismissals WHERE id = ?", Number(old.id))!;
}

/** proposal fingerprint (04: target + 问题) */
export const proposalFp = (target: string, problem: string) => fpOf("proposal", target, problem);

export type Gate =
  | { ok: true }
  | { ok: true; reraise: Row }        // allowed once more: show the last reason, mark the dismissal reraised
  | { ok: false; why: string };

/**
 * May a new proposal (target, problem, change, evidence) go out? Blocked by a dismissal of the same fingerprint, or of
 * a rejected proposal on the same target that reads alike (similarity > 0.5). An active one lets it through once when
 * at least one evidence case is newer than the rejection; reraised and final ones never do.
 */
export function proposalGate(db: Db, p: { target: string; problem: string; change: string; evidence: string[] }, caseTs: (id: string) => number | undefined): Gate {
  const fp = proposalFp(p.target, p.problem);
  const rows = db.all<Row>(
    `SELECT d.*, p.target, p.problem, p.change FROM dismissals d LEFT JOIN proposals p ON d.ref = 'proposal:' || p.id
      WHERE d.kind = 'proposal' AND d.status != 'lifted'`);
  const hit = rows.find((d) => d.fp === fp)
    ?? rows.find((d) => d.target === p.target && similarity(`${d.problem ?? ""}${d.change ?? ""}`, `${p.problem}${p.change}`) > 0.5);
  if (!hit) return { ok: true };
  if (hit.status === "final") return { ok: false, why: `${p.target}：和我拒绝过两次的提案一样，不再提` };
  if (hit.status === "reraised") return { ok: false, why: `${p.target}：同一条已经重提过，在等我` };
  const fresh = p.evidence.some((e) => (caseTs(e) ?? 0) > Number(hit.ts));
  if (!fresh) return { ok: false, why: `${p.target}：和我拒绝过的提案一样，又没有新的案例` };
  return { ok: true, reraise: hit };
}

/** The re-raised proposal went out: the dismissal waits on it. */
export function markReraised(db: Db, dismissalId: number, proposalId: number, now = Date.now()) {
  db.run("UPDATE dismissals SET status = 'reraised', reraised_at = ?, reraise_ref = ? WHERE id = ? AND status = 'active'", now, `proposal:${proposalId}`, dismissalId);
}

/** A re-raised proposal ended without my answer (expired, superseded): the dismissal is active again, one try left. */
export function unmarkReraised(db: Db, proposalId: number) {
  db.run("UPDATE dismissals SET status = 'active', reraised_at = NULL, reraise_ref = NULL WHERE kind = 'proposal' AND status = 'reraised' AND reraise_ref = ?", `proposal:${proposalId}`);
}

/** How old an evidence id's case is (`c12` → eval_cases 12, `a3` → approvals 3, `s5` → signals 5). */
export function caseTsOf(db: Db): (id: string) => number | undefined {
  return (id) => {
    const m = /^([acs])(\d+)$/.exec(id);
    if (!m) return undefined;
    const table = m[1] === "c" ? "eval_cases" : m[1] === "a" ? "approvals" : "signals";
    return db.one<{ ts: number | null }>(`SELECT ts FROM ${table} WHERE id = ?`, Number(m[2]))?.ts ?? undefined;
  };
}
