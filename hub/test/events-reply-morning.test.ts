// Regression tests for:
// 1. markReplied closing all asks in an unanswered P2P burst / same-matter repeat asks without closing unrelated older asks.
// 2. openAsks excluding asks on done/dropped matters.
// 3. eventsMorningText counting only still-open reply/decide events in `要你回/拍板`.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambientHome } from "./helpers.ts";
import { one, run } from "../src/db/ambient.ts";
import { eventsMorningText, markReplied, openAsks, recordEvent } from "../src/ledgers/events.ts";
import { openMatter, setMatterStatus } from "../src/ledgers/matters.ts";
import { setQuiet } from "../src/log.ts";

setQuiet(true);

const OWNER = "ou_ownerfake0201";
const PEER = "ou_peerfake0201";
const P2P = "oc_p2pfake0201";

const BASE_CONF = {
  "people.yaml": `owner:\n  name: 测试用户\n  ids:\n    feishu: ${OWNER}\n`,
  "channels.yaml": "feishu:\n  mode: shadow\n",
  "groups.yaml": "reviewed: true\ndefault: always\n",
};

function seedP2pAsk(o: { msgId: string; ts: number; matterId: number; summary: string; level?: "reply" | "decide" }) {
  run(
    "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, raw_json, domain, triage_status) VALUES(?,?,?,?,?,?,?,?,?,?)",
    o.msgId, "feishu:p2p", P2P, PEER, "other", o.ts, o.summary,
    JSON.stringify({ chat_name: "虚拟同事甲", sender_name: "虚拟同事甲" }),
    "work", "done",
  );
  const evId = recordEvent({
    source: "feishu",
    ref: o.msgId,
    ts: o.ts,
    kind: "ask",
    level: o.level ?? "reply",
    summary: o.summary,
    place: "虚拟同事甲",
    place_id: P2P,
    actor: "虚拟同事甲",
    domain: "work",
    matter_id: o.matterId,
    msg_ids: [o.msgId],
  });
  run("UPDATE messages SET event_id=? WHERE id=?", evId, o.msgId);
  return evId;
}

test("markReplied closes consecutive P2P burst & same-matter repeat asks while preserving unrelated older asks", async () => {
  const { db } = await ambientHome("events-burst-reply", BASE_CONF);
  try {
    const now = Date.now();
    const mA = openMatter({ title: "虚构项目甲", domain: "work", lane: "test" }).id;
    const mB = openMatter({ title: "虚构项目乙", domain: "work", lane: "test" }).id;

    // Older unrelated ask on matter B (2 hours ago)
    const evOldB = seedP2pAsk({ msgId: "om_fake_b1", ts: now - 120 * 60_000, matterId: mB, summary: "项目乙预算请确认" });
    // Repeat ask on matter A: yesterday + consecutive 2-message burst 2 min ago
    const evRepeatA = seedP2pAsk({ msgId: "om_fake_a0", ts: now - 24 * 3600_000, matterId: mA, summary: "项目甲图文能发吗" });
    const evBurstA1 = seedP2pAsk({ msgId: "om_fake_a1", ts: now - 3 * 60_000, matterId: mA, summary: "发来截图请用AI写两句" });
    const evBurstA2 = seedP2pAsk({ msgId: "om_fake_a2", ts: now - 2 * 60_000, matterId: mA, summary: "补充代写文案的要点" });

    // Owner sends one plain reply in P2P
    const closed = markReplied(P2P, now - 60_000, undefined, { id: "om_fake_owner1" });
    assert.equal(closed, 3, "should close both burst asks and the earlier repeat ask on the same matter");

    assert.equal(one("SELECT state FROM events WHERE id=?", evBurstA2)?.state, "done");
    assert.equal(one("SELECT state FROM events WHERE id=?", evBurstA1)?.state, "done");
    assert.equal(one("SELECT state FROM events WHERE id=?", evRepeatA)?.state, "done");
    // Unrelated older ask on matter B must stay open
    assert.equal(one("SELECT state FROM events WHERE id=?", evOldB)?.state, "open");
  } finally {
    db.close();
  }
});

test("openAsks excludes done matters and eventsMorningText counts only open reply/decide asks", async () => {
  const { db } = await ambientHome("events-morning-counts", BASE_CONF);
  try {
    const now = Date.now();
    const mDone = openMatter({ title: "虚构已结案事项", domain: "work", lane: "test" }).id;
    const mHandled = openMatter({ title: "虚构已转交事项", domain: "work", lane: "test" }).id;

    // Ask on matter that is subsequently marked done
    const evOnDone = seedP2pAsk({ msgId: "om_fake_done1", ts: now - 3600_000, matterId: mDone, summary: "请确认抢机器账号" });
    setMatterStatus(mDone, "done", "测试结案");
    assert.deepEqual(openAsks(14, 40).map((e) => Number(e.id)), [], "done matter's open ask must not appear in openAsks");
    assert.equal(one("SELECT state FROM events WHERE id=?", evOnDone)?.state, "open");

    // Matter with 2 already-done reply/decide events and 1 open watch event
    const evR1 = seedP2pAsk({ msgId: "om_fake_h1", ts: now - 7200_000, matterId: mHandled, summary: "请找人对接交流" });
    const evR2 = seedP2pAsk({ msgId: "om_fake_h2", ts: now - 7000_000, matterId: mHandled, summary: "确认一起参会", level: "decide" });
    run("UPDATE events SET state='done', done_by='replied', done_at=? WHERE id IN (?,?)", now - 6000_000, evR1, evR2);
    recordEvent({
      source: "lark-email",
      ref: "mail_fake_h3",
      ts: now - 1800_000,
      kind: "info",
      level: "watch",
      summary: "对方已将对接人同步抄送",
      place: "lark-email",
      place_id: "lark-email:thread-fake",
      actor: "同事丙",
      domain: "work",
      matter_id: mHandled,
    });

    const text = eventsMorningText(now - 86400_000);
    const handledLine = text.split("\n").find((l) => l.includes(`#${mHandled} 虚构已转交事项`));
    assert.ok(handledLine, `expected morning text to include matter #${mHandled}`);
    assert.equal(handledLine!.includes("要你回/拍板"), false, `must not report done asks as pending: ${handledLine}`);
    assert.equal(handledLine!.includes("对方已将对接人同步抄送"), true, `should surface open watch ahead of done asks: ${handledLine}`);
  } finally {
    db.close();
  }
});
