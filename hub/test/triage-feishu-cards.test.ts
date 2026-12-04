// #164: Feishu Card JSON 2.0 triage notice cards, `k: "notice"` callbacks (draft / done / drop + learning loop + owner guard),
// send approval card rich layout (`[发送]` `[改一改]` `[不用回]` `[打开原对话]`), and outlet routing with plain-text fallback.
// Fictional IDs, names, chats, and URLs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambientHome } from "./helpers.ts";
import { all, one, run } from "../src/db/ambient.ts";
import { buildNoticeBatch, noticeText, triageSystem } from "../src/triage/prompts.ts";
import { Triage, type SendApproval } from "../src/triage/triage.ts";
import { renderSendApprovalCard, triageNoticeCard } from "../src/channels/feishu/cards.ts";
import { loadNoticeCardState, onNoticeClick, saveNoticeCardState } from "../src/channels/feishu/actions.ts";
import { cardRows } from "../src/channels/card-rows.ts";
import { FeishuChannel } from "../src/channels/feishu/plugin.ts";
import type { Backend, Handler, Incoming } from "../src/channels/feishu/backend.ts";
import { channelHost } from "../src/channels/host.ts";
import { registerChannel, unregisterChannel } from "../src/channels/registry.ts";
import { cardOf, submitApproval } from "../src/approvals.ts";
import { deliverTriageNotice } from "../src/main.ts";
import { setQuiet } from "../src/log.ts";

setQuiet(true);

const OWNER = "ou_ownerfake1641";
const OTHER = "ou_otherfake1642";
const ADMIN = "oc_adminfake1641";
const GROUP = "oc_groupfake1641";
const P2P = "oc_p2pfake164001";
const CONF = {
  "people.yaml": `owner:\n  name: 测试者\n  ids:\n    feishu: ${OWNER}\n`,
  "channels.yaml": `feishu:\n  admin_chat: ${ADMIN}\n  mode: live\noutlets:\n  admin:\n    - client\n    - feishu:chat:admin\n`,
  "gate.yaml": "attention:\n  wait_minutes: 0\n  escalate_wait_minutes: 0\n",
};
const SECRETS = "FEISHU_APP_ID=cli_fakeappid1641\nFEISHU_APP_SECRET=fake-app-secret-not-real-164164\n";

class FakeBackend implements Backend {
  calls: { method: string; path: string; data?: any; params?: any }[] = [];
  handler?: Handler;
  async start(h: Handler) { this.handler = h; }
  async api(method: string, path: string, data?: unknown, params?: Record<string, string>) {
    this.calls.push({ method, path, data, params });
    return { message_id: `om_cardfake_${this.calls.length}`, items: [] };
  }
  state() { return "open"; }
  async close() {}
}

function collectButtons(node: unknown, out: any[] = []): any[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectButtons(item, out);
    return out;
  }
  const o = node as Record<string, any>;
  if (o.tag === "button") out.push(o);
  for (const v of Object.values(o)) collectButtons(v, out);
  return out;
}

function seedEventMsg(o: {
  msgId: string;
  surface: string;
  chatId: string;
  chatName: string;
  senderName: string;
  text: string;
  level: string;
  kind?: string;
  summary: string;
  matterId?: number | null;
  topic?: string | null;
  link?: string;
  ts?: number;
}) {
  const ts = o.ts ?? Date.now() - 60_000;
  const source = o.surface.startsWith("source:") ? o.surface.slice(7) : "feishu";
  const evId = Number(run(
    `INSERT INTO events(ts, source, ref, place, place_id, actor, kind, level, summary, link, domain, matter_id, topic, state, msg_ids_json, created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ts, source, o.msgId, o.chatName, o.chatId, o.senderName, o.kind ?? "ask", o.level, o.summary,
    o.link ?? null, "work", o.matterId ?? null, o.topic ?? null,
    o.level === "fyi" ? "seen" : "open", JSON.stringify([o.msgId]), ts,
  ).lastInsertRowid);
  run(
    `INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, raw_json, domain, triage_status, triage_action, event_id)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    o.msgId, o.surface, o.chatId, OTHER, "other", ts, o.text,
    JSON.stringify({ chat_name: o.chatName, sender_name: o.senderName, link: o.link }),
    "work", "done", "notify", evId,
  );
  return { evId, msgRow: one("SELECT * FROM messages WHERE id=?", o.msgId)! };
}

test("triageNoticeCard renders JSON 2.0 header priority colors, tags, matter blocks, quotes, hr dividers, open_url, and hides personal matter titles", async () => {
  await ambientHome("notice-card-render", CONF);
  const workMatterId = Number(run("INSERT INTO matters(title, domain, status, opened_at) VALUES('虚拟对外方案评审', 'work', 'open', 1000)").lastInsertRowid);
  const privMatterId = Number(run("INSERT INTO matters(title, domain, status, opened_at) VALUES('私人健康复查', 'personal', 'open', 1000)").lastInsertRowid);

  const a = seedEventMsg({
    msgId: "om_nc_0001", surface: "feishu:p2p", chatId: P2P, chatName: "虚拟同事甲", senderName: "虚拟同事甲",
    text: "对外名片上的头衔写项目负责人还是架构负责人？", level: "decide", kind: "ask",
    summary: "询问对外头衔怎么写", matterId: workMatterId, link: "https://applink.feishu.cn/client/message/open?id=om_nc_0001",
    ts: 1_764_842_280_000,
  });
  const b = seedEventMsg({
    msgId: "om_nc_0002", surface: "feishu:group", chatId: GROUP, chatName: "虚拟研发群", senderName: "虚拟同事乙",
    text: "接口字段已更新，麻烦确认", level: "reply", kind: "ask",
    summary: "同步接口变更待确认", matterId: privMatterId, link: "javascript:alert(1)",
    ts: 1_764_842_340_000,
  });
  const c = seedEventMsg({
    msgId: "om_nc_0003", surface: "source:mail", chatId: "mail:m1", chatName: "收件箱", senderName: "外部发件人",
    text: "下周例会改期到周三下午", level: "watch", kind: "info",
    summary: "例会改期通知", topic: "周会安排", link: "https://example.invalid/mail/1",
    ts: 1_764_842_400_000,
  });

  const batch = buildNoticeBatch([a.msgRow, b.msgRow, c.msgRow]);
  const batchId = saveNoticeCardState(batch);
  const card = triageNoticeCard({ ...batch, batchId }) as any;

  assert.equal(card.schema, "2.0");
  assert.equal(card.header.template, "red", "decide takes top priority color red");
  assert.equal(card.header.title.content, "待你处理 · 3 件");
  assert.deepEqual(card.header.text_tag_list.map((t: any) => t.text.content), ["要拍板 1", "要你回 1"]);

  const json = JSON.stringify(card);
  assert.match(json, /事 #\d+ 虚拟对外方案评审/, "work matter block heading shown");
  assert.doesNotMatch(json, /私人健康复查/, "personal matter title never leaks onto shared admin card (§读5.1)");
  assert.match(json, /> 对外名片上的头衔写项目负责人还是架构负责人？/, "original quote rendered");
  assert.ok(card.body.elements.some((el: any) => el.tag === "hr"), "hr dividers separate blocks");

  const btns = collectButtons(card);
  const openBtns = btns.filter((btn) => btn.text.content === "打开原对话");
  assert.equal(openBtns.length, 2, "valid https links become open_url buttons; javascript: link is stripped");
  assert.equal(openBtns[0].behaviors[0].type, "open_url");
  assert.match(openBtns[0].behaviors[0].default_url, /^https:\/\/applink\.feishu\.cn/);
  assert.doesNotMatch(json, /javascript:/);

  // source:* item must not have a "起草回复" button
  const draftBtns = btns.filter((btn) => btn.text.content === "起草回复");
  assert.equal(draftBtns.length, 2, "feishu:p2p and feishu:group get 起草回复; source:mail does not");

  // Priority color fallback checks: reply-only → orange, watch-only → blue
  const replyOnly = triageNoticeCard({ ...buildNoticeBatch([b.msgRow]), batchId: "b_reply" }) as any;
  assert.equal(replyOnly.header.template, "orange");
  assert.equal(replyOnly.header.text_tag_list[0].text.content, "要你回 1");

  const watchOnly = triageNoticeCard({ ...buildNoticeBatch([c.msgRow]), batchId: "b_watch" }) as any;
  assert.equal(watchOnly.header.template, "blue");
  assert.equal(watchOnly.header.text_tag_list[0].text.content, "要盯 1");

  // Plain-text fallback remains intact for non-Feishu channels / logs
  const plain = noticeText([a.msgRow, b.msgRow, c.msgRow]);
  assert.match(plain, /有 3 件你可能要知道的/);
  assert.match(plain, /询问对外头衔怎么写/);
});

test("deliverTriageNotice routes JSON 2.0 card to Feishu and plain text to non-Feishu client outlet", async () => {
  const { db } = await ambientHome("notice-deliver", CONF, SECRETS);
  const backend = new FakeBackend();
  const feishu = new FeishuChannel({ backend: () => backend, observe: false, say: () => {} });
  registerChannel(feishu);
  await feishu.start(channelHost(db));
  try {
    const a = seedEventMsg({
      msgId: "om_dl_0001", surface: "feishu:p2p", chatId: P2P, chatName: "虚拟同事甲", senderName: "虚拟同事甲",
      text: "明天评审材料发群里吗？", level: "reply", summary: "问明天评审材料是否发群里",
    });
    const text = noticeText([a.msgRow]);
    const batch = buildNoticeBatch([a.msgRow]);
    let kicked = 0;
    const ids = deliverTriageNotice(db, { kick: () => { kicked++; } }, text, batch);
    assert.equal(ids.length, 2);
    assert.equal(kicked, 1);

    const rows = all("SELECT channel, kind, payload, idem_key FROM outbox ORDER BY id");
    const clientRow = rows.find((r) => r.channel === "client")!;
    const feishuRow = rows.find((r) => r.channel === "feishu")!;
    assert.equal(clientRow.kind, "text");
    assert.equal(clientRow.payload, text);
    assert.equal(feishuRow.kind, "card");
    assert.ok(String(feishuRow.idem_key).length <= 50, "idem_key fits inside Feishu 50-char uuid cap");
    const parsedCard = JSON.parse(feishuRow.payload);
    assert.equal(parsedCard.schema, "2.0");
    assert.equal(parsedCard.header.title.content, "待你处理 · 1 件");
  } finally {
    await feishu.stop();
    unregisterChannel("feishu");
  }
});

test("k: notice callbacks enforce owner check, support draft/done/drop + matter_ops + recordCorrection + patchCard + dedupe", async () => {
  const { h, db } = await ambientHome("notice-actions", CONF, SECRETS);
  const backend = new FakeBackend();
  const feishu = new FeishuChannel({ backend: () => backend, observe: false, say: () => {} });
  registerChannel(feishu);
  await feishu.start(channelHost(db));
  try {
    const matterId = Number(run("INSERT INTO matters(title, domain, status, opened_at) VALUES('虚拟项目进度同步', 'work', 'open', 1000)").lastInsertRowid);
    const e1 = seedEventMsg({
      msgId: "om_act_0001", surface: "feishu:p2p", chatId: P2P, chatName: "虚拟同事甲", senderName: "虚拟同事甲",
      text: "这个报价今天能敲定吗？", level: "reply", summary: "问今天能否敲定报价", matterId,
      link: "https://applink.feishu.cn/client/message/open?id=om_act_0001",
    });
    const e2 = seedEventMsg({
      msgId: "om_act_0002", surface: "feishu:group", chatId: GROUP, chatName: "虚拟项目群", senderName: "虚拟同事乙",
      text: "周报模板已更新", level: "reply", summary: "提醒看周报模板", matterId,
    });
    const e3 = seedEventMsg({
      msgId: "om_act_0003", surface: "feishu:p2p", chatId: P2P, chatName: "虚拟同事丙", senderName: "虚拟同事丙",
      text: "哈哈今天雨真大", level: "reply", summary: "私聊闲聊下雨",
    });
    const e4 = seedEventMsg({
      msgId: "om_act_0004", surface: "feishu:group", chatId: GROUP, chatName: "虚拟项目群", senderName: "虚拟同事丁",
      text: "收到，辛苦", level: "reply", summary: "简单致谢",
    });

    const batch = buildNoticeBatch([e1.msgRow, e2.msgRow, e3.msgRow, e4.msgRow]);
    const batchId = saveNoticeCardState(batch);

    const filed: SendApproval[] = [];
    let draftCalls = 0;
    const triage = new Triage({
      runDraft: async (j) => {
        draftCalls++;
        return j.msgId === "om_act_0004" ? "【不回复】只是礼貌致谢" : "今天下午五点前发你";
      },
      commitCheck: async () => ({ hits: [] }),
      submitSend: (a) => {
        filed.push(a);
        return submitApproval(db, {
          kind: "send", title: a.title, draft: a.draft, run_id: a.run_id, requester: a.requester,
          channel: a.channel, as_identity: a.as_identity, target: a.target, context: a.context,
          origin_lane: "triage", checks: { hits: [] },
          trigger: { chat: a.trigger_chat, msg_id: a.trigger_msg_id, ts: a.trigger_ts },
        });
      },
    });

    const deps = {
      blobs: h.blobs,
      draftMessage: (msgRow: Record<string, any>, why: string) => triage.draft(msgRow, why, undefined, { onDemand: true }),
    };
    const handleRow = cardRows(db, () => feishu, deps);

    // 1. Non-owner click must be strictly refused (no DB mutation, no draft, no patchCard)
    const refused = await onNoticeClick(feishu, { b: batchId, i: `e:${e1.evId}`, a: "draft" }, { cardMsgId: "om_card_01", operator: OTHER, deps });
    assert.equal(refused, false);
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OTHER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e2.evId}`, a: "done" } }),
    });
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: "", msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e3.evId}`, a: "drop" } }),
    });
    assert.equal(draftCalls, 0);
    assert.equal(backend.calls.length, 0);
    assert.equal(all("SELECT * FROM matter_ops").length, 0);
    assert.equal(all("SELECT * FROM signals").length, 0);

    // 2. Owner clicks "起草回复" on e1 -> drafts L2 approval card + patchCard + dedupes repeat clicks
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e1.evId}`, a: "draft" } }),
    });
    assert.equal(draftCalls, 1);
    assert.equal(filed.length, 1);
    assert.equal(filed[0]!.target.surface, "feishu:p2p");
    const st1 = loadNoticeCardState(batchId)!;
    const item1 = st1.items.find((x) => x.key === `e:${e1.evId}`)!;
    assert.equal(item1.status, "drafted");
    assert.ok(item1.approvalId != null);
    const patchCallsAfterDraft = backend.calls.filter((c) => c.method === "PATCH" && c.path === "/open-apis/im/v1/messages/om_card_01");
    assert.ok(patchCallsAfterDraft.length >= 1, "card patched in place after drafting");
    assert.match(String(patchCallsAfterDraft.at(-1)!.data.content), /已生成发送审批卡/);

    // Repeat click on "起草回复" must NOT trigger a second draft
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e1.evId}`, a: "draft" } }),
    });
    assert.equal(draftCalls, 1, "repeat draft click is deduped");

    // 3. Owner clicks "起草回复" on e4 where model says 【不回复】 -> shows reason, does not flip message back to notify
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e4.evId}`, a: "draft" } }),
    });
    assert.equal(draftCalls, 2);
    const item4 = loadNoticeCardState(batchId)!.items.find((x) => x.key === `e:${e4.evId}`)!;
    assert.equal(item4.status, "skipped");
    assert.match(item4.statusNote ?? "", /只是礼貌致谢/);

    // 4. Owner clicks "已回复" on e2 -> eventAction(done) + matter_ops + patchCard
    // Pre-create a pending approval for e2 to verify it is invalidated on "已回复"
    const e2Appr = submitApproval(db, {
      kind: "send", title: "回复 · 虚拟项目群", draft: "好的", channel: "feishu", as_identity: "user",
      target: { chat_id: GROUP, message_id: "om_act_0002" }, trigger: { chat: GROUP, msg_id: "om_act_0002", ts: Date.now() - 5000 },
    });
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e2.evId}`, a: "done" } }),
    });
    assert.equal(one("SELECT state FROM events WHERE id=?", e2.evId)!.state, "done");
    assert.equal(one("SELECT status FROM approvals WHERE id=?", e2Appr)!.status, "invalidated");
    const doneOp = one("SELECT kind, by, why FROM matter_ops WHERE kind='event' AND touches_json LIKE ?", `%"e${e2.evId}"%`);
    assert.ok(doneOp, "matter_ops audit row written for done");
    assert.equal(doneOp.by, "feishu:card");
    const item2 = loadNoticeCardState(batchId)!.items.find((x) => x.key === `e:${e2.evId}`)!;
    assert.equal(item2.status, "done");
    assert.ok(item2.opId != null);

    // 5. Owner clicks "不是事 / 忽略" on e3 -> eventAction(dropped) + recordCorrection (signals, eval_cases, learned_items) + patchCard
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e3.evId}`, a: "drop" } }),
    });
    assert.equal(one("SELECT state FROM events WHERE id=?", e3.evId)!.state, "dropped");
    const dropOp = one("SELECT id, by FROM matter_ops WHERE kind='event' AND touches_json LIKE ?", `%"e${e3.evId}"%`);
    assert.ok(dropOp, "matter_ops audit row written for drop");
    const sig = one("SELECT kind, role, src, value_json FROM signals WHERE kind='owner_correction'");
    assert.ok(sig, "signals row written via recordCorrection");
    assert.equal(sig.src, "owner");
    assert.equal(JSON.parse(sig.value_json).verdict, "ignore");
    const evalCase = one("SELECT kind, ref, expected, src FROM eval_cases WHERE ref=?", `fix:e${e3.evId}`);
    assert.ok(evalCase, "eval_cases row written via recordCorrection");
    assert.equal(evalCase.expected, "ignore");
    const learned = one("SELECT kind, status, text FROM learned_items WHERE kind='triage_rule' AND status='live'");
    assert.ok(learned, "live triage_rule written to learned_items");
    assert.match(triageSystem(), /私聊闲聊下雨/, "triage prompt immediately picks up the learned rule");

    // Finish e4 -> all items settled, card header turns green
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_card_01", value: { k: "notice", b: batchId, i: `e:${e4.evId}`, a: "done" } }),
    });
    const lastPatch = backend.calls.filter((c) => c.method === "PATCH").at(-1)!;
    const finalCard = JSON.parse(lastPatch.data.content);
    assert.equal(finalCard.header.template, "green");
    assert.equal(finalCard.header.title.content, "待你处理 · 已处理完");
  } finally {
    await feishu.stop();
    unregisterChannel("feishu");
  }
});

test("send approval card renders separated incoming quote and suggested draft with [发送] [改一改] [不用回] [打开原对话] and revise feedback", async () => {
  const { db } = await ambientHome("send-card-ux", CONF, SECRETS);
  const backend = new FakeBackend();
  const feishu = new FeishuChannel({ backend: () => backend, observe: false, say: () => {} });
  registerChannel(feishu);
  await feishu.start(channelHost(db));
  try {
    const id = submitApproval(db, {
      kind: "send",
      title: "回复私聊 · 虚拟同事甲",
      draft: "对外统一用「项目技术负责人」就可以，辛苦同步一下。",
      requester: "分拣起草",
      run_id: "d_fake164",
      channel: "feishu",
      as_identity: "user",
      origin_lane: "triage",
      target: { channel: "feishu", chat_id: P2P, message_id: "om_src_164", surface: "feishu:p2p" },
      context: {
        chat_name: "虚拟同事甲",
        chat_mode: "p2p",
        sender_name: "虚拟同事甲",
        trigger_text: "明天会议资料里你的对外 title 怎么写合适？",
        context_text: "12-04 17:50 虚拟同事甲：资料初稿整理好了\n12-04 17:55 测试者（他本人）：收到，我看下",
        link: "https://applink.feishu.cn/client/message/open?id=om_src_164",
      },
      checks: { hits: [] },
      trigger: { chat: P2P, msg_id: "om_src_164", ts: Date.now() - 30_000 },
    });

    const row = one("SELECT * FROM approvals WHERE id=?", id)!;
    const neutral = cardOf(row);
    // Neutral Card keeps backwards-compatible fields
    assert.ok(neutral.lines.includes("对外统一用「项目技术负责人」就可以，辛苦同步一下。"));
    assert.deepEqual(neutral.options.map((o) => o.id), ["approve", "reject"]);

    // Feishu Card JSON 2.0 rich layout
    const feishuCard = renderSendApprovalCard({
      approval_id: neutral.approval_id,
      title: neutral.title,
      draft_version: neutral.draft_version,
      status: neutral.status,
      lines: neutral.lines,
      send_meta: neutral.send_meta,
    }) as any;
    assert.equal(feishuCard.schema, "2.0");
    assert.equal(feishuCard.header.template, "blue");
    const json = JSON.stringify(feishuCard);
    assert.match(json, /对方原话/);
    assert.match(json, /> 明天会议资料里你的对外 title 怎么写合适？/);
    assert.match(json, /collapsible_panel/, "recent context folds cleanly");
    assert.ok(feishuCard.body.elements.some((el: any) => el.tag === "hr"), "hr separates incoming quote from suggested draft");
    assert.match(json, /建议回复草稿/);
    assert.match(json, /私聊「虚拟同事甲」/);

    const btns = collectButtons(feishuCard);
    assert.deepEqual(btns.map((b) => b.text.content), ["发送", "改一改", "不用回", "打开原对话"]);
    assert.deepEqual(btns[0].behaviors[0].value, { k: "appr", id, v: 1, o: "approve" });
    assert.deepEqual(btns[1].behaviors[0].value, { k: "appr", id, v: 1, o: "revise" });
    assert.deepEqual(btns[2].behaviors[0].value, { k: "appr", id, v: 1, o: "reject" });
    assert.equal(btns[3].behaviors[0].type, "open_url");
    assert.equal(btns[3].behaviors[0].default_url, "https://applink.feishu.cn/client/message/open?id=om_src_164");

    // Clicking [改一改] via plugin.onCard returns helpful toast; cardRows patches card hint without mutating status/version
    const toast = feishu.onCard({
      kind: "card", eventId: "ev_rev_164", operatorId: OWNER, messageId: "om_apprcard_164", chatId: ADMIN,
      value: { k: "appr", id, v: 1, o: "revise" },
    } as Incoming) as any;
    assert.match(toast.toast.content, /回复话题/);

    const handleRow = cardRows(db, () => feishu);
    // Non-owner revise click does not patch
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OTHER, msg: "om_apprcard_164", value: { k: "appr", id, v: 1, o: "revise" } }),
    });
    assert.equal(backend.calls.length, 0);

    // Owner revise click patches hint in place while keeping approval pending at v1
    await handleRow({
      kind: "card", source: "feishu:card",
      payload_json: JSON.stringify({ operator: OWNER, msg: "om_apprcard_164", value: { k: "appr", id, v: 1, o: "revise" } }),
    });
    assert.equal(backend.calls.length, 1);
    assert.equal(backend.calls[0]!.method, "PATCH");
    assert.match(String(backend.calls[0]!.data.content), /回复话题/);
    const afterRow = one("SELECT status, draft_version FROM approvals WHERE id=?", id)!;
    assert.equal(afterRow.status, "pending");
    assert.equal(afterRow.draft_version, 1);
  } finally {
    await feishu.stop();
    unregisterChannel("feishu");
  }
});
