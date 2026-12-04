// Approvals (§底3.2, §底3.3; 03 approvals): only I decide, the first decision wins, a send goes out exactly as approved
// and once, cards go to admin outlets that can show them, expiry and invalidation. Fictional ids only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeChannel, OWNER_FEISHU, w1dHome } from "./w1d-helpers.ts";
import { openDb } from "../src/db/db.ts";
import { registerChannel, unregisterChannel } from "../src/channels/registry.ts";
import { decide, draftProblem, invalidateForOwnerMessage, submitApproval, supersede, sweepApprovals } from "../src/approvals.ts";

async function setup() {
  const h = await w1dHome("approvals");
  const db = openDb(h.db);
  const feishu = fakeChannel("feishu");
  registerChannel(feishu);
  db.run("INSERT INTO devices(id, role, name, public_key, created_at) VALUES ('dev_fake1', 'client', 'phone', ?, ?), ('node_fake1', 'node', 'mac', ?, ?)",
    Buffer.alloc(32, 1), Date.now(), Buffer.alloc(32, 2), Date.now());
  return { db, done: () => { unregisterChannel("feishu"); db.close(); } };
}
const sendSpec = { kind: "send" as const, title: "发给 oc_fakechat01", draft: "周五见", channel: "feishu", target: { chat: "oc_fakechat01" }, origin_lane: "client:main", trigger: { chat: "oc_fakechat01", msg_id: "om_trigger1", ts: 1000 } };

test("a card goes to the admin outlets that show cards, never as a client row", async () => {
  const { db, done } = await setup();
  const id = submitApproval(db, sendSpec);
  const rows = db.all<{ channel: string; kind: string; payload: string; idem_key: string }>("SELECT channel, kind, payload, idem_key FROM outbox");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.channel, "feishu");
  assert.equal(rows[0]!.kind, "card");
  assert.equal(rows[0]!.idem_key, `approval:${id}:card:feishu:chat:admin`);
  const card = JSON.parse(rows[0]!.payload);
  assert.equal(card.approval_id, id);
  assert.ok(card.lines.includes("周五见"));
  assert.equal(card.question, "原样发出去吗？");
  done();
});

// a triage draft as main.ts sendApproval files it (fictional chat, people and link)
const triageSpec = (draft: string, msgId = "om_trigger2") => ({
  kind: "send" as const, title: "回复 · 虚构项目群", draft, requester: "分拣起草", run_id: "d_fake1", channel: "feishu", as_identity: "user" as const,
  origin_lane: "triage", target: { channel: "feishu", chat_id: "oc_fakechat01", message_id: msgId, in_thread: false, surface: "feishu:group" },
  context: { chat_name: "虚构项目群", sender_name: "张三", trigger_text: "装卸船系统的方案周五能给吗？", in_thread: false, link: `https://example.invalid/msg/${msgId}`,
    context_text: "12-02 10:00 李四：图纸已经发了\n12-02 10:05 王五：报价还在算\n12-02 10:10 李四：等张三确认\n12-02 10:20 王五：收到" },
  checks: { hits: [] as string[] }, trigger: { chat: "oc_fakechat01", msg_id: msgId, ts: 2000 },
});

test("a triage send card has three parts: context (words, recent lines, link), the draft, what follows (#105)", async () => {
  const { db, done } = await setup();
  const id = submitApproval(db, triageSpec("周五下午给到"));
  const card = JSON.parse(db.one<{ payload: string }>("SELECT payload FROM outbox WHERE kind = 'card'")!.payload);
  assert.equal(card.kind, "send");
  const text = card.lines.join("\n");
  const at = (s: string) => text.indexOf(s);
  assert.ok(at("【上下文】") >= 0 && at("【上下文】") < at("【准备回啥】") && at("【准备回啥】") < at("【回完做啥】"), text);
  assert.match(text, /来源：群「虚构项目群」 · 张三/);
  assert.match(text, /原话：装卸船系统的方案周五能给吗？/);
  assert.match(text, /王五：收到/);
  assert.doesNotMatch(text, /图纸已经发了/, "only the last three lines of context");
  assert.match(text, /原消息：https:\/\/example\.invalid\/msg\/om_trigger2/);
  assert.match(text, /发到：群「虚构项目群」（用我的身份）/);
  assert.ok(card.lines.includes("周五下午给到"), "the draft is its own line, exactly");
  assert.match(text, /【回完做啥】\n批了：用你的身份回到原处，这条「要你回」随之关闭/);
  assert.match(text, /前没批：不发，这张卡作废/);
  assert.deepEqual(card.options.map((o: { id: string }) => o.id), ["approve", "reject"]);
  // the push line says who said what and what's drafted, not just the title
  const push = db.one<{ text: string }>("SELECT text FROM push_queue WHERE ref = ?", `approval:${id}`)!.text;
  assert.match(push, /^等你过目：回复 · 虚构项目群\n张三：装卸船系统的方案周五能给吗？\n拟回：周五下午给到\n原消息：https:\/\/example\.invalid/);

  // work matter appears in 【回完做啥】; personal matter is never named on a shared card (§读5.1)
  const workMatterId = Number(db.run("INSERT INTO matters(title, domain, status, opened_at) VALUES ('虚构项目推进', 'work', 'open', 1000)").lastInsertRowid);
  const workEventId = Number(db.run("INSERT INTO events(ts, source, ref, kind, level, summary, domain, matter_id, state) VALUES (2000, 'feishu', 'om_trigger_work', 'ask', 'reply', '问方案', 'work', ?, 'open')", workMatterId).lastInsertRowid);
  db.run("INSERT INTO messages(id, surface, chat_id, sender_kind, ts, text, event_id) VALUES ('om_trigger_work', 'feishu:group', 'oc_fakechat01', 'other', 2000, '周五能给吗', ?)", workEventId);
  const idWork = submitApproval(db, triageSpec("周五下午给到", "om_trigger_work"));
  const workCard = JSON.parse(db.one<{ payload: string }>("SELECT payload FROM outbox WHERE idem_key = ?", `approval:${idWork}:card:feishu:chat:admin`)!.payload);
  assert.match(workCard.lines.join("\n"), /继续挂在「虚构项目推进」上跟踪/);

  const privMatterId = Number(db.run("INSERT INTO matters(title, domain, status, opened_at) VALUES ('私人体检跟进', 'personal', 'open', 1000)").lastInsertRowid);
  const privEventId = Number(db.run("INSERT INTO events(ts, source, ref, kind, level, summary, domain, matter_id, state) VALUES (2001, 'feishu', 'om_trigger_priv', 'ask', 'reply', '问事', 'personal', ?, 'open')", privMatterId).lastInsertRowid);
  db.run("INSERT INTO messages(id, surface, chat_id, sender_kind, ts, text, event_id) VALUES ('om_trigger_priv', 'feishu:group', 'oc_fakechat01', 'other', 2001, '问事', ?)", privEventId);
  const idPriv = submitApproval(db, triageSpec("好的", "om_trigger_priv"));
  const privCard = JSON.parse(db.one<{ payload: string }>("SELECT payload FROM outbox WHERE idem_key = ?", `approval:${idPriv}:card:feishu:chat:admin`)!.payload);
  assert.doesNotMatch(privCard.lines.join("\n"), /私人体检跟进/);
  done();
});

test("an intercept/refusal notice or empty draft never becomes a send card: a reminder with context instead (#105)", async () => {
  for (const bad of [
    "这一轮有操作被 UnTread 安全边界拦截（MCP Tool kb_search），因此未继续生成。如需改文件或跑命令，请让我通过 UnTread 的节点任务或受控工具来办。",
    "这一轮有操作没放行：MCP Tool kb_search（只有用户亲手发的一轮能用原生工具）。模型没再接着说。想继续的话，换个做法跟我说一声；要放行的，在审批卡上选「允许本次」或「本会话允许」后再说一次。",
    "拒绝：这条命令或路径碰到了 secrets.env（密钥和凭证谁都不给碰，§底3.8 硬红线）。换个不碰它的做法。",
    "Antigravity 本轮未返回文本内容，请重试",
    "   ",
    "error: tool kb_search is not available in this turn",
  ]) {
    const { db, done } = await setup();
    const id = submitApproval(db, triageSpec(bad));
    const a = db.one<{ kind: string; draft: string | null; as_identity: string | null; title: string; context_json: string }>("SELECT * FROM approvals WHERE id = ?", id)!;
    assert.equal(a.kind, "glance", bad);
    assert.equal(a.draft, null);
    assert.equal(a.as_identity, null);
    assert.match(a.title, /^要你自己回 · 虚构项目群$/);
    assert.ok(JSON.parse(a.context_json).not_drafted);
    const card = JSON.parse(db.one<{ payload: string }>("SELECT payload FROM outbox WHERE kind = 'card'")!.payload);
    const text = card.lines.join("\n");
    assert.doesNotMatch(text, /安全边界|有操作没放行|拒绝：这条命令|未返回文本内容|error:/);
    assert.match(text, /【上下文】[\s\S]*原消息：https:\/\/example\.invalid[\s\S]*【准备回啥】这次没有稿[\s\S]*【回完做啥】/);
    assert.deepEqual(card.options.map((o: { id: string }) => o.id), ["ok"]);
    // approving it sends nothing
    const r = decide(db, id, { decision: "approve", by: { kind: "device", device_id: "dev_fake1" }, answer: { option_id: "ok" } });
    assert.ok(r.ok);
    assert.equal(db.one<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'text'")!.n, 0);
    assert.doesNotMatch(db.one<{ text: string }>("SELECT text FROM push_queue WHERE ref = ?", `approval:${id}`)!.text, /安全边界|有操作没放行|拒绝：这条命令|等你过目/);
    done();
  }
});

test("draftProblem: real replies pass, empty and old/new system refusal/error texts don't", () => {
  assert.equal(draftProblem("好的，周五给"), undefined);
  assert.equal(draftProblem("我看了，error 处理那块周五前改好"), undefined, "a word in the middle is not a system text");
  assert.equal(draftProblem("码头那边今天还没放行，我再催一下"), undefined, "domain wording about release/clearance must pass");
  assert.equal(draftProblem("拒绝：这个报价太高，我们先不签"), undefined, "normal refusal reply must pass");
  assert.equal(draftProblem("这一轮先这样，明天再对齐"), undefined, "normal phrasing with 这一轮 must pass");
  assert.ok(draftProblem(""));
  assert.ok(draftProblem(null));
  assert.ok(draftProblem("这一轮有操作被 UnTread 安全边界拦截（kb_search）"));
  assert.ok(draftProblem("这一轮有操作没放行：rm -rf /tmp/demo（我在卡上拒绝了）。模型没再接着说。"));
  assert.ok(draftProblem("拒绝：这条命令或路径碰到了 $UT_HOME/config（主自己的数据不给工具改）"));
  assert.ok(draftProblem("拒绝：只读排查 UnTread 自己的目录时，要点名具体文件或子目录"));
  assert.ok(draftProblem("只有用户亲手发的一轮能用原生工具"));
  assert.ok(draftProblem("他人会话与外部群起草不可使用原生工具"));
  assert.ok(draftProblem("Antigravity 本轮未返回文本内容，请重试"));
  assert.ok(draftProblem("Antigravity (agy acp) 启动失败：ENOENT"));
  assert.ok(draftProblem("agy acp 停止：refusal"));
  assert.ok(draftProblem("这一轮出错了：timeout"));
  assert.ok(draftProblem("（这一轮出错了：timeout）"));
  assert.ok(draftProblem("（已停下）"));
  assert.ok(draftProblem("（已分条发出）"));
});

test("only I decide: a node, a stranger on the channel, a removed device are refused", async () => {
  const { db, done } = await setup();
  const id = submitApproval(db, sendSpec);
  assert.equal(decide(db, id, { decision: "approve", by: { kind: "device", device_id: "node_fake1", role: "node" } }).ok, false);
  assert.equal(decide(db, id, { decision: "approve", by: { kind: "device", device_id: "node_fake1" } }).ok, false, "a node id without role is still a node");
  assert.equal(decide(db, id, { decision: "approve", by: { kind: "channel", channel: "feishu", operator: "ou_someoneelse" } }).ok, false);
  assert.equal(decide(db, id, { decision: "approve", by: { kind: "code", reason: "auto" } }).ok, false, "code never approves");
  db.run("UPDATE devices SET removed_at = ? WHERE id = 'dev_fake1'", Date.now());
  assert.equal(decide(db, id, { decision: "approve", by: { kind: "device", device_id: "dev_fake1" } }).ok, false);
  assert.equal(db.one<{ s: string }>("SELECT status AS s FROM approvals WHERE id = ?", id)!.s, "pending");
  done();
});

test("approve a send: one outbox row with the approved text, once; the first decision wins", async () => {
  const { db, done } = await setup();
  const id = submitApproval(db, sendSpec);
  const r = decide(db, id, { decision: "approve", by: { kind: "channel", channel: "feishu", operator: OWNER_FEISHU }, final_text: "周五下午见", draft_version: 1 });
  assert.ok(r.ok && r.outbox_id, JSON.stringify(r));
  const ob = db.one<{ payload: string; idem_key: string; channel: string; approval_id: number; kind: string }>("SELECT * FROM outbox WHERE id = ?", r.outbox_id!)!;
  assert.deepEqual([ob.payload, ob.idem_key, ob.channel, ob.approval_id, ob.kind], ["周五下午见", `approval:${id}`, "feishu", id, "text"]);
  const again = decide(db, id, { decision: "reject", by: { kind: "device", device_id: "dev_fake1" } });
  assert.equal(again.ok, false);
  assert.equal(db.one<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'text'")!.n, 1);
  assert.equal(db.one<{ d: string }>("SELECT decided_by AS d FROM approvals WHERE id = ?", id)!.d, "feishu");
  done();
});

test("stale draft_version is refused; reject sends nothing", async () => {
  const { db, done } = await setup();
  const id = submitApproval(db, sendSpec);
  db.run("UPDATE approvals SET draft_version = 2 WHERE id = ?", id);
  const stale = decide(db, id, { decision: "approve", by: { kind: "device", device_id: "cli" }, draft_version: 1 });
  assert.equal(stale.ok, false);
  const no = decide(db, id, { decision: "reject", by: { kind: "device", device_id: "dev_fake1" }, draft_version: 2 });
  assert.ok(no.ok && no.status === "rejected");
  assert.equal(db.one<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'text'")!.n, 0);
  done();
});

test("a plan decision comes back to its lane as an approval event", async () => {
  const { db, done } = await setup();
  const id = submitApproval(db, { kind: "plan", title: "整理 journal", origin_lane: "client:main" });
  decide(db, id, { decision: "approve", by: { kind: "device", device_id: "cli" }, note: "可以" });
  const ev = db.one<{ kind: string; source_msg_id: string; payload_json: string }>("SELECT kind, source_msg_id, payload_json FROM inbox WHERE lane = 'client:main'")!;
  assert.equal(ev.kind, "approval");
  assert.equal(ev.source_msg_id, `${id}:approve`);
  assert.match(JSON.parse(ev.payload_json).text, /批了：可以/);
  done();
});

test("expiry, supersede, and my reply in the trigger chat invalidate pending cards", async () => {
  const { db, done } = await setup();
  const a = submitApproval(db, sendSpec);
  db.run("UPDATE approvals SET expires_at = ? WHERE id = ?", Date.now() - 1, a);
  // glance/ask never expire
  const g = submitApproval(db, { kind: "glance", title: "看一眼" });
  assert.equal(db.one<{ e: number | null }>("SELECT expires_at AS e FROM approvals WHERE id = ?", g)!.e, null);
  assert.equal(sweepApprovals(db), 1);
  assert.equal(decide(db, a, { decision: "approve", by: { kind: "device", device_id: "cli" } }).ok, false);
  const b = submitApproval(db, sendSpec), c = submitApproval(db, sendSpec);
  supersede(db, b, c);
  assert.equal(db.one<{ s: string; by: number }>("SELECT status AS s, superseded_by AS by FROM approvals WHERE id = ?", b)!.s, "superseded");
  assert.equal(invalidateForOwnerMessage(db, { chat: "oc_fakechat01", after_ts: 2000 }), 1);
  assert.equal(db.one<{ s: string }>("SELECT status AS s FROM approvals WHERE id = ?", c)!.s, "invalidated");
  // a card that went out is re-rendered with its new state (replace target)
  const d = submitApproval(db, sendSpec);
  db.run("UPDATE approvals SET cards_json = ? WHERE id = ?", JSON.stringify([{ channel: "feishu", chat: "oc_admin", msg_id: "om_card1" }]), d);
  invalidateForOwnerMessage(db, { trigger_msg_id: "om_trigger1" });
  const re = db.one<{ target_json: string; payload: string }>("SELECT target_json, payload FROM outbox WHERE idem_key = ?", `approval:${d}:card:invalidated:om_card1`)!;
  assert.equal(JSON.parse(re.target_json).replace, "om_card1");
  assert.equal(JSON.parse(re.payload).status, "invalidated");
  done();
});

test("a secret in a draft: the card, approvals.draft and the sent text are the same redacted text", async () => {
  const { db, done } = await setup();
  const { FAKE_KEY } = await import("./fake-llm.ts");
  const { cardOf } = await import("../src/approvals.ts");
  const id = submitApproval(db, { ...sendSpec, draft: `钥匙是 ${FAKE_KEY}，别外传` });
  const row = db.one<{ draft: string }>("SELECT * FROM approvals WHERE id = ?", id)!;
  assert.ok(!row.draft.includes(FAKE_KEY));
  assert.match(row.draft, /\[已打码\]/);
  assert.ok(cardOf(db.one("SELECT * FROM approvals WHERE id = ?", id)!).lines.includes(row.draft), "the card shows exactly the stored draft");
  const d = decide(db, id, { decision: "approve", by: { kind: "device", device_id: "dev_fake1" } });
  assert.ok(d.ok && d.outbox_id);
  assert.equal(db.one<{ p: string }>("SELECT payload AS p FROM outbox WHERE id = ?", d.ok ? d.outbox_id! : 0)!.p, row.draft, "what goes out is what I saw");
  // an edited final text and any text row written straight to the outbox are redacted too
  const id2 = submitApproval(db, { ...sendSpec, trigger: { ...sendSpec.trigger, msg_id: "om_trigger2" } });
  const d2 = decide(db, id2, { decision: "approve", by: { kind: "device", device_id: "dev_fake1" }, final_text: `改成：${FAKE_KEY}` });
  assert.equal(db.one<{ p: string }>("SELECT payload AS p FROM outbox WHERE id = ?", d2.ok ? d2.outbox_id! : 0)!.p, "改成：[已打码]");
  done();
});

test("send approval humanizes raw Feishu chat IDs into group/DM names across title, card, and push text", async () => {
  const { db, done } = await setup();
  const { cardOf } = await import("../src/approvals.ts");
  db.run("INSERT INTO chats(chat_id, name, external, muted, chat_mode, seen_at) VALUES ('oc_fakegrp9001', '虚构项目群甲', 0, 0, 'group', 1000)");
  db.run("INSERT INTO chats(chat_id, name, external, muted, chat_mode, seen_at) VALUES ('oc_fakep2p9002', '虚构同事乙', 0, 0, 'p2p', 1000)");

  // 1. Group chat ID resolves to human group name everywhere while target_json keeps the real chat_id
  const gId = submitApproval(db, {
    kind: "send", title: "发给 oc_fakegrp9001", draft: "同步一下方案进展", channel: "feishu", as_identity: "user",
    target: { chat: "oc_fakegrp9001", to: "oc_fakegrp9001", surface: "feishu:send" }, origin_lane: "feishu:dm:owner",
  });
  const gRow = db.one<Record<string, any>>("SELECT * FROM approvals WHERE id = ?", gId)!;
  const gPush = db.one<{ text: string }>("SELECT text FROM push_queue WHERE ref = ?", `approval:${gId}`)!.text;
  const gCard = cardOf(gRow);
  assert.equal(gRow.title, "发到群「虚构项目群甲」");
  assert.match(gPush, /^等你过目：发到群「虚构项目群甲」/);
  assert.equal(gPush.includes("oc_fakegrp9001"), false);
  assert.ok(gCard.lines.some((l) => l.includes("群「虚构项目群甲」") && !l.includes("oc_fakegrp9001")));
  assert.equal(JSON.parse(gRow.target_json).chat, "oc_fakegrp9001");

  // 2. P2P chat ID resolves to 私聊「人名」 instead of 群「...」
  const pId = submitApproval(db, {
    kind: "send", title: "发给 oc_fakep2p9002", draft: "核对一下分工", channel: "feishu", as_identity: "user",
    target: { chat: "oc_fakep2p9002", to: "oc_fakep2p9002", surface: "feishu:send" }, origin_lane: "feishu:dm:owner",
  });
  const pRow = db.one<Record<string, any>>("SELECT * FROM approvals WHERE id = ?", pId)!;
  const pPush = db.one<{ text: string }>("SELECT text FROM push_queue WHERE ref = ?", `approval:${pId}`)!.text;
  const pCard = cardOf(pRow);
  assert.equal(pRow.title, "发给 虚构同事乙（私聊）");
  assert.match(pPush, /^等你过目：发给 虚构同事乙（私聊）/);
  assert.ok(pCard.lines.some((l) => l.includes("私聊「虚构同事乙」")));

  // 3. Uncataloged raw chat ID never leaks raw `oc_...` into title, card, or push text
  const uId = submitApproval(db, {
    kind: "send", title: "发给 oc_fakeunknown99", draft: "测试草稿", channel: "feishu",
    target: { chat: "oc_fakeunknown99", to: "oc_fakeunknown99", surface: "feishu:send" }, origin_lane: "feishu:dm:owner",
  });
  const uRow = db.one<Record<string, any>>("SELECT * FROM approvals WHERE id = ?", uId)!;
  const uPush = db.one<{ text: string }>("SELECT text FROM push_queue WHERE ref = ?", `approval:${uId}`)!.text;
  const uCard = cardOf(uRow);
  assert.equal(uRow.title.includes("oc_fakeunknown99"), false);
  assert.equal(uPush.includes("oc_fakeunknown99"), false);
  assert.equal(uCard.lines.join("\n").includes("oc_fakeunknown99"), false);
  assert.equal(JSON.parse(uRow.target_json).chat, "oc_fakeunknown99");
  done();
});
