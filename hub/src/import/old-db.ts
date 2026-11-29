// The old core's database, opened read-only from a copy (09 「sbot import」). Only SELECTs live here; node:sqlite's
// readOnly makes any write throw, so the copy can't change even by mistake. The shape is core/src/db.ts (non-STRICT,
// no FTS); nothing here imports core/.
import { DatabaseSync } from "node:sqlite";
import { closeSync, existsSync, openSync, readSync } from "node:fs";

export type OldRow = Record<string, any>;

export class OldDb {
  readonly path: string;
  readonly #db: DatabaseSync;

  constructor(path: string) {
    if (!existsSync(path)) throw new Error(`旧库不在：${path}`);
    // a WAL-mode file opened read-only still gets -wal/-shm made next to it; a VACUUM INTO copy is in rollback mode
    // and is read without touching anything (header bytes 18–19 are 2 for WAL)
    if (walMode(path)) throw new Error("旧库副本是 WAL 模式：用 sqlite3 <旧库> \"VACUUM INTO '<副本>'\" 做副本再导入");
    this.path = path;
    this.#db = new DatabaseSync(path, { readOnly: true });
  }

  #has(table: string): boolean {
    return !!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
  }
  #all(sql: string, ...a: (string | number)[]): OldRow[] { return this.#db.prepare(sql).all(...a) as OldRow[]; }
  #one(sql: string, ...a: (string | number)[]): OldRow | undefined { return this.#db.prepare(sql).get(...a) as OldRow | undefined; }
  #n(table: string, where = "1"): number { return this.#has(table) ? Number(this.#one(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`)?.n ?? 0) : 0; }

  /**
   * every conversation the old system kept, with its count: the plan's hints and verify's baseline. `from` (ms) counts
   * only messages from then on: a `--days N` run is compared with the same window of the old db.
   */
  conversations(from = 0): { chat_id: string; surface: string; n: number }[] {
    return this.#all(`SELECT chat_id, surface, COUNT(*) n FROM messages WHERE chat_id IS NOT NULL AND surface IS NOT NULL
      AND surface NOT IN ('console', 'client') AND COALESCE(ts, 0) >= ? GROUP BY chat_id, surface ORDER BY chat_id`, from) as any;
  }
  chatName(chatId: string): string | undefined { return this.#has("chats") ? this.#one("SELECT name FROM chats WHERE chat_id=?", chatId)?.name ?? undefined : undefined; }
  /** the bot↔me DM, as the old plugin learned it */
  ownerDm(): string | undefined {
    return this.#one("SELECT v FROM kv WHERE k='feishu.owner_dm_chat'")?.v
      ?? this.#one("SELECT chat_id FROM messages WHERE surface='feishu:dm' GROUP BY chat_id ORDER BY COUNT(*) DESC LIMIT 1")?.chat_id;
  }

  lifeNotes(): OldRow[] { return this.#has("life_notes") ? this.#all("SELECT * FROM life_notes ORDER BY id") : []; }
  /** follow-ups still waiting (due or not: one that came due while the old core was stopped fires on the new one) ※ */
  followups(): OldRow[] { return this.#has("timers") ? this.#all("SELECT * FROM timers WHERE kind='followup' AND status='pending' ORDER BY id") : []; }
  appliedImports(): OldRow[] { return this.#has("imports") ? this.#all("SELECT * FROM imports WHERE status='applied' ORDER BY id") : []; }
  kv(k: string): string | undefined { return this.#one("SELECT v FROM kv WHERE k=?", k)?.v; }
  maxId(table: "approvals" | "outbox"): number { return this.#has(table) ? Number(this.#one(`SELECT MAX(id) m FROM ${table}`)?.m ?? 0) : 0; }

  /** open asks waiting on me (reply / decide), each with the chat and the first message it came from; `from` as above (the event's ts) */
  openAsks(from = 0): { id: number; source: string; ref: string; place_id: string | null; level: string; msg_ids: string[] }[] {
    if (!this.#has("events")) return [];
    return this.#all("SELECT id, source, ref, place_id, level, msg_ids FROM events WHERE state='open' AND level IN ('reply','decide') AND COALESCE(ts, 0) >= ? ORDER BY id", from)
      .map((e) => ({ id: Number(e.id), source: String(e.source ?? ""), ref: String(e.ref ?? ""), place_id: e.place_id ?? null, level: String(e.level), msg_ids: parseIds(e.msg_ids) }));
  }

  counts() {
    return {
      messages: this.#n("messages"), life_notes: this.#n("life_notes"), followups: this.#n("timers", "kind='followup' AND status='pending'"),
      imports_applied: this.#n("imports", "status='applied'"), events: this.#n("events"), matters: this.#n("matters"),
      open_asks: this.#n("events", "state='open' AND level IN ('reply','decide')"),
    };
  }

  close() { try { this.#db.close(); } catch { /* already closed */ } }
}

function walMode(path: string): boolean {
  const b = Buffer.alloc(20), fd = openSync(path, "r");
  try { return readSync(fd, b, 0, 20, 0) === 20 && b.toString("latin1", 0, 15) === "SQLite format 3" && b[18] === 2; } finally { closeSync(fd); }
}

const parseIds = (s: unknown): string[] => {
  try { const v = JSON.parse(String(s ?? "[]")); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
};
