// #161: correcting triage from a conversation, and the two misfires that showed it was missing.
//   A  a DM burst split into two asks; quoting the last message closed only one, the other nagged again
//   B  a rhetorical aside in a DM became a matter
// Plus the owner-only tools (event_resolve / matter_update / op_undo) and the learning they leave behind.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambientHome } from "./helpers.ts";
import { all, one, run } from "../src/db/ambient.ts";
import { markReplied, recordEvent } from "../src/ledgers/events.ts";
import { openMatter } from "../src/ledgers/matters.ts";
import { registerLedgerTools } from "../src/ledgers/tools.ts";
import { veto } from "../src/improve/learned.ts";
import { triageSystem, triageUserText } from "../src/triage/prompts.ts";
import { callTool, toolNamed, toolsFor, type ToolCtx } from "../src/tools/registry.ts";
import { setQuiet } from "../src/log.ts";

setQuiet(true);

const OWNER = "ou_ownerfake0161";
const PEER = "ou_peerfake0161";
const P2P = "oc_p2pfake0161";
const GROUP = "oc_groupfake0161";
const CONF = {
  "people.yaml": `owner:\n  name: 测试用户\n  ids:\n    feishu: ${OWNER}\n`,
  "channels.yaml": "feishu:\n  mode: shadow\n",
  "groups.yaml": "reviewed: true\ndefault: always\n",
};
const MIN = 60_000;

function msg(o: { id: string; chat: string; surface: "feishu:p2p" | "feishu:group"; ts: number; text: string; owner?: boolean; replyTo?: string; type?: string; name?: string }) {
  run(
    "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, raw_json, domain, triage_status) VALUES(?,?,?,?,?,?,?,?,?,?)",
    o.id, o.surface, o.chat, o.owner ? OWNER : PEER, o.owner ? "owner" : "other", o.ts, o.text,
    JSON.stringify({ chat_name: "虚拟同事甲", sender_name: o.owner ? "测试用户" : (o.name ?? "虚拟同事甲"), reply_to: o.replyTo, msg_type: o.type ?? "text" }),
    "work", "done",
  );
}
function ask(o: { ids: string[]; chat: string; ts: number; level: "reply" | "decide"; matter?: number | null; summary: string; domain?: string }) {
  const id = recordEvent({
    source: "feishu", ref: o.ids[0]!, ts: o.ts, kind: "ask", level: o.level, summary: o.summary,
    place: "虚拟同事甲", place_id: o.chat, actor: "虚拟同事甲", domain: o.domain ?? "work", matter_id: o.matter ?? null, msg_ids: o.ids,
  });
  for (const m of o.ids) run("UPDATE events SET msg_ids_json=? WHERE id=?", JSON.stringify(o.ids), id), run("UPDATE messages SET event_id=? WHERE id=?", id, m);
  return id;
}
const stateOf = (id: number) => one("SELECT state FROM events WHERE id=?", id)?.state;

test("case A: quoting the last of a DM burst closes the split sibling ask, not an older unrelated one", async () => {
  const { db } = await ambientHome("t161-burst-dm", CONF);
  try {
    const t0 = Date.now() - 60 * MIN;
    const m = openMatter({ title: "虚构测试环境", domain: "work", lane: "test" }).id;
    const other = openMatter({ title: "虚构预算", domain: "work", lane: "test" }).id;
    // earlier, a different thing; he answered something after it, so it is not part of this turn
    msg({ id: "om_old", chat: P2P, surface: "feishu:p2p", ts: t0 - 120 * MIN, text: "预算表发我一下" });
    const old = ask({ ids: ["om_old"], chat: P2P, ts: t0 - 120 * MIN, level: "reply", matter: other, summary: "要预算表" });
    msg({ id: "om_own0", chat: P2P, surface: "feishu:p2p", ts: t0 - 100 * MIN, text: "晚点", owner: true });
    // the burst, all within one minute: split by triage into a reply and a decide
    msg({ id: "om_b1", chat: P2P, surface: "feishu:p2p", ts: t0, text: "子账号" });
    msg({ id: "om_b2", chat: P2P, surface: "feishu:p2p", ts: t0 + 10_000, text: "抢机器" });
    msg({ id: "om_b3", chat: P2P, surface: "feishu:p2p", ts: t0 + 20_000, text: "让小乙去搞一下？" });
    const e1 = ask({ ids: ["om_b1", "om_b2"], chat: P2P, ts: t0 + 10_000, level: "reply", matter: m, summary: "子账号抢机器" });
    const e2 = ask({ ids: ["om_b3"], chat: P2P, ts: t0 + 20_000, level: "decide", matter: m, summary: "要不要让小乙去搞" });
    // ten minutes later he quotes the last message
    msg({ id: "om_own1", chat: P2P, surface: "feishu:p2p", ts: t0 + 10 * MIN, text: "可以", owner: true, replyTo: "om_b3" });
    const n = markReplied(P2P, t0 + 10 * MIN, "om_b3", { id: "om_own1" });
    assert.equal(n, 2);
    assert.equal(stateOf(e2), "done");
    assert.equal(stateOf(e1), "done", "the split sibling of the quoted message closes with it");
    assert.equal(stateOf(old), "open", "an older ask he talked past stays open");
  } finally { db.close(); }
});

test("case A: a burst sibling with no matter closes by the ±3 min window; outside it, it stays", async () => {
  const { db } = await ambientHome("t161-burst-window", CONF);
  try {
    const t0 = Date.now() - 60 * MIN;
    msg({ id: "om_w0", chat: P2P, surface: "feishu:p2p", ts: t0 - 10 * MIN, text: "周报呢" });
    const far = ask({ ids: ["om_w0"], chat: P2P, ts: t0 - 10 * MIN, level: "reply", summary: "要周报" });
    msg({ id: "om_w1", chat: P2P, surface: "feishu:p2p", ts: t0, text: "那个" });
    const near = ask({ ids: ["om_w1"], chat: P2P, ts: t0, level: "reply", summary: "那个" });
    msg({ id: "om_w2", chat: P2P, surface: "feishu:p2p", ts: t0 + MIN, text: "机器能借吗" });
    const quoted = ask({ ids: ["om_w2"], chat: P2P, ts: t0 + MIN, level: "reply", summary: "借机器" });
    markReplied(P2P, t0 + 5 * MIN, "om_w2", { id: "om_own_w" });
    assert.equal(stateOf(quoted), "done");
    assert.equal(stateOf(near), "done");
    assert.equal(stateOf(far), "open", "10 min earlier with no shared matter is a different ask");
  } finally { db.close(); }
});

test("case A: in a group a quote still closes only what it quotes", async () => {
  const { db } = await ambientHome("t161-burst-group", CONF);
  try {
    const t0 = Date.now() - 60 * MIN;
    const m = openMatter({ title: "虚构群事项", domain: "work", lane: "test" }).id;
    msg({ id: "om_g1", chat: GROUP, surface: "feishu:group", ts: t0, text: "接口文档谁写" });
    msg({ id: "om_g2", chat: GROUP, surface: "feishu:group", ts: t0 + 20_000, text: "测试排期能定吗" });
    const g1 = ask({ ids: ["om_g1"], chat: GROUP, ts: t0, level: "reply", matter: m, summary: "接口文档谁写" });
    const g2 = ask({ ids: ["om_g2"], chat: GROUP, ts: t0 + 20_000, level: "decide", matter: m, summary: "测试排期" });
    markReplied(GROUP, t0 + 5 * MIN, "om_g2", { id: "om_own_g" });
    assert.equal(stateOf(g2), "done");
    assert.equal(stateOf(g1), "open", "group topics are separate asks");
  } finally { db.close(); }
});

test("case A: a word of his between the two asks keeps them apart", async () => {
  const { db } = await ambientHome("t161-burst-between", CONF);
  try {
    const t0 = Date.now() - 60 * MIN;
    const m = openMatter({ title: "虚构事项丙", domain: "work", lane: "test" }).id;
    msg({ id: "om_x1", chat: P2P, surface: "feishu:p2p", ts: t0, text: "合同看了吗" });
    const x1 = ask({ ids: ["om_x1"], chat: P2P, ts: t0, level: "reply", matter: m, summary: "合同" });
    msg({ id: "om_xo", chat: P2P, surface: "feishu:p2p", ts: t0 + MIN, text: "在看", owner: true });
    msg({ id: "om_x2", chat: P2P, surface: "feishu:p2p", ts: t0 + 2 * MIN, text: "盖章谁去" });
    const x2 = ask({ ids: ["om_x2"], chat: P2P, ts: t0 + 2 * MIN, level: "decide", matter: m, summary: "盖章" });
    markReplied(P2P, t0 + 5 * MIN, "om_x2", { id: "om_own_x" });
    assert.equal(stateOf(x2), "done");
    assert.equal(stateOf(x1), "open");
  } finally { db.close(); }
});

test("case B: triage input shows what a line answers and non-text types; the system prompt filters asides and merges bursts", async () => {
  const { db } = await ambientHome("t161-prompt", CONF);
  try {
    const t0 = new Date("2026-06-01T17:37:00+08:00").getTime();
    msg({ id: "om_p1", chat: P2P, surface: "feishu:p2p", ts: t0, text: "最近好几条线一起推，累", owner: true });
    msg({ id: "om_p2", chat: P2P, surface: "feishu:p2p", ts: t0 + MIN, text: "除了我们俩 和小丙 还有谁", replyTo: "om_p1", name: "虚拟同事丁" });
    msg({ id: "om_p3", chat: P2P, surface: "feishu:p2p", ts: t0 + MIN + 5000, text: "[表情]", type: "sticker", name: "虚拟同事丁" });
    const rows = all("SELECT * FROM messages WHERE chat_id=? ORDER BY ts", P2P);
    const text = triageUserText(P2P, rows.slice(0, 1), rows.slice(1), OWNER);
    assert.match(text, /\[回复 \d{2}:\d{2}(:\d{2})? 测试用户（他本人）\] 除了我们俩/);
    assert.match(text, /〔表情包〕\[表情\]/);
    // the quoted message is found in the db when it is outside the window
    const alone = triageUserText(P2P, [], rows.slice(1, 2), OWNER);
    assert.match(alone, /\[回复 .*测试用户（他本人）\]/);
    const sys = triageSystem("");
    assert.match(sys, /情绪吐槽、玩笑、随口的反问/);
    assert.match(sys, /连发的几条碎片/);
  } finally { db.close(); }
});

function ctxOf(db: any, h: any, lane = "console:main", col: ToolCtx["col"] = "typed"): ToolCtx {
  return { db, h, run_id: "r_t161", lane, src: col === "typed" ? "owner@client" : "group:x", col, turn: { channel: "client", surface: "client", lane }, replies: 0 };
}

test("event_resolve drops a misfire with an undoable op and leaves a signal, an eval case and a live triage rule", async () => {
  const { db, h } = await ambientHome("t161-event-resolve", CONF);
  try {
    registerLedgerTools();
    const t0 = Date.now() - 30 * MIN;
    msg({ id: "om_r1", chat: P2P, surface: "feishu:p2p", ts: t0, text: "除了我们俩 和小丙 还有谁", name: "虚拟同事丁" });
    const ev = ask({ ids: ["om_r1"], chat: P2P, ts: t0, level: "reply", summary: "问人员名单" });
    const tool = toolNamed("event_resolve")!;
    assert.equal(toolsFor("others").some((t) => t.name === "event_resolve"), false);
    assert.equal(toolsFor("system").some((t) => t.name === "event_resolve"), false);
    assert.match(await callTool(tool, { event_ids: [ev], state: "dropped", why: "这是在闲聊" }, ctxOf(db, h, "feishu:group:x", "others")), /error:/);

    const out = await callTool(tool, { event_ids: [ev], state: "dropped", why: "这是在闲聊，不是需要跟进的事儿" }, ctxOf(db, h));
    assert.match(out, /改好了 1 条/);
    const op = Number(/操作 #(\d+)/.exec(out)![1]);
    assert.equal(stateOf(ev), "dropped");
    assert.equal(one("SELECT kind FROM matter_ops WHERE id=?", op)?.kind, "event");

    const sig = one("SELECT * FROM signals WHERE kind='owner_correction'");
    assert.equal(sig?.src, "owner");
    assert.equal(JSON.parse(sig!.value_json).verdict, "ignore");
    const c = one("SELECT * FROM eval_cases WHERE ref=?", `fix:e${ev}`);
    assert.equal(c?.kind, "triage");
    assert.equal(c?.expected, "ignore");
    assert.equal(c?.src, "owner@chat");
    const l = one("SELECT * FROM learned_items WHERE kind='triage_rule'");
    assert.equal(l?.status, "live");
    assert.match(String(l!.text), /不是要他跟进的事/);
    assert.match(triageSystem(""), /他纠正过的分拣/);

    // vetoed in the client → out of the prompt
    assert.equal(veto(db, Number(l!.id), { by: "owner@client", agentHome: h.agentHome }).ok, true);
    assert.doesNotMatch(triageSystem(""), /他纠正过的分拣/);

    // a plain "I already replied": closed, a signal, an already_replied case, no rule
    msg({ id: "om_r2", chat: P2P, surface: "feishu:p2p", ts: t0 + MIN, text: "子账号" });
    const ev2 = ask({ ids: ["om_r2"], chat: P2P, ts: t0 + MIN, level: "reply", summary: "子账号" });
    const out2 = await callTool(tool, { event_ids: [ev2], state: "done", why: "这个我回了呀" }, ctxOf(db, h));
    assert.match(out2, /done/);
    assert.equal(stateOf(ev2), "done");
    assert.equal(one("SELECT expected FROM eval_cases WHERE ref=?", `fix:e${ev2}`)?.expected, "already_replied");
    assert.equal(Number(one("SELECT COUNT(*) n FROM learned_items WHERE kind='triage_rule'")!.n), 1);

    // op_undo puts it back
    const op2 = Number(/操作 #(\d+)/.exec(out2)![1]);
    const u = await callTool(toolNamed("op_undo")!, { op_id: op2 }, ctxOf(db, h));
    assert.match(u, /撤销了操作/);
    assert.equal(stateOf(ev2), "open");
    assert.equal(one("SELECT 1 FROM eval_cases WHERE ref=?", `fix:e${ev2}`), undefined, "the withdrawn correction's case goes");
  } finally { db.close(); }
});

test("event_resolve outside a whole turn leaves personal events alone", async () => {
  const { db, h } = await ambientHome("t161-personal", CONF);
  try {
    registerLedgerTools();
    msg({ id: "om_pp", chat: P2P, surface: "feishu:p2p", ts: Date.now() - MIN, text: "体检约了吗" });
    const ev = ask({ ids: ["om_pp"], chat: P2P, ts: Date.now() - MIN, level: "reply", summary: "体检", domain: "personal" });
    const out = await callTool(toolNamed("event_resolve")!, { event_ids: [ev], state: "dropped", why: "不用管" }, ctxOf(db, h, "feishu:group:admin"));
    assert.match(out, /私事/);
    assert.equal(stateOf(ev), "open");
  } finally { db.close(); }
});

test("matter_update drops a misfiled matter with its events, learns from it, and op_undo takes both back", async () => {
  const { db, h } = await ambientHome("t161-matter-update", CONF);
  try {
    registerLedgerTools();
    const m = openMatter({ title: "人员名单确认", domain: "work", lane: "test" }).id;
    run("UPDATE matters SET status='active' WHERE id=?", m);
    msg({ id: "om_m1", chat: P2P, surface: "feishu:p2p", ts: Date.now() - 20 * MIN, text: "除了我们俩 还有谁", name: "虚拟同事丁" });
    const ev = ask({ ids: ["om_m1"], chat: P2P, ts: Date.now() - 20 * MIN, level: "reply", matter: m, summary: "人员名单" });
    const out = await callTool(toolNamed("matter_update")!, { action: "close", matter_id: m, status: "dropped", why: "这是在闲聊，不是需要跟进的事儿" }, ctxOf(db, h));
    assert.match(out, new RegExp(`事 #${m}.*dropped`));
    const op = Number(/操作 #(\d+)/.exec(out)![1]);
    assert.equal(one("SELECT status FROM matters WHERE id=?", m)?.status, "dropped");
    assert.equal(stateOf(ev), "dropped");
    assert.equal(one("SELECT expected FROM eval_cases WHERE ref=?", `fix:e${ev}`)?.expected, "ignore");
    const l = one("SELECT * FROM learned_items WHERE kind='triage_rule'");
    assert.match(String(l!.text), /人员名单确认/);
    assert.ok(JSON.parse(l!.src_json).includes(`matter_op:${op}`));

    const u = await callTool(toolNamed("op_undo")!, { op_id: op }, ctxOf(db, h));
    assert.match(u, /规则 1 条，样本 1 条/);
    assert.equal(one("SELECT status FROM matters WHERE id=?", m)?.status, "active");
    assert.equal(stateOf(ev), "open");
    assert.equal(one("SELECT status FROM learned_items WHERE id=?", l!.id)?.status, "vetoed");
    assert.doesNotMatch(triageSystem(""), /他纠正过的分拣/);
  } finally { db.close(); }
});
