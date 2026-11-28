// 学到的 (DESIGN §进3.2; 04 learned_items): what it picked up on its own (A level — dream's insights and style notes,
// reminder preferences, the example list, memory edits), each one I can veto. 学到的 shown to me = these rows ∪
// proposals that are live or kept (proposals.ts; vetoing one of those is rolling it back).
//
// A veto writes a dismissal (kind learned) and the item never enters a prompt again: learnedSection skips vetoed rows
// and anything whose fingerprint is dismissed, and addLearned refuses to write the same thing back (dream, improve
// and the veto all go through this file, 04 §10.1 「同一个函数」).
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Db, Row } from "../db/db.ts";
import { log } from "../log.ts";
import { repoQueue } from "../memory/repo.ts";
import { redact } from "../tools/redact.ts";
import { dismiss, fpOf } from "./dismiss.ts";

export const learnedFp = (kind: string, scope: unknown, text: string) => fpOf("learned", kind, String(scope ?? ""), text);

const blocked = (db: Db, fp: string) => !!db.one("SELECT 1 FROM dismissals WHERE kind = 'learned' AND fp = ? AND status != 'lifted'", fp);

/**
 * Write one learned item (dream, improve). Refused (returns null) when I vetoed the same thing before. `now` is when
 * it takes effect.
 */
export function addLearned(db: Db, l: { kind: string; scope?: string | null; text: string; src: string[]; ref?: string | null; visibility?: "owner" | "work" | "shared"; now?: number }): number | null {
  const text = redact(l.text).slice(0, 4000);
  if (blocked(db, learnedFp(l.kind, l.scope, text))) return null;
  const now = l.now ?? Date.now();
  return db.tx(() => {
    const id = Number(db.run(`INSERT INTO learned_items(kind, scope, text, src_json, ref, visibility, status, effective_at, created_at) VALUES (?,?,?,?,?,?, 'live', ?, ?)`,
      l.kind, l.scope ?? null, text, JSON.stringify(l.src), l.ref ?? null, l.visibility ?? "owner", now, now).lastInsertRowid);
    db.emit("learned", id);
    return id;
  });
}

export function listLearned(db: Db, q: { kind?: string; status?: string }): { items: Row[]; live: Row[] } {
  const items = db.all<Row>("SELECT * FROM learned_items WHERE (?1 IS NULL OR kind = ?1) AND (?2 IS NULL OR status = ?2) ORDER BY effective_at DESC, id DESC LIMIT 500",
    q.kind ?? null, q.status ?? null);
  const live = db.all<Row>("SELECT * FROM proposals WHERE status IN ('live','kept') ORDER BY applied_at DESC, id DESC LIMIT 200");
  return { items, live };
}

export type VetoOut = { ok: true; learned: Row; dismissal: Row; after: () => void } | { ok: false; status: number; error: string; learned?: Row };

/**
 * 否掉 one item (synchronous, for the client_ops transaction). memory_edit: the page it wrote goes into .archive/
 * after commit ※; example: off the example list (voiceFor skips vetoed approvals); the rest: no longer cited.
 */
export function veto(db: Db, id: number, o: { reason?: string; by: string; agentHome: string; now?: number }): VetoOut {
  const now = o.now ?? Date.now();
  return db.tx((): VetoOut => {
    const l = db.one<Row>("SELECT * FROM learned_items WHERE id = ?", id);
    if (!l) return { ok: false, status: 404, error: "没有这一条" };
    if (l.status !== "live") return { ok: false, status: 409, error: `这一条现在是 ${l.status}`, learned: l };
    const d = dismiss(db, { kind: "learned", fp: learnedFp(String(l.kind), l.scope, String(l.text)), text: String(l.text), ref: `learned:${id}`, reason: o.reason ?? null, src: o.by, now });
    db.run("UPDATE learned_items SET status = 'vetoed', vetoed_at = ?, veto_ref = ?, updated_at = ? WHERE id = ?", now, `dismissal:${d.id}`, now, id);
    db.emit("learned", id);
    const after = l.kind === "memory_edit" ? () => { void archive(o.agentHome, String(l.ref ?? ""), id); } : () => {};
    return { ok: true, learned: db.one<Row>("SELECT * FROM learned_items WHERE id = ?", id)!, dismissal: d, after };
  });
}

/** memory_edit ref home:<path>@<commit> → move <path> to .archive/<path> in agent-home (a commit; git keeps it). */
async function archive(agentHome: string, ref: string, id: number) {
  const m = /^home:(.+?)(?:@[0-9a-f]{7,64})?$/.exec(ref);
  if (!m) return;
  const root = resolve(agentHome), from = resolve(root, m[1]!), to = resolve(root, ".archive", m[1]!);
  if (!from.startsWith(root + "/") || from.startsWith(resolve(root, ".archive") + "/") || from.startsWith(resolve(root, ".git") + "/")) return;
  try {
    await repoQueue(root).write(() => {
      if (!existsSync(from)) return false;
      mkdirSync(dirname(to), { recursive: true });
      renameSync(from, to);
      return true;
    }, (moved) => (moved ? `forget: ${m[1]} (learned #${id} vetoed)` : null));
  } catch (e) { log("improve", "archive failed", { id, err: String((e as Error)?.message ?? e) }); }
}

/**
 * The live learned items a run may cite, as a prompt section ("" when none). owner items only where personal things
 * may be shown (a run I typed in a personal place); work items in my own or system runs; shared everywhere.
 */
export function learnedSection(db: Db, o: { personal: boolean; mine: boolean }): string {
  const vis = ["shared", ...(o.mine ? ["work"] : []), ...(o.personal ? ["owner"] : [])];
  const rows = db.all<Row>(`SELECT * FROM learned_items WHERE status = 'live' AND kind IN ('insight','style','reminder_pref')
      AND visibility IN (${vis.map(() => "?").join(",")}) ORDER BY effective_at DESC, id DESC LIMIT 40`, ...vis);
  const lines = rows.filter((r) => !blocked(db, learnedFp(String(r.kind), r.scope, String(r.text))))
    .map((r) => `- ${r.kind === "style" ? "风格" : r.kind === "reminder_pref" ? "提醒" : "心得"}${r.scope ? `（${r.scope}）` : ""}：${String(r.text).replace(/\s*\n\s*/g, " / ").slice(0, 300)}`);
  return lines.length ? `# 学到的（自己整理出来的，被否掉的已经去掉；只当参考）\n${lines.join("\n")}` : "";
}
