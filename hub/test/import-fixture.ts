// `sbot import` test material, all made up: an old sbot.db in the old core's shape (the DDL below is a frozen copy of
// the tables import reads from core/src/db.ts, with the additive columns folded in; core/ is never imported), an old
// home (config/, imports/<id>.txt), and fake Feishu readers and mail with a history that has my replies, asks to me,
// approval cards from the bot and a deleted message.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Conv, FMsg, MailReader, Page, Reader } from "../src/import/feishu-read.ts";

export const OWNER = "ou_impowner0001", OTHER = "ou_impother0002", THIRD = "ou_impthird0003", BOT = "cli_impbot00001";
export const GROUP = "oc_impgroup0001", P2P = "oc_impp2p00001", BOTDM = "oc_impbotdm0001", ADMIN = "oc_impadmin0001", QUIET = "oc_impquiet0001";
export const DAY = 86400_000;
export const T0 = Date.UTC(2026, 9, 1, 2, 0, 0);   // 2026-10-01, fictional history starts here

const OLD_DDL = `
CREATE TABLE messages(id TEXT PRIMARY KEY, surface TEXT, chat_id TEXT, thread_id TEXT, sender_id TEXT, sender_kind TEXT,
  ts INTEGER, text TEXT, media_ref TEXT, raw_json TEXT, triage_status TEXT, lane TEXT,
  triage_action TEXT, triage_note TEXT, event_id INTEGER, attn TEXT, wait_until INTEGER);
CREATE TABLE chat_cursors(chat_id TEXT, surface TEXT, last_msg_ts INTEGER, last_msg_id TEXT, updated_at INTEGER, PRIMARY KEY(chat_id, surface));
CREATE TABLE outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, approval_id INTEGER UNIQUE, run_id TEXT, lane TEXT,
  channel TEXT NOT NULL, target_json TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0, idem_key TEXT UNIQUE, send_by INTEGER, next_try INTEGER, sent_msg_id TEXT, error TEXT, ts INTEGER,
  kind TEXT NOT NULL DEFAULT 'text', card_id TEXT, as_identity TEXT NOT NULL DEFAULT 'bot');
CREATE TABLE kv(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE approvals(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, origin_lane TEXT, run_id TEXT, task_id TEXT, tool_use_id TEXT,
  requester TEXT, channel TEXT, target_json TEXT, as_identity TEXT, title TEXT, draft TEXT, draft_version INTEGER NOT NULL DEFAULT 1,
  context_json TEXT, checks_json TEXT, expert_json TEXT, trigger_chat TEXT, trigger_msg_id TEXT, trigger_ts INTEGER,
  status TEXT NOT NULL DEFAULT 'pending', superseded_by INTEGER, expires_at INTEGER, decided_by TEXT, decided_at INTEGER, decide_note TEXT,
  revise_notes TEXT, final_text TEXT, result TEXT, card_msg_id TEXT, matter_id INTEGER, ts INTEGER);
CREATE TABLE timers(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, lane TEXT, turn_json TEXT, due_at INTEGER NOT NULL, note TEXT,
  status TEXT NOT NULL DEFAULT 'pending', matter_id INTEGER, created_by TEXT, fired_at INTEGER, ts INTEGER);
CREATE TABLE matters(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, domain TEXT, lane TEXT, status TEXT NOT NULL DEFAULT 'open',
  close_condition TEXT, file_path TEXT, opened_at INTEGER, closed_at INTEGER, reviewed_at INTEGER, keys TEXT, parent_id INTEGER, merged_into INTEGER);
CREATE TABLE chats(chat_id TEXT PRIMARY KEY, name TEXT, external INTEGER, muted INTEGER, chat_mode TEXT, seen_at INTEGER);
CREATE TABLE life_notes(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, text TEXT NOT NULL, domain TEXT, matter_id INTEGER, people TEXT, src TEXT);
CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL,
  place TEXT, place_id TEXT, actor TEXT, kind TEXT NOT NULL, level TEXT NOT NULL, summary TEXT NOT NULL, link TEXT, domain TEXT,
  matter_id INTEGER, topic TEXT, state TEXT NOT NULL, done_at INTEGER, done_by TEXT, msg_ids TEXT, created_at INTEGER, UNIQUE(source, ref));
CREATE TABLE imports(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, origin TEXT, sha TEXT, raw_path TEXT, summary_json TEXT,
  commit_sha TEXT, status TEXT NOT NULL DEFAULT 'applied');
`;

interface Said { id: string; chat: string; from: string; kind: "owner" | "other" | "bot"; at: number; text: string; mentions?: string[]; deleted?: boolean; type?: string }

/** the fictional history Feishu holds (the fake readers serve it); the old db saw a part of it */
export const HISTORY: Said[] = [
  { id: "om_imp_g1", chat: GROUP, from: OTHER, kind: "other", at: T0, text: "周会挪到周四了" },
  { id: "om_imp_g2", chat: GROUP, from: OTHER, kind: "other", at: T0 + 60_000, text: "@小测 合同第三条你看下能不能改", mentions: [OWNER] },
  { id: "om_imp_g3", chat: GROUP, from: OWNER, kind: "owner", at: T0 + 120_000, text: "第三条可以改，按你说的来" },
  { id: "om_imp_g4", chat: GROUP, from: BOT, kind: "bot", at: T0 + 180_000, text: "【待批】回复：第三条可以改", type: "interactive" },
  { id: "om_imp_g5", chat: GROUP, from: THIRD, kind: "other", at: T0 + DAY, text: "@小测 报价单什么时候能给？", mentions: [OWNER] },
  { id: "om_imp_g6", chat: GROUP, from: OTHER, kind: "other", at: T0 + DAY + 60_000, text: "这条撤回了", deleted: true },
  { id: "om_imp_g7", chat: GROUP, from: OTHER, kind: "other", at: T0 + 2 * DAY, text: "午饭订好了" },
  { id: "om_imp_p1", chat: P2P, from: THIRD, kind: "other", at: T0 + DAY + 3_600_000, text: "明天的评审你来吗" },
  { id: "om_imp_p2", chat: P2P, from: OWNER, kind: "owner", at: T0 + DAY + 3_700_000, text: "来" },
  { id: "om_imp_d1", chat: BOTDM, from: OWNER, kind: "owner", at: T0 + 2 * DAY, text: "记一下：周五交周报" },
  { id: "om_imp_d2", chat: BOTDM, from: BOT, kind: "bot", at: T0 + 2 * DAY + 5_000, text: "记下了。" },
  { id: "om_imp_a1", chat: ADMIN, from: BOT, kind: "bot", at: T0 + 2 * DAY, text: "⚙️ 改了 gate.yaml" },
  { id: "om_imp_q1", chat: QUIET, from: OTHER, kind: "other", at: T0 + 3 * DAY, text: "免打扰群里的一条" },
];

export const CONF = {
  "people.yaml": `owner:\n  name: 小测\n  ids:\n    feishu: ${OWNER}\n`,
  "sources.yaml": "feishu:\n  dm: true\nsources:\n  - id: mail\n    kind: feishu-mail\n",
  "gate.yaml": "attention:\n  wait_minutes: 0\n",
  // every outlet also goes to the fake channel, so anything that tried to say something would show up in `sent`;
  // shadow: no Feishu connection in a test home (09 「测试 home 里的飞书」)
  "channels.yaml": `outlets:\n  main: [client, fake]\n  admin: [client, fake]\nfeishu:\n  mode: shadow\n  admin_chat: ${ADMIN}\n`,
};

const surfaceOld = (chat: string) => chat === GROUP || chat === QUIET ? "feishu:group" : chat === P2P ? "feishu:p2p" : chat === BOTDM ? "feishu:dm" : "feishu:console";

/** the old db (rollback journal, as a VACUUM INTO copy is) and the old home next to it */
export function oldFixture(o: { wal?: boolean } = {}): { dir: string; oldDb: string; oldHome: string; importText: string } {
  const dir = mkdtempSync(join(tmpdir(), "sbot-oldimp-"));
  const oldHome = join(dir, "old-home"), oldDb = join(dir, "old-copy.db");
  mkdirSync(join(oldHome, "config"), { recursive: true });
  mkdirSync(join(oldHome, "imports"), { recursive: true });
  const db = new DatabaseSync(oldDb);
  if (o.wal) db.exec("PRAGMA journal_mode=WAL");
  db.exec(OLD_DDL);
  // the old db saw the first two days of the group, the DM and the bot DM; the rest happened after (more is fine)
  const seen = HISTORY.filter((m) => !m.deleted && m.at < T0 + 2 * DAY + 10_000 && m.chat !== ADMIN && m.chat !== QUIET);
  for (const m of seen) db.prepare("INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, triage_status) VALUES(?,?,?,?,?,?,?,?)")
    .run(m.id, surfaceOld(m.chat), m.chat, m.from, m.kind, m.at, m.text, "done");
  db.prepare("INSERT INTO messages(id, surface, chat_id, sender_kind, ts, text) VALUES('console:x:1','console',NULL,'owner',?, '控制台里的一句')").run(T0);
  db.prepare("INSERT INTO chats(chat_id, name, external, muted, chat_mode) VALUES(?,?,0,0,'group'),(?,?,0,0,'p2p'),(?,?,0,0,'p2p')")
    .run(GROUP, "示例项目群", P2P, "丙", BOTDM, "");
  db.prepare("INSERT INTO kv(k, v) VALUES('task.seq','17'),('feishu.owner_dm_chat',?),('other.key','x')").run(BOTDM);
  // the asks: g2 I answered (closed), g5 still waiting on me (open, must come back open)
  db.prepare("INSERT INTO events(ts, source, ref, place_id, kind, level, summary, state, msg_ids) VALUES(?,?,?,?,?,?,?,?,?)").run(T0 + 60_000, "feishu", "om_imp_g2", GROUP, "ask", "reply", "合同第三条", "done", JSON.stringify(["om_imp_g2"]));
  db.prepare("INSERT INTO events(ts, source, ref, place_id, kind, level, summary, state, msg_ids) VALUES(?,?,?,?,?,?,?,?,?)").run(T0 + DAY, "feishu", "om_imp_g5", GROUP, "ask", "reply", "报价单", "open", JSON.stringify(["om_imp_g5"]));
  db.prepare("INSERT INTO matters(title, domain, status) VALUES('合同修订','work','open'),('报价','work','open')").run();
  db.prepare("INSERT INTO life_notes(ts, text, domain, matter_id, people, src) VALUES(?,?,?,?,?,?),(?,?,?,?,?,?)")
    .run(T0, "跑了五公里", "body", 2, "甲,乙", "owner@feishu", T0 + DAY, "和朋友吃饭", "friends", null, "", "owner@console");
  // one follow-up still waiting (a week after the run, so it doesn't fire during a test), one done
  db.prepare("INSERT INTO timers(kind, lane, turn_json, due_at, note, status, created_by, ts) VALUES('followup',?,?,?,?, 'pending', 'run_m1abc_f00d', ?),('followup',NULL,'{}',?, '早办完了', 'done', 'owner', ?)")
    .run("feishu:dm:owner", JSON.stringify({ chat_id: BOTDM, thread_id: null, surface: "feishu:dm", lane: "feishu:dm:owner" }), Date.now() + 7 * DAY, "问问报价进展", T0, T0, T0);
  db.prepare("INSERT INTO approvals(id, kind, status, ts) VALUES(40, 'send', 'approved', ?)").run(T0);
  db.prepare("INSERT INTO outbox(id, channel, target_json, payload, status, ts) VALUES(120, 'feishu', '{}', '旧的一条', 'sent', ?)").run(T0);
  // one applied import (its original in imports/1.txt, as the old core left it) and one undone
  const importText = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "import", "example.json"), "utf8");
  writeFileSync(join(oldHome, "imports", "1.txt"), importText);
  db.prepare("INSERT INTO imports(id, ts, origin, sha, raw_path, status) VALUES(1, ?, '示例：旧助手', 'abc', ?, 'applied'),(2, ?, 'x', 'def', NULL, 'undone')")
    .run(T0, "/srv/old/home/imports/1.txt", T0);
  db.close();
  writeFileSync(join(oldHome, "config", "feishu.yaml"), `admin_chat: ${ADMIN}\nworkbench_chat: oc_impwork00001\n`);
  writeFileSync(join(oldHome, "config", "gate.yaml"), "attention:\n  wait_minutes: 0\nproactive_daily_cap: 5\n");
  writeFileSync(join(oldHome, "config", "worker.yaml"), "default_mode: sandbox\nskills: [a, b]\nssh_hosts: [build-box]\n");
  writeFileSync(join(oldHome, "config", "legacy.yaml"), "x: 1\n");
  return { dir, oldDb, oldHome, importText };
}

const fmsg = (m: Said): FMsg => ({
  message_id: m.id, chat_id: m.chat, ts: m.at, sender_id: m.from, sender_name: m.kind === "owner" ? "小测" : m.from === THIRD ? "丙" : "甲",
  sender_type: m.kind === "bot" ? "app" : "user", msg_type: m.type ?? "text", text: m.text, deleted: !!m.deleted,
  mentions: (m.mentions ?? []).map((id) => ({ id, name: "小测" })),
});

export interface FakeFeishu extends Reader { calls: string[]; failOnce?: { chat: string; page: number } }

/** a Feishu that serves HISTORY two messages a page; `chats` = what this identity sees */
export function fakeReader(via: "user" | "bot", chats: Conv[]): FakeFeishu {
  const calls: string[] = [];
  const r: FakeFeishu = {
    via, calls,
    async chats() { calls.push("chats"); return chats; },
    async count(chat, from, to) { calls.push(`count ${chat}`); return HISTORY.filter((m) => m.chat === chat && !m.deleted && m.at >= from && m.at <= to).length; },
    async page(chat, from, to, token): Promise<Page> {
      const n = Number(token ?? 0);
      calls.push(`page ${chat} ${n}`);
      if (r.failOnce && r.failOnce.chat === chat && r.failOnce.page === n) { r.failOnce = undefined; throw new Error("连接被重置（假的）"); }
      const list = HISTORY.filter((m) => m.chat === chat && m.at >= from && m.at <= to).sort((a, b) => a.at - b.at);
      const items = list.slice(n * 2, n * 2 + 2).map(fmsg);
      return { items, next: n * 2 + 2 < list.length ? String(n + 1) : undefined };
    },
  };
  return r;
}

export const userChats: Conv[] = [
  { chat_id: GROUP, name: "示例项目群", p2p: false, via: "user", chat_mode: "group" },
  { chat_id: P2P, name: "", p2p: true, via: "user", chat_mode: "p2p" },
  { chat_id: QUIET, name: "免打扰群", p2p: false, via: "user", muted: true, chat_mode: "group" },
];
export const botChats: Conv[] = [
  { chat_id: GROUP, name: "示例项目群", p2p: false, via: "bot" },
  { chat_id: ADMIN, name: "管理群", p2p: false, via: "bot" },
];

/** mail: two in INBOX (one asks me), one I sent; ids newest first, metadata or bodies by id */
export function fakeMail(): MailReader & { calls: string[]; box: Record<string, any[]> } {
  const calls: string[] = [];
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
  // Built at runtime so leak-guard's email rule doesn't flag fictional addresses (same as sources.test.ts).
  const at = (user: string) => `${user}@example.com`;
  const box: Record<string, any[]> = {
    INBOX: [
      { message_id: "mail_imp_2", internal_date: String(T0 + 2 * DAY), subject: "请确认交付时间", head_from: { mail_address: at("jia"), name: "甲" }, to: [{ mail_address: at("me") }], thread_id: "th_imp_1", body_plain_text: b64("麻烦周三前回复") },
      { message_id: "mail_imp_1", internal_date: String(T0), subject: "周报", head_from: { mail_address: at("yi"), name: "乙" }, to: [{ mail_address: at("team") }], thread_id: "th_imp_0", body_plain_text: b64("本周进展见附件") },
    ],
    SENT: [{ message_id: "mail_imp_3", internal_date: String(T0 + DAY), subject: "回复：周报", head_from: { mail_address: at("me"), name: "小测" }, to: [{ mail_address: at("yi") }], thread_id: "th_imp_0", body_plain_text: b64("收到") }],
  };
  // looked up per call: a test can put new mail at the front of a folder (the delta at the cutover)
  const all = () => Object.values(box).flat();
  return {
    calls, box,
    async mine() { calls.push("mine"); return new Set([at("me")]); },
    async ids(folder, token) {
      calls.push(`ids ${folder} ${token ?? ""}`);
      const list = box[folder] ?? [], n = Number(token ?? 0);
      return { ids: list.slice(n, n + 1).map((m) => m.message_id), next: n + 1 < list.length ? String(n + 1) : undefined };
    },
    async get(ids, format) {
      calls.push(`get ${format} ${ids.length}`);
      return ids.map((id) => all().find((m) => m.message_id === id)).filter(Boolean).map((m) => (format === "metadata" ? { ...m, body_plain_text: undefined } : m));
    },
  };
}

/** a model that sorts like a person would: an ask to me → a draft (the live path would file an approval card), the rest archived */
export const sortingAnswer = (user: string): string => {
  const items: { i: number; action: string; why: string }[] = [];
  for (const m of user.matchAll(/\n\[(\d+)\] ([^\n]*)/g)) {
    items.push(m[2]!.includes("[@我]") ? { i: Number(m[1]), action: "draft", why: "问我的" } : { i: Number(m[1]), action: "archive", why: "闲聊" });
  }
  return JSON.stringify({ items, events: [] });
};
/** the user text of a request the fake upstream got (Anthropic Messages body) */
export const userOf = (body: any): string => String(body?.messages?.[0]?.content ?? "");
