// #118 Feishu reaction-ack: owner confirmation emoji reactions auto-close waiting Feishu events (§读2.5),
// void matching pending draft cards, leave undoable audit trails in matter_ops, and degrade gracefully on errors.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambientHome } from "./helpers.ts";
import { all, one, run } from "../src/db/ambient.ts";
import { invalidateForOwnerMessage, submitApproval } from "../src/approvals.ts";
import {
  Observer,
  extractReactionItems,
  findOwnerAckReaction,
  observerHooks,
} from "../src/channels/feishu/observer.ts";
import type { FeishuChannel } from "../src/channels/feishu/plugin.ts";
import type { Lark } from "../src/channels/feishu/user.ts";
import {
  eventsMorningText,
  markRepliedByReaction,
  openAsks,
  recordEvent,
} from "../src/ledgers/events.ts";
import { listOps, undoOp } from "../src/ledgers/matter-ops.ts";
import { openMatter } from "../src/ledgers/matters.ts";
import { Triage } from "../src/triage/triage.ts";
import { setQuiet } from "../src/log.ts";

setQuiet(true);

const OWNER = "ou_ownerfake0118";
const OTHER = "ou_otherfake0118";
const GROUP = "oc_groupfake0118";
const ADMIN = "oc_adminfake0118";

const BASE_CONF = {
  "people.yaml": `owner:\n  name: 测试用户\n  ids:\n    feishu: ${OWNER}\n`,
  "channels.yaml": `feishu:\n  mode: shadow\n  admin_chat: ${ADMIN}\n`,
  "groups.yaml": "reviewed: true\ndefault: always\n",
  "gate.yaml": "attention:\n  wait_minutes: 0\n  escalate_wait_minutes: 0\n",
};

const fakePlugin = {
  sendCardTo: async () => "om_fakecard0118",
} as unknown as FeishuChannel;

function seedMessageAndEvent(o: {
  msgId: string;
  chatId?: string;
  level?: "reply" | "decide";
  summary?: string;
  matterId?: number | null;
  ts?: number;
}) {
  const ts = o.ts ?? Date.now() - 3600_000;
  const chatId = o.chatId ?? GROUP;
  run(
    "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, raw_json, domain, triage_status) VALUES(?,?,?,?,?,?,?,?,?,?)",
    o.msgId, "feishu:group", chatId, OTHER, "other", ts, o.summary ?? "请确认一下虚构方案",
    JSON.stringify({ chat_name: "虚构研发群", sender_name: "虚构同事" }), "work", "done",
  );
  const eventId = recordEvent({
    source: "feishu",
    ref: o.msgId,
    ts,
    kind: "ask",
    level: o.level ?? "reply",
    summary: o.summary ?? "虚构方案确认",
    place: "虚构研发群",
    place_id: chatId,
    actor: "虚构同事",
    domain: "work",
    matter_id: o.matterId ?? null,
    msg_ids: [o.msgId],
  });
  run("UPDATE messages SET event_id=? WHERE id=?", eventId, o.msgId);
  return eventId;
}

test("extractReactionItems & findOwnerAckReaction handle batch_query, enrichment, list shapes and case-insensitivity", () => {
  const fromBatch = extractReactionItems([
    { emoji_type: "LAUGH", action_time: "1733100001000", operator: { operator_id: OWNER, operator_type: "user" } },
    { emoji_type: "get", action_time: "1733100005000", operator: { operator_id: OWNER, operator_type: "user" } },
    { emoji_type: "OK", action_time: "1733100002000", operator: { operator_id: OTHER, operator_type: "user" } },
  ]);
  const hit = findOwnerAckReaction(fromBatch, OWNER, ["OK", "Get"]);
  assert.equal(hit?.emoji, "get");
  assert.equal(hit?.actionTime, 1733100005000);

  // Enrichment `{ counts, details }` and `open_id` / `reaction_type.emoji_type` shapes
  const fromEnrich = extractReactionItems({
    counts: [{ reaction_type: "THUMBSUP", count: "2" }],
    details: [
      { reaction_type: { emoji_type: "THUMBSUP" }, action_time: 1733100009, operator: { open_id: OWNER, operator_type: "user" } },
    ],
  });
  const hit2 = findOwnerAckReaction(fromEnrich, OWNER, ["thumbsup"]);
  assert.equal(hit2?.emoji, "THUMBSUP");
  assert.equal(hit2?.actionTime, 1733100009000);

  // Bot/app operator must never match owner
  const fromApp = extractReactionItems([
    { emoji_type: "OK", action_time: "1733100005000", operator: { operator_id: OWNER, operator_type: "app" } },
  ]);
  assert.equal(findOwnerAckReaction(fromApp, OWNER, ["OK"]), undefined);
});

test("delayed owner confirmation reaction via batch_query closes open reply event, leaves undoable audit, clears morning brief, and voids only that draft", async () => {
  const { db } = await ambientHome("rx-delayed", BASE_CONF);
  const matter = openMatter({ title: "虚构网络架构评审", domain: "work", lane: "owner" });
  const tMsg = Date.now() - 3 * 3600_000;
  const ev1 = seedMessageAndEvent({ msgId: "om_fakeack0001", summary: "虚构方案A是否确认", matterId: matter.id, ts: tMsg });
  const ev2 = seedMessageAndEvent({ msgId: "om_fakeack0002", summary: "虚构方案B待复核", matterId: matter.id, ts: tMsg + 1000 });

  const appr1 = submitApproval(db, {
    kind: "send", title: "回方案A", draft: "好的收到", run_id: "r1", requester: "triage",
    channel: "feishu", as_identity: "user", target: { chat_id: GROUP, message_id: "om_fakeack0001" },
    context: {}, checks: { hits: [] }, trigger: { chat: GROUP, msg_id: "om_fakeack0001", ts: tMsg },
  });
  const appr2 = submitApproval(db, {
    kind: "send", title: "回方案B", draft: "晚点看", run_id: "r2", requester: "triage",
    channel: "feishu", as_identity: "user", target: { chat_id: GROUP, message_id: "om_fakeack0002" },
    context: {}, checks: { hits: [] }, trigger: { chat: GROUP, msg_id: "om_fakeack0002", ts: tMsg + 1000 },
  });

  observerHooks.ownerMessage = (chat, ts, msgId, opts) => {
    invalidateForOwnerMessage(db, opts?.triggerOnly ? { trigger_msg_id: msgId } : { chat, after_ts: ts });
  };

  const rxTime = Date.now() - 60_000;
  const batchCalls: any[] = [];
  const lark: Lark = async (args) => {
    if (args[1] === "+messages-search") return JSON.stringify({ data: { messages: [] } });
    if (args[1] === "reactions" && args[2] === "batch_query") {
      const dataIdx = args.indexOf("--data");
      const req = JSON.parse(args[dataIdx + 1]!);
      batchCalls.push({ args, req });
      return JSON.stringify({
        data: {
          success_msg_reaction_details: [
            {
              message_id: "om_fakeack0001",
              has_more: false,
              message_reaction_items: [
                { emoji_type: "Get", action_time: String(rxTime), operator: { operator_id: OWNER, operator_type: "user" } },
              ],
            },
            {
              message_id: "om_fakeack0002",
              has_more: false,
              message_reaction_items: [],
            },
          ],
        },
      });
    }
    return JSON.stringify({ data: {} });
  };

  try {
    db.kvSet("observer.chats_at", String(Date.now()));
    const obs = new Observer({ lark, plugin: fakePlugin });
    await obs.poll();

    assert.equal(batchCalls.length, 1);
    assert.ok(batchCalls[0]!.args.includes("--as") && batchCalls[0]!.args.includes("user"));
    assert.deepEqual(
      batchCalls[0]!.req.queries.map((q: any) => q.message_id).sort(),
      ["om_fakeack0001", "om_fakeack0002"],
    );

    const row1 = one("SELECT state, done_by, done_at FROM events WHERE id=?", ev1)!;
    assert.equal(row1.state, "done");
    assert.equal(row1.done_by, "reaction");
    assert.equal(Number(row1.done_at), rxTime);

    const row2 = one("SELECT state FROM events WHERE id=?", ev2)!;
    assert.equal(row2.state, "open", "unreacted sibling ask stays open");

    // Morning report & openAsks no longer include ev1, still include ev2
    assert.deepEqual(openAsks(14, 40).map((e) => Number(e.id)), [ev2]);
    const morning = eventsMorningText(Date.now() - 86400_000);
    assert.doesNotMatch(morning, /虚构方案A是否确认/);
    assert.match(morning, /虚构方案B待复核/);

    // Draft card for om_fakeack0001 is invalidated; sibling draft for om_fakeack0002 remains pending
    assert.equal(one("SELECT status FROM approvals WHERE id=?", appr1)!.status, "invalidated");
    assert.equal(one("SELECT status FROM approvals WHERE id=?", appr2)!.status, "pending");

    // Audit trail in matter_ops includes emoji name and is undoable
    const ops = listOps({ matter: matter.id });
    assert.equal(ops.length, 1);
    assert.equal(ops[0]!.kind, "event");
    assert.equal(ops[0]!.by, "reaction");
    assert.match(String(ops[0]!.summary), /已由本人表情回应 Get 自动关闭/);
    assert.match(String(ops[0]!.why), /已由本人表情回应 Get 自动关闭/);

    // Subsequent poll only queries remaining open event (ev2) and does not duplicate audit ops
    await obs.poll();
    assert.equal(batchCalls.length, 2);
    assert.deepEqual(batchCalls[1]!.req.queries, [{ message_id: "om_fakeack0002" }]);
    assert.equal(listOps({ matter: matter.id }).length, 1);

    // Undo restores event to open
    undoOp(Number(ops[0]!.id), "owner");
    assert.equal(one("SELECT state, done_by FROM events WHERE id=?", ev1)!.state, "open");
    assert.equal(one("SELECT done_by FROM events WHERE id=?", ev1)!.done_by, null);
  } finally {
    observerHooks.ownerMessage = () => {};
  }
});

test("other users' confirmation reactions and owner's non-ack reactions never close open events", async () => {
  const { db } = await ambientHome("rx-no-false-close", BASE_CONF);
  const tMsg = Date.now() - 1800_000;
  const evOther = seedMessageAndEvent({ msgId: "om_fakeother01", summary: "别人点赞的消息", ts: tMsg });
  const evLaugh = seedMessageAndEvent({ msgId: "om_fakelaugh01", summary: "本人点笑脸的消息", ts: tMsg + 1000 });
  const appr = submitApproval(db, {
    kind: "send", title: "待发草稿", draft: "稍后处理", run_id: "r1", requester: "triage",
    channel: "feishu", as_identity: "user", target: { chat_id: GROUP, message_id: "om_fakeother01" },
    context: {}, checks: { hits: [] }, trigger: { chat: GROUP, msg_id: "om_fakeother01", ts: tMsg },
  });

  let hookCalls = 0;
  observerHooks.ownerMessage = () => { hookCalls++; };
  const lark: Lark = async (args) => {
    if (args[1] === "+messages-search") return JSON.stringify({ data: { messages: [] } });
    if (args[1] === "reactions" && args[2] === "batch_query") {
      return JSON.stringify({
        data: {
          success_msg_reaction_details: [
            {
              message_id: "om_fakeother01",
              has_more: false,
              message_reaction_items: [
                { emoji_type: "Get", action_time: String(Date.now()), operator: { operator_id: OTHER, operator_type: "user" } },
                { emoji_type: "OK", action_time: String(Date.now()), operator: { operator_id: "ou_thirdfake003", operator_type: "user" } },
              ],
            },
            {
              message_id: "om_fakelaugh01",
              has_more: false,
              message_reaction_items: [
                { emoji_type: "LAUGH", action_time: String(Date.now()), operator: { operator_id: OWNER, operator_type: "user" } },
                { emoji_type: "SMILE", action_time: String(Date.now()), operator: { operator_id: OWNER, operator_type: "user" } },
              ],
            },
          ],
        },
      });
    }
    return JSON.stringify({ data: {} });
  };

  try {
    db.kvSet("observer.chats_at", String(Date.now()));
    const obs = new Observer({ lark, plugin: fakePlugin });
    await obs.poll();

    assert.equal(one("SELECT state FROM events WHERE id=?", evOther)!.state, "open");
    assert.equal(one("SELECT state FROM events WHERE id=?", evLaugh)!.state, "open");
    assert.equal(one("SELECT status FROM approvals WHERE id=?", appr)!.status, "pending");
    assert.equal(hookCalls, 0);
    assert.equal(all("SELECT id FROM matter_ops").length, 0);
    assert.equal(openAsks(14, 40).length, 2);
  } finally {
    observerHooks.ownerMessage = () => {};
  }
});

test("config customization: enabled=false, custom emoji list, and conservative decide level (off by default, opt-in enabled)", async () => {
  const { h, db } = await ambientHome("rx-config", BASE_CONF);
  const evReply = seedMessageAndEvent({ msgId: "om_fakecfg0001", level: "reply", summary: "虚构要你回项" });
  const evDecide = seedMessageAndEvent({ msgId: "om_fakecfg0002", level: "decide", summary: "虚构要你拍板项" });

  const queriesSeen: string[][] = [];
  let emojiForReply = "Get";
  const lark: Lark = async (args) => {
    if (args[1] === "+messages-search") return JSON.stringify({ data: { messages: [] } });
    if (args[1] === "reactions" && args[2] === "batch_query") {
      const req = JSON.parse(args[args.indexOf("--data") + 1]!);
      queriesSeen.push(req.queries.map((q: any) => q.message_id));
      return JSON.stringify({
        data: {
          success_msg_reaction_details: req.queries.map((q: any) => ({
            message_id: q.message_id,
            has_more: false,
            message_reaction_items: [
              {
                emoji_type: q.message_id === "om_fakecfg0001" ? emojiForReply : "OK",
                action_time: String(Date.now()),
                operator: { operator_id: OWNER, operator_type: "user" },
              },
            ],
          })),
        },
      });
    }
    return JSON.stringify({ data: {} });
  };

  db.kvSet("observer.chats_at", String(Date.now()));
  const obs = new Observer({ lark, plugin: fakePlugin });

  // 1) enabled: false → zero batch_query calls, nothing closed
  writeFileSync(join(h.config, "sources.yaml"), "feishu:\n  reaction_ack:\n    enabled: false\n");
  assert.equal(await obs.pollOpenReactions(), 0);
  assert.equal(queriesSeen.length, 0);
  assert.equal(one("SELECT state FROM events WHERE id=?", evReply)!.state, "open");
  assert.equal(one("SELECT state FROM events WHERE id=?", evDecide)!.state, "open");

  // 2) custom emojis: only LGTM allowed → Get on reply does NOT close; decide is not even queried by default
  writeFileSync(join(h.config, "sources.yaml"), "feishu:\n  reaction_ack:\n    enabled: true\n    emojis:\n      - LGTM\n");
  assert.equal(await obs.pollOpenReactions(), 0);
  assert.deepEqual(queriesSeen.at(-1), ["om_fakecfg0001"]);
  assert.equal(one("SELECT state FROM events WHERE id=?", evReply)!.state, "open");
  assert.equal(one("SELECT state FROM events WHERE id=?", evDecide)!.state, "open");

  // 3) owner clicks lgtm (lowercase) → closes reply, decide still untouched
  emojiForReply = "lgtm";
  assert.equal(await obs.pollOpenReactions(), 1);
  assert.equal(one("SELECT state, done_by FROM events WHERE id=?", evReply)!.state, "done");
  assert.equal(one("SELECT state FROM events WHERE id=?", evDecide)!.state, "open");

  // 4) explicitly opt decide into levels + allow OK → decide now closes
  writeFileSync(
    join(h.config, "sources.yaml"),
    "feishu:\n  reaction_ack:\n    enabled: true\n    emojis: [OK, LGTM]\n    levels: [reply, decide]\n",
  );
  assert.equal(await obs.pollOpenReactions(), 1);
  assert.equal(one("SELECT state, done_by FROM events WHERE id=?", evDecide)!.state, "done");
  assert.equal(one("SELECT done_by FROM events WHERE id=?", evDecide)!.done_by, "reaction");
});

test("inline reactions on search messages close events immediately (including before Triage via closeAnswered)", async () => {
  const { db } = await ambientHome("rx-inline", BASE_CONF);
  db.kvSet("observer.chats_at", String(Date.now()));
  const t0 = Date.now() - 30_000;
  const searchRows = [
    {
      message_id: "om_fakeinline1",
      chat_id: GROUP,
      chat_type: "group",
      chat_name: "虚构研发群",
      sender: { id: OTHER, name: "虚构同事", sender_type: "user" },
      content: "@测试用户 帮看下虚构文档",
      create_time: t0,
      msg_type: "text",
      mentions: [{ id: OWNER, name: "测试用户" }],
      reactions: [
        { emoji_type: "OK", action_time: String(t0 + 5000), operator: { open_id: OWNER, operator_type: "user" } },
      ],
    },
  ];
  const lark: Lark = async (args) => {
    if (args[1] === "+messages-search") return JSON.stringify({ data: { messages: searchRows } });
    if (args[1] === "reactions" && args[2] === "batch_query") return JSON.stringify({ data: { success_msg_reaction_details: [] } });
    return JSON.stringify({ data: {} });
  };

  const obs = new Observer({ lark, plugin: fakePlugin });
  await obs.poll();

  // Triage creates the open reply event after poll(), and closeAnswered immediately closes it from stored owner_ack_reaction
  const triage = new Triage({
    complete: async () => ({
      items: [{ i: 0, action: "notify", why: "需要确认" }],
      events: [{ from: [0], kind: "ask", level: "reply", sum: "虚构文档确认" }],
    }),
    notice: () => {},
  });
  await triage.tick();

  const ev = one("SELECT id, state, done_by FROM events WHERE ref='om_fakeinline1'")!;
  assert.equal(ev.state, "done");
  assert.equal(ev.done_by, "reaction");
  assert.equal(one("SELECT attn FROM messages WHERE id='om_fakeinline1'")!.attn, "answered");
});

test("batch_query pagination (has_more + page_token) and 20-item batching work end to end", async () => {
  const { db } = await ambientHome("rx-paging", BASE_CONF);
  db.kvSet("observer.chats_at", String(Date.now()));
  const evIds: number[] = [];
  for (let i = 1; i <= 25; i++) {
    evIds.push(seedMessageAndEvent({
      msgId: `om_fakepage${String(i).padStart(4, "0")}`,
      summary: `虚构消息 ${i}`,
      ts: Date.now() - i * 1000,
    }));
  }

  const batchSizes: number[] = [];
  const lark: Lark = async (args) => {
    if (args[1] === "reactions" && args[2] === "batch_query") {
      const req = JSON.parse(args[args.indexOf("--data") + 1]!);
      batchSizes.push(req.queries.length);
      return JSON.stringify({
        data: {
          success_msg_reaction_details: req.queries.map((q: any) => {
            if (q.message_id === "om_fakepage0001" && !q.page_token) {
              return {
                message_id: q.message_id,
                has_more: true,
                page_token: "tok_page_2",
                message_reaction_items: [
                  { emoji_type: "THUMBSUP", action_time: String(Date.now()), operator: { operator_id: OTHER, operator_type: "user" } },
                ],
              };
            }
            if (q.message_id === "om_fakepage0001" && q.page_token === "tok_page_2") {
              return {
                message_id: q.message_id,
                has_more: false,
                message_reaction_items: [
                  { emoji_type: "DONE", action_time: String(Date.now()), operator: { operator_id: OWNER, operator_type: "user" } },
                ],
              };
            }
            return { message_id: q.message_id, has_more: false, message_reaction_items: [] };
          }),
        },
      });
    }
    return JSON.stringify({ data: {} });
  };

  const obs = new Observer({ lark, plugin: fakePlugin });
  const closed = await obs.pollOpenReactions();
  assert.equal(closed, 1);
  // 25 targets split into 20 (page 1) + 1 (page 2 for om_fakepage0001) + 5 (second batch)
  assert.deepEqual(batchSizes, [20, 1, 5]);
  assert.equal(one("SELECT state, done_by FROM events WHERE id=?", evIds[0]!)!.state, "done");
  assert.equal(one("SELECT state FROM events WHERE id=?", evIds[1]!)!.state, "open");
});

test("graceful degradation: missing reaction scope or CLI failure never blocks normal message polling", async () => {
  const { db } = await ambientHome("rx-degrade", BASE_CONF);
  db.kvSet("observer.chats_at", String(Date.now()));
  const ev = seedMessageAndEvent({ msgId: "om_fakedegrade1", summary: "已有待回消息" });

  const tNew = Date.now() - 10_000;
  const lark: Lark = async (args) => {
    if (args[1] === "+messages-search") {
      return JSON.stringify({
        data: {
          messages: [
            {
              message_id: "om_fakenewmsg01",
              chat_id: GROUP,
              chat_type: "group",
              chat_name: "虚构研发群",
              sender: { id: OTHER, name: "虚构同事", sender_type: "user" },
              content: "正常新消息",
              create_time: tNew,
              msg_type: "text",
            },
          ],
        },
      });
    }
    if (args[1] === "reactions" && args[2] === "batch_query") {
      throw new Error("lark-cli im reactions failed: missing_scope im:message.reactions:read");
    }
    return JSON.stringify({ data: {} });
  };

  const obs = new Observer({ lark, plugin: fakePlugin });
  await obs.poll();

  assert.ok(one("SELECT 1 FROM messages WHERE id='om_fakenewmsg01'"), "normal message still ingested");
  assert.ok(Number(db.kvGet("observer.cursor")) > 0, "observer cursor still advanced");
  assert.equal(one("SELECT state FROM events WHERE id=?", ev)!.state, "open");
});

test("markRepliedByReaction is idempotent and respects explicit levels filter", async () => {
  await ambientHome("rx-direct", BASE_CONF);
  const ev = seedMessageAndEvent({ msgId: "om_fakeidem0001", level: "reply", summary: "幂等测试" });
  const first = markRepliedByReaction("om_fakeidem0001", "ROGER", 1733100000000, { levels: ["reply"] });
  assert.equal(first.length, 1);
  assert.equal(first[0]!.eventId, ev);
  assert.equal(first[0]!.reason, "已由本人表情回应 ROGER 自动关闭");

  const second = markRepliedByReaction("om_fakeidem0001", "ROGER", 1733100000000, { levels: ["reply"] });
  assert.equal(second.length, 0);
  assert.equal(all("SELECT id FROM matter_ops").length, 1);
});
