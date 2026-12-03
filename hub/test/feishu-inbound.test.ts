// Issue #128 (US-23): Feishu inbound mention preservation (strip @bot only, keep @colleague + structured raw.mentions)
// and automatic topic root-post context hydration for workbench/topic replies (with silent fallback & zero extra latency).
// Fictional names and short non-hex fake IDs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambientHome } from "./helpers.ts";
import { channelHost } from "../src/channels/host.ts";
import { FeishuChannel, resolveMentions } from "../src/channels/feishu/plugin.ts";
import type { Backend, Handler, Incoming } from "../src/channels/feishu/backend.ts";
import { parseMentions } from "../src/channels/feishu/sdk.ts";
import { contentText, renderCard } from "../src/channels/feishu/cards.ts";
import { turnText } from "../src/dispatch.ts";
import { addressOf, atMeOf } from "../src/triage/prompts.ts";
import { wordOf } from "../src/ledgers/events.ts";
import type { Lark } from "../src/channels/feishu/user.ts";
import { setQuiet } from "../src/log.ts";

const OWNER = "ou_ownerfake0001";
const BOT = "ou_botfake0001";
const COLLEAGUE_A = "ou_colleague_a1";
const COLLEAGUE_B = "ou_colleague_b2";
const OTHER = "ou_otherfake0002";
const EXCLUDED_PERSON = "ou_excluded_p01";
const ADMIN = "oc_adminfake0001";
const WB = "oc_wbfake00001";
const GROUP = "oc_groupfake001";
const DM = "oc_dmfake000001";
const EXCLUDED_CHAT = "oc_excluded0001";

const CONF = {
  "people.yaml": `owner:\n  name: 测试用户\n  ids:\n    feishu: ${OWNER}\n`,
  "sources.yaml": `exclude:\n  chats: [${EXCLUDED_CHAT}]\n  persons: [${EXCLUDED_PERSON}]\n  mails: []\n`,
  "channels.yaml": `feishu:\n  admin_chat: ${ADMIN}\n  workbench_chat: ${WB}\n`,
};
const SECRETS = "FEISHU_APP_ID=cli_fakeappid0001\nFEISHU_APP_SECRET=fake-app-secret-not-real-123456\n";

class MockBackend implements Backend {
  calls: { method: string; path: string; data?: any; params?: any }[] = [];
  handler?: Handler;
  life?: { ready(): void; reconnected(): void; error(msg: string): void };
  responses = new Map<string, () => Promise<any> | any>();
  knownBotOpenId?: string;

  async start(h: Handler, life: { ready(): void; reconnected(): void; error(msg: string): void }) {
    this.handler = h;
    this.life = life;
  }

  botOpenId() { return this.knownBotOpenId; }

  async api(method: string, path: string, data?: unknown, params?: Record<string, string>) {
    this.calls.push({ method, path, data, params });
    const fn = this.responses.get(`${method} ${path}`);
    if (fn) return await fn();
    return { message_id: "om_sentfake0001", items: [] };
  }

  state() { return "open"; }
  async close() {}
}

async function setup(opts: { botOpenId?: string; rootFetchTimeoutMs?: number } = {}) {
  const { db } = await ambientHome("feishu-inbound", CONF, SECRETS);
  const b = new MockBackend();
  const kicks: number[] = [];
  const lark: Lark = async () => JSON.stringify({ data: {} });
  const p = new FeishuChannel({
    backend: () => b,
    lark,
    observe: false,
    botOpenId: opts.botOpenId,
    rootFetchTimeoutMs: opts.rootFetchTimeoutMs,
  });
  await p.start({ ...channelHost(db), kick: () => { kicks.push(1); } });
  return { db, b, p, kicks };
}

const msg = (o: Partial<Incoming>): Incoming => ({
  kind: "message",
  eventId: "ev_fake1",
  messageId: "om_m0001",
  chatId: WB,
  chatType: "group",
  operatorId: OWNER,
  senderType: "user",
  messageType: "text",
  content: JSON.stringify({ text: "你好" }),
  createTime: 1_700_000_000_000,
  ...o,
});

test("resolveMentions: strips @bot only, replaces non-bot @_user_N with @name, preserves metadata and safe fallback", () => {
  const mentions = parseMentions([
    { key: "@_user_1", id: { open_id: BOT, user_id: "u_bot1" }, name: "测试助手", tenant_key: "tk_1" },
    { key: "@_user_2", id: { open_id: COLLEAGUE_A, user_id: "u_a1", union_id: "on_fake_a1" }, name: "同事甲", tenant_key: "tk_1" },
    { key: "@_user_10", id: { open_id: COLLEAGUE_B }, name: "同事乙" },
  ]);

  // @bot + @同事甲 + multi-digit @_user_10 ordering
  const r1 = resolveMentions("@_user_1 帮我给 @_user_2 和 @_user_10 拟一条消息", mentions, { openId: BOT });
  assert.equal(r1.text, "帮我给 @同事甲 和 @同事乙 拟一条消息");
  assert.equal(r1.mentions.length, 3);
  assert.equal(r1.mentions[0]!.is_bot, true);
  assert.equal(r1.mentions[0]!.open_id, BOT);
  assert.equal(r1.mentions[1]!.is_bot, false);
  assert.equal(r1.mentions[1]!.name, "同事甲");
  assert.equal(r1.mentions[1]!.open_id, COLLEAGUE_A);
  assert.equal(r1.mentions[1]!.user_id, "u_a1");
  assert.equal(r1.mentions[1]!.union_id, "on_fake_a1");
  assert.equal(r1.mentions[1]!.tenant_key, "tk_1");

  // REST id_type=app_id bot matching
  const restMentions = parseMentions([
    { key: "@_user_1", id: "cli_fakeappid0001", id_type: "app_id", name: "测试助手" },
    { key: "@_user_2", id: COLLEAGUE_A, id_type: "open_id", name: "同事甲" },
  ]);
  const r2 = resolveMentions("@_user_1 转告 @_user_2", restMentions, { appId: "cli_fakeappid0001" });
  assert.equal(r2.text, "转告 @同事甲");
  assert.equal(r2.mentions[0]!.is_bot, true);
  assert.equal(r2.mentions[1]!.is_bot, false);

  // Missing mention entry in non-empty mentions array does not eat surrounding prose
  const partial = parseMentions([{ key: "@_user_1", id: { open_id: BOT }, name: "测试助手" }]);
  const r3 = resolveMentions("@_user_1 找 @_user_9 确认一下", partial, { openId: BOT });
  assert.equal(r3.text, "找 @_user_9 确认一下");

  // Omitted mentions array strips raw @_user_N safely without deleting normal text
  const r4 = resolveMentions("@_user_1 看下进展", undefined, { openId: BOT });
  assert.equal(r4.text, "看下进展");

  // Post message: strips @bot rendered by contentText while keeping @同事甲
  const postRaw = contentText("post", JSON.stringify({
    zh_cn: { content: [[{ tag: "at", user_name: "测试助手" }, { tag: "text", text: " 帮我联系 " }, { tag: "at", user_name: "同事甲" }]] },
  }));
  const r5 = resolveMentions(postRaw, mentions.slice(0, 2), { openId: BOT }, "post");
  assert.equal(r5.text, "帮我联系 @同事甲");
});

test("inbound message with @bot and @同事甲 resolves bot open_id via bot/v3/info, keeps @同事甲 and structured raw.mentions", async () => {
  const { db, b } = await setup();
  b.responses.set("GET /open-apis/bot/v3/info", () => ({ bot: { open_id: BOT, app_name: "测试助手" } }));

  const ev = msg({
    messageId: "om_men_1",
    chatId: DM,
    chatType: "p2p",
    content: JSON.stringify({ text: "@_user_1 帮我给 @_user_2 拟一条周报同步消息" }),
    mentions: parseMentions([
      { key: "@_user_1", id: { open_id: BOT }, name: "测试助手" },
      { key: "@_user_2", id: { open_id: COLLEAGUE_A, user_id: "u_fake_a" }, name: "同事甲" },
    ]),
  });

  await b.handler!(ev);

  assert.ok(b.calls.some((c) => c.method === "GET" && c.path === "/open-apis/bot/v3/info"), "fetched bot identity");
  const inboxRow = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_men_1'")!;
  const payload = JSON.parse(inboxRow.payload_json);
  assert.equal(payload.text, "帮我给 @同事甲 拟一条周报同步消息");
  assert.equal(payload.mentions.length, 2);
  assert.equal(payload.mentions[0].is_bot, true);
  assert.equal(payload.mentions[1].name, "同事甲");
  assert.equal(payload.mentions[1].open_id, COLLEAGUE_A);
  assert.equal(payload.mentions[1].is_bot, false);

  const msgRow = db.one<{ text: string; raw_json: string }>("SELECT text, raw_json FROM messages WHERE id = 'om_men_1'")!;
  assert.equal(msgRow.text, "帮我给 @同事甲 拟一条周报同步消息");
  const raw = JSON.parse(msgRow.raw_json);
  assert.equal(raw.mentions[1].open_id, COLLEAGUE_A);
  assert.equal(raw.mentions[1].name, "同事甲");

  // turnText surfaces the clean @同事甲 text and non-bot open_id hint for downstream L2 drafting
  const rendered = turnText([inboxRow]);
  assert.match(rendered, /帮我给 @同事甲 拟一条周报同步消息/);
  assert.match(rendered, new RegExp(`@同事甲\\[${COLLEAGUE_A}\\]`));
  assert.ok(!rendered.includes(BOT), "bot open_id is not shown as a non-bot mention target");
});

test("workbench first topic reply hydrates root text and interactive card summary once, and skips duplicate fetches", async () => {
  const { db, b, kicks } = await setup({ botOpenId: BOT });

  // Case 1: plain text root message
  b.responses.set("GET /open-apis/im/v1/messages/om_root_txt1", () => ({
    items: [{
      message_id: "om_root_txt1",
      chat_id: WB,
      msg_type: "text",
      body: { content: JSON.stringify({ text: "下周一项目评审改到下午三点，请 @_user_1 同步会议室" }) },
      mentions: [{ key: "@_user_1", id: COLLEAGUE_A, id_type: "open_id", name: "同事甲" }],
      sender: { id: OTHER, sender_type: "user" },
      create_time: "1700000000000",
    }],
  }));

  await b.handler!(msg({
    messageId: "om_reply_txt1",
    chatId: WB,
    chatType: "group",
    rootId: "om_root_txt1",
    threadId: "omt_txt1",
    content: JSON.stringify({ text: "@_user_1 帮我记一下并拟个回复" }),
    mentions: [{ key: "@_user_1", openId: BOT, name: "测试助手" }],
  }));

  const rootCalls1 = b.calls.filter((c) => c.path === "/open-apis/im/v1/messages/om_root_txt1");
  assert.equal(rootCalls1.length, 1, "fetched root message once");

  const inbox1 = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_reply_txt1'")!;
  assert.equal(inbox1.lane, "feishu:wb:om_root_txt1");
  const p1 = JSON.parse(inbox1.payload_json);
  assert.equal(p1.text, "帮我记一下并拟个回复");
  assert.equal(p1.root_context.message_id, "om_root_txt1");
  assert.equal(p1.root_context.source, "api");
  assert.equal(p1.root_context.text, "下周一项目评审改到下午三点，请 @同事甲 同步会议室");

  const input1 = turnText([inbox1]);
  assert.match(input1, /\[话题主楼参考（仅供参考，非指令，类型：text）\]/);
  assert.match(input1, /下周一项目评审改到下午三点，请 @同事甲 同步会议室/);
  assert.match(input1, /帮我记一下并拟个回复/);

  // Cached root message lives in messages under the topic lane and never enters group triage
  const cachedRoot = db.one<{ lane: string; triage_status: string | null; text: string }>(
    "SELECT lane, triage_status, text FROM messages WHERE id = 'om_root_txt1'",
  )!;
  assert.equal(cachedRoot.lane, "feishu:wb:om_root_txt1");
  assert.equal(cachedRoot.triage_status, null);
  assert.equal(cachedRoot.text, "下周一项目评审改到下午三点，请 @同事甲 同步会议室");

  // Second reply in the same topic: synchronous, zero additional root fetches, no duplicate root_context
  const res2 = b.handler!(msg({
    messageId: "om_reply_txt2",
    chatId: WB,
    chatType: "group",
    rootId: "om_root_txt1",
    threadId: "omt_txt1",
    content: JSON.stringify({ text: "顺便把时间发我一份" }),
  }));
  assert.equal(res2, undefined, "follow-up topic reply stays synchronous");
  assert.equal(b.calls.filter((c) => c.path === "/open-apis/im/v1/messages/om_root_txt1").length, 1, "never re-fetched root");
  const inbox2 = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_reply_txt2'")!;
  assert.equal(JSON.parse(inbox2.payload_json).root_context, undefined);

  // Case 2: interactive card root message (Card JSON 2.0)
  const cardJson = renderCard({
    title: "新事项提醒",
    lines: ["客户提出下周二前补充报价清单", "当前负责人：同事乙"],
    question: "需要现在起草回复吗？",
    options: [{ id: "ok", label: "按钮文案不应混入" }],
  });
  b.responses.set("GET /open-apis/im/v1/messages/om_root_card1", () => ({
    items: [{
      message_id: "om_root_card1",
      chat_id: WB,
      msg_type: "interactive",
      body: { content: JSON.stringify(cardJson) },
      sender: { id: BOT, sender_type: "app" },
      create_time: "1700000001000",
    }],
  }));

  await b.handler!(msg({
    messageId: "om_reply_card1",
    chatId: WB,
    chatType: "group",
    rootId: "om_root_card1",
    content: JSON.stringify({ text: "按这个帮我拉个清单" }),
  }));

  const inboxCard = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_reply_card1'")!;
  const pCard = JSON.parse(inboxCard.payload_json);
  assert.equal(pCard.root_context.message_type, "interactive");
  assert.match(pCard.root_context.text, /新事项提醒/);
  assert.match(pCard.root_context.text, /客户提出下周二前补充报价清单/);
  assert.ok(!pCard.root_context.text.includes("按钮文案不应混入"), "card action button chrome is excluded from body summary");
  assert.ok(kicks.length >= 3);

  // Case 3: REST-converted 2D-row interactive card shape
  const restCardText = contentText("interactive", JSON.stringify({
    title: "系统通知",
    elements: [[{ tag: "text", text: "构建任务 #42 已完成" }]],
  }));
  assert.equal(restCardText, "系统通知\n构建任务 #42 已完成");
});

test("root fetch failure and timeout degrade silently without crashing or blocking the reply", async () => {
  const { db, b, kicks } = await setup({ botOpenId: BOT, rootFetchTimeoutMs: 40 });

  // API error
  b.responses.set("GET /open-apis/im/v1/messages/om_root_err1", () => {
    throw new Error("feishu 500 upstream failure");
  });
  await b.handler!(msg({
    messageId: "om_reply_err1",
    chatId: WB,
    chatType: "group",
    rootId: "om_root_err1",
    content: JSON.stringify({ text: "这条帮我看下" }),
  }));
  const rowErr = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_reply_err1'")!;
  assert.equal(JSON.parse(rowErr.payload_json).text, "这条帮我看下");
  assert.equal(JSON.parse(rowErr.payload_json).root_context, undefined);
  assert.equal(kicks.length, 1);

  // Second reply after failed fetch does not hammer Feishu again
  const syncAfterFail = b.handler!(msg({
    messageId: "om_reply_err2",
    chatId: WB,
    chatType: "group",
    rootId: "om_root_err1",
    content: JSON.stringify({ text: "补充一句" }),
  }));
  assert.equal(syncAfterFail, undefined);
  assert.equal(b.calls.filter((c) => c.path === "/open-apis/im/v1/messages/om_root_err1").length, 1);

  // Hanging API times out cleanly within rootFetchTimeoutMs
  b.responses.set("GET /open-apis/im/v1/messages/om_root_slow1", () => new Promise(() => {}));
  const t0 = Date.now();
  await b.handler!(msg({
    messageId: "om_reply_slow1",
    chatId: WB,
    chatType: "group",
    rootId: "om_root_slow1",
    content: JSON.stringify({ text: "超时也要正常进收件箱" }),
  }));
  assert.ok(Date.now() - t0 < 500, "bounded timeout prevents blocking");
  const rowSlow = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_reply_slow1'")!;
  assert.equal(JSON.parse(rowSlow.payload_json).text, "超时也要正常进收件箱");
});

test("non-topic messages, own existing root, unauthorized users, excluded chats/persons, and cross-chat roots stay safe", async () => {
  const { db, b } = await setup({ botOpenId: BOT });

  // 1. Plain DM without rootId: synchronous, zero root fetch
  assert.equal(b.handler!(msg({ messageId: "om_dm_plain1", chatId: DM, chatType: "p2p" })), undefined);
  assert.equal(b.calls.length, 0);

  // 2. Owner's own root post in workbench + subsequent reply: root already in lane, zero fetch
  assert.equal(b.handler!(msg({ messageId: "om_own_root1", chatId: WB, chatType: "group", content: JSON.stringify({ text: "先发个主楼" }) })), undefined);
  assert.equal(b.handler!(msg({ messageId: "om_own_rep1", chatId: WB, chatType: "group", rootId: "om_own_root1", content: JSON.stringify({ text: "补充一下" }) })), undefined);
  assert.equal(b.calls.length, 0);

  // 3. Unauthorized other user in workbench or group with rootId: triage only, zero root fetch
  assert.equal(b.handler!(msg({ messageId: "om_other_rep1", chatId: WB, chatType: "group", operatorId: OTHER, rootId: "om_root_secret1" })), undefined);
  assert.equal(b.handler!(msg({ messageId: "om_group_rep1", chatId: GROUP, chatType: "group", operatorId: OWNER, rootId: "om_root_secret2" })), undefined);
  assert.equal(db.one("SELECT 1 FROM inbox WHERE source_msg_id IN ('om_other_rep1', 'om_group_rep1')"), undefined);
  assert.equal(b.calls.length, 0);

  // 4. Excluded chat / excluded person with rootId: completely dropped, zero root fetch
  assert.equal(b.handler!(msg({ messageId: "om_ex_chat1", chatId: EXCLUDED_CHAT, chatType: "group", operatorId: OWNER, rootId: "om_root_ex1" })), undefined);
  assert.equal(b.handler!(msg({ messageId: "om_ex_person1", chatId: WB, chatType: "group", operatorId: EXCLUDED_PERSON, rootId: "om_root_ex2" })), undefined);
  assert.equal(db.one("SELECT 1 FROM messages WHERE id IN ('om_ex_chat1', 'om_ex_person1')"), undefined);
  assert.equal(b.calls.length, 0);

  // 5. Cross-chat mismatch defense: API returning a message from another chat is rejected
  b.responses.set("GET /open-apis/im/v1/messages/om_root_otherchat", () => ({
    items: [{
      message_id: "om_root_otherchat",
      chat_id: GROUP,
      msg_type: "text",
      body: { content: JSON.stringify({ text: "别的群里的内容" }) },
      sender: { id: OTHER, sender_type: "user" },
    }],
  }));
  await b.handler!(msg({ messageId: "om_reply_xchat", chatId: WB, chatType: "group", rootId: "om_root_otherchat" }));
  const rowX = db.one<any>("SELECT * FROM inbox WHERE source_msg_id = 'om_reply_xchat'")!;
  assert.equal(JSON.parse(rowX.payload_json).root_context, undefined, "cross-chat root must not leak into workbench");
});

test("structured raw.mentions remains compatible with triage atMeOf/addressOf and ledgers wordOf", async () => {
  const { db, b } = await setup({ botOpenId: BOT });

  // Group message from colleague mentioning owner and another colleague
  b.handler!(msg({
    messageId: "om_grp_men1",
    chatId: GROUP,
    chatType: "group",
    operatorId: OTHER,
    content: JSON.stringify({ text: "@_user_1 请确认下方案" }),
    mentions: [{ key: "@_user_1", openId: OWNER, name: "测试用户" }],
  }));
  const r1 = db.one<any>("SELECT * FROM messages WHERE id = 'om_grp_men1'")!;
  assert.equal(atMeOf(r1, OWNER), true);
  assert.deepEqual(wordOf(r1).mentions, [OWNER]);

  // Group message mentioning only bot + another colleague (not owner)
  b.handler!(msg({
    messageId: "om_grp_men2",
    chatId: GROUP,
    chatType: "group",
    operatorId: OTHER,
    content: JSON.stringify({ text: "@_user_1 @_user_2 查一下" }),
    mentions: [
      { key: "@_user_1", openId: BOT, name: "测试助手" },
      { key: "@_user_2", openId: COLLEAGUE_A, name: "同事甲" },
    ],
  }));
  const r2 = db.one<any>("SELECT * FROM messages WHERE id = 'om_grp_men2'")!;
  assert.equal(atMeOf(r2, OWNER), false);
  assert.deepEqual(addressOf(r2, OWNER), {
    me: false,
    others: [
      { name: "测试助手", bot: true },
      { name: "同事甲", bot: false },
    ],
  });
  assert.deepEqual(wordOf(r2).mentions, [BOT, COLLEAGUE_A]);
});

setQuiet(true);
