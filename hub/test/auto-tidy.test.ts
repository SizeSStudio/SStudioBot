// Issue #136 (US-27): Two-layer auto-tidy, broadcast noise filtering, 0-matter cold-start breakthrough,
// live watch ("等对方") vs reply/decide ("等你") tracking, undo/drop dismissal loop, and POST /api/v1/tidy/run.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Req } from "../../protocol/frames.ts";
import { ambientHome } from "./helpers.ts";
import { ensureAgentHome, ensureConfigRepo } from "../src/config/seed.ts";
import { loadAll } from "../src/config/load.ts";
import { createApi, type Api, type DispatchCaller } from "../src/api/index.ts";
import { countActiveBlockers } from "../src/audit/traces.ts";
import type { Db } from "../src/db/db.ts";
import type { Home } from "../src/home.ts";
import {
  markReplied, markRepliedByReaction, recordEvent, settleProgressedWatches, topicCandidates,
} from "../src/ledgers/events.ts";
import { setLedgerComplete } from "../src/ledgers/model.ts";
import { runTidy } from "../src/ledgers/tidy.ts";
import { liftDismissal } from "../src/ledgers/suggest.ts";
import { authorize } from "../src/link/roles.ts";

const CLIENT_DEV = "c".repeat(64);
const NODE_DEV = "n".repeat(64);
const CLIENT: DispatchCaller = { device_id: CLIENT_DEV, role: "client" };
const NODE: DispatchCaller = { device_id: NODE_DEV, role: "node" };

let seqNum = 0;
const opId = () => `op_${randomBytes(8).toString("hex")}`;
const mkReq = (method: Req["method"], path: string, body?: unknown, client_op_id?: string | null): Req => ({
  t: "req",
  id: ++seqNum,
  method,
  path,
  ...(body !== undefined ? { body } : {}),
  ...(client_op_id ? { client_op_id } : {}),
});

async function setup(tag: string): Promise<{
  h: Home;
  db: Db;
  api: Api;
  call: (m: Req["method"], p: string, b?: unknown, op?: string | null, caller?: DispatchCaller) => Promise<{ status: number; body: any; seq?: number }>;
}> {
  const { h, db } = await ambientHome(tag);
  await ensureConfigRepo(h.config);
  loadAll();
  await ensureAgentHome(db, h.agentHome, undefined, "test");
  db.run(
    "INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'desk', ?, ?)",
    CLIENT_DEV,
    Buffer.alloc(32, 3),
    Date.now(),
  );
  db.run(
    "INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'node', 'worker', ?, ?)",
    NODE_DEV,
    Buffer.alloc(32, 4),
    Date.now(),
  );
  const api = createApi({ db, blobs: h.blobs, hubSha: () => "testsha", authorize, pump: { beatMs: 0 } });
  const call = async (m: Req["method"], p: string, b?: unknown, op: string | null = m === "GET" ? null : opId(), caller = CLIENT) =>
    (await api.dispatch(mkReq(m, p, b, op), caller)) as { status: number; body: any; seq?: number };
  return { h, db, api, call };
}

function seedColdStartFixtures(db: Db, now: number) {
  // 1) Three real actionable events (reply, decide, watch)
  const evReply = recordEvent({
    source: "feishu",
    ref: "om_fake_reply_1",
    ts: now - 3 * 3600_000,
    kind: "ask",
    level: "reply",
    summary: "请确认 Q4 供应商合同付款条款",
    place: "小王单聊",
    place_id: "oc_fake_dm_1",
    actor: "小王",
    domain: "work",
    topic: "Q4供应商合同",
  });
  const evDecide = recordEvent({
    source: "feishu",
    ref: "om_fake_decide_1",
    ts: now - 2 * 3600_000,
    kind: "decision",
    level: "decide",
    summary: "新机房采购预算需要拍板（方案 A 或方案 B）",
    place: "基础设施项目群",
    place_id: "oc_fake_grp_1",
    actor: "老李",
    domain: "work",
    topic: "机房采购预算",
  });
  const evWatch = recordEvent({
    source: "feishu",
    ref: "om_fake_watch_1",
    ts: now - 4 * 3600_000,
    kind: "commitment",
    level: "watch",
    summary: "乙方答应周五前给出新版报价单",
    place: "采买对接群",
    place_id: "oc_fake_grp_2",
    actor: "乙方销售",
    domain: "work",
    topic: "新版报价单",
  });

  // 2) Four high-frequency cross-group bot broadcast reports (fyi + mistakenly labeled watch)
  for (let i = 0; i < 4; i++) {
    const mid = `om_fake_bot_${i + 1}`;
    const chatId = i % 2 === 0 ? "oc_fake_bot_a" : "oc_fake_bot_b";
    db.run(
      "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, domain, lane) VALUES (?, 'feishu:group', ?, 'cli_fakebot', 'bot', ?, ?, 'work', 'triage')",
      mid,
      chatId,
      now - (i + 1) * 3600_000,
      `【运营监控】每日数据播报第 ${i + 1} 期`,
    );
    recordEvent({
      source: "feishu",
      ref: mid,
      ts: now - (i + 1) * 3600_000,
      kind: "info",
      level: i === 0 ? "watch" : "fyi",
      summary: `【运营监控】每日数据日报：昨日指标正常 #${i + 1}`,
      place: i % 2 === 0 ? "数据大盘群A" : "数据大盘群B",
      place_id: chatId,
      actor: "监控机器人",
      domain: "work",
      topic: "每日数据日报",
      msg_ids: [mid],
    });
  }

  // 3) Related console:t:* topic thread AND console:main (must never be bound)
  db.run(
    "INSERT INTO threads(id, lane, kind, domain, title, status, pinned, created_at, last_item_at) VALUES ('th_main', 'console:main', 'general', 'personal', '主对话', 'open', 1, ?, ?)",
    now - 5 * 3600_000,
    now - 3600_000,
  );
  db.run(
    "INSERT INTO threads(id, lane, kind, domain, title, status, pinned, created_at, last_item_at) VALUES ('th_contract', 'console:t:th_contract', 'general', 'work', 'Q4供应商合同', 'open', 0, ?, ?)",
    now - 3 * 3600_000,
    now - 1 * 3600_000,
  );

  return { evReply, evDecide, evWatch };
}

function assertNoFabricatedIntent(agentHome: string, matterId: number) {
  const md = readFileSync(join(agentHome, "matters", `${matterId}.md`), "utf8");
  const extractSection = (name: string) => {
    const start = md.indexOf(`## ${name}\n`);
    assert.ok(start >= 0, `matters/${matterId}.md should contain ## ${name}`);
    const bodyStart = start + `## ${name}\n`.length;
    const next = md.indexOf("\n## ", bodyStart);
    return (next < 0 ? md.slice(bodyStart) : md.slice(bodyStart, next)).trim();
  };
  assert.equal(extractSection("发心"), "", `matters/${matterId}.md ## 发心 must stay blank`);
  assert.equal(extractSection("方向"), "", `matters/${matterId}.md ## 方向 must stay blank`);
}

test("1. 0-matter cold-start breakthrough: both model-assisted and rule-fallback paths create clean matters and drop bot broadcast noise", async () => {
  const now = Date.now();

  // Path A: Model-assisted clustering
  {
    const { h, db } = await setup("auto-tidy-cold-model");
    const { evReply, evDecide, evWatch } = seedColdStartFixtures(db, now);
    assert.equal(db.one<{ n: number }>("SELECT COUNT(*) n FROM matters")!.n, 0);

    setLedgerComplete(async () => ({
      new_matters: [
        {
          title: "Q4 供应商合同确认",
          domain: "work",
          events: [evReply],
          threads: ["th_contract"],
          keys: ["Q4供应商合同"],
          why: "需要回复合同付款条款",
        },
        {
          title: "新机房采购预算拍板",
          domain: "work",
          events: [evDecide],
          keys: ["机房采购预算"],
          why: "等待拍板方案",
        },
        {
          title: "乙方新版报价单跟进",
          domain: "work",
          events: [evWatch],
          keys: ["新版报价单"],
          why: "等待对方周五发报价",
        },
      ],
      attach_events: [],
      thread_links: [],
      noise_events: [],
      groups: [],
      suspects: [],
    }));

    try {
      const res = await runTidy({ reason: "manual", windowDays: 14, forceModel: true });
      assert.equal(res.degraded_to_rules, false);
      assert.equal(res.created_matters, 3);
      assert.equal(res.filtered_noise, 4);
      assert.equal(res.linked_threads, 1);

      // Bot broadcast must produce 0 matters and 0 review questions
      const botMatters = db.all("SELECT * FROM matters WHERE title LIKE '%日报%' OR title LIKE '%播报%'");
      assert.equal(botMatters.length, 0);
      assert.equal(db.one<{ n: number }>("SELECT COUNT(*) n FROM matter_reviews WHERE status IN ('pending','shown')")!.n, 0);
      assert.equal(topicCandidates(14, 1, 1, 20).length, 0);

      // Threads: console:t:* bound, console:main untouched
      const thContract = db.one<{ matter_id: number | null; kind: string }>("SELECT matter_id, kind FROM threads WHERE id='th_contract'")!;
      assert.ok(thContract.matter_id != null && thContract.matter_id > 0);
      assert.equal(thContract.kind, "matter");
      const thMain = db.one<{ matter_id: number | null }>("SELECT matter_id FROM threads WHERE id='th_main'")!;
      assert.equal(thMain.matter_id, null);

      // No fabricated close_condition / 发心 / 方向
      for (const mid of res.matter_ids) {
        const m = db.one<{ close_condition: string | null }>("SELECT close_condition FROM matters WHERE id=?", mid)!;
        assert.equal(m.close_condition, null);
        assertNoFabricatedIntent(h.agentHome, mid);
      }
    } finally {
      setLedgerComplete(undefined);
    }
  }

  // Path B: Model throws -> seamless Layer 1 rule fallback
  {
    const { h, db } = await setup("auto-tidy-cold-rules");
    seedColdStartFixtures(db, now);
    setLedgerComplete(async () => {
      throw new Error("simulated model outage");
    });

    try {
      const res = await runTidy({ reason: "manual", windowDays: 14, forceModel: true });
      assert.equal(res.degraded_to_rules, true);
      assert.match(res.model_error ?? "", /simulated model outage/);
      assert.equal(res.created_matters, 3);
      assert.equal(res.filtered_noise, 4);
      assert.equal(res.linked_threads, 1);

      const thContract = db.one<{ matter_id: number | null }>("SELECT matter_id FROM threads WHERE id='th_contract'")!;
      assert.ok(thContract.matter_id != null);
      const thMain = db.one<{ matter_id: number | null }>("SELECT matter_id FROM threads WHERE id='th_main'")!;
      assert.equal(thMain.matter_id, null);

      for (const mid of res.matter_ids) {
        const m = db.one<{ close_condition: string | null }>("SELECT close_condition FROM matters WHERE id=?", mid)!;
        assert.equal(m.close_condition, null);
        assertNoFabricatedIntent(h.agentHome, mid);
      }
    } finally {
      setLedgerComplete(undefined);
    }
  }
});

test("2. 1-time high-signal mail ask and 2-time same-group discussion auto-create matters without hitting minEvents=3/minPlaces=2", async () => {
  const { db } = await setup("auto-tidy-low-freq");
  const now = Date.now();

  // Single mail ask (no prior topic history)
  const evMail = recordEvent({
    source: "mail",
    ref: "mail_fake_001",
    ts: now - 3600_000,
    kind: "ask",
    level: "reply",
    summary: "邮件：法务合同审核意见请确认（来自 ut@localhost）",
    place: "飞书邮箱",
    place_id: "mail:thread_fake_1",
    actor: "法务同事",
    domain: "work",
  });

  // Two fyi/progress discussions on same topic inside the SAME single group
  const evTalk1 = recordEvent({
    source: "feishu",
    ref: "om_fake_talk_1",
    ts: now - 5 * 3600_000,
    kind: "progress",
    level: "fyi",
    summary: "蓝鲸接口联调第一轮字段对齐完成",
    place: "研发联调群",
    place_id: "oc_fake_dev",
    actor: "后端同事",
    domain: "work",
    topic: "蓝鲸接口联调",
  });
  const evTalk2 = recordEvent({
    source: "feishu",
    ref: "om_fake_talk_2",
    ts: now - 2 * 3600_000,
    kind: "progress",
    level: "fyi",
    summary: "蓝鲸接口联调第二轮鉴权联调开始",
    place: "研发联调群",
    place_id: "oc_fake_dev",
    actor: "前端同事",
    domain: "work",
    topic: "蓝鲸接口联调",
  });

  // Single unrelated fyi must stay context-only (0 new matter)
  const evFyiOnly = recordEvent({
    source: "feishu",
    ref: "om_fake_fyi_only",
    ts: now - 3600_000,
    kind: "info",
    level: "fyi",
    summary: "茶水间今天换了新豆子",
    place: "行政闲聊群",
    place_id: "oc_fake_tea",
    actor: "行政同学",
    domain: "work",
    topic: "茶水间咖啡",
  });

  setLedgerComplete(undefined);
  const res = await runTidy({ reason: "manual", windowDays: 14, forceModel: true });
  assert.equal(res.created_matters, 2);

  const mMail = db.one<{ matter_id: number | null }>("SELECT matter_id FROM events WHERE id=?", evMail)!.matter_id;
  const mTalk1 = db.one<{ matter_id: number | null }>("SELECT matter_id FROM events WHERE id=?", evTalk1)!.matter_id;
  const mTalk2 = db.one<{ matter_id: number | null }>("SELECT matter_id FROM events WHERE id=?", evTalk2)!.matter_id;
  const mFyi = db.one<{ matter_id: number | null }>("SELECT matter_id FROM events WHERE id=?", evFyiOnly)!.matter_id;

  assert.ok(mMail != null);
  assert.ok(mTalk1 != null && mTalk1 === mTalk2);
  assert.notEqual(mMail, mTalk1);
  assert.equal(mFyi, null, "single fyi must never create a standalone matter");
});

test("3. watch stays open, markReplied never mis-closes watch, settleProgressedWatches closes old watch, and Matter view + reaction emit live updates", async () => {
  const { db, call } = await setup("auto-tidy-watch-tracking");
  const now = Date.now();

  // Valid watch -> open; bot broadcast watch -> seen
  const evWatch = recordEvent({
    source: "feishu",
    ref: "om_fake_w1",
    ts: now - 3 * 86400_000,
    kind: "commitment",
    level: "watch",
    summary: "虚构：乙方答应周四给排期",
    place: "项目对接群",
    place_id: "oc_fake_proj",
    actor: "乙方经理",
    domain: "work",
    topic: "项目排期",
  });
  assert.equal(db.one<{ state: string }>("SELECT state FROM events WHERE id=?", evWatch)!.state, "open");

  const evBotWatch = recordEvent({
    source: "feishu",
    ref: "om_fake_bot_w1",
    ts: now - 3600_000,
    kind: "info",
    level: "watch",
    summary: "【巡检】每日巡检报告正常",
    place: "告警群",
    place_id: "oc_fake_alert",
    actor: "监控机器人",
    domain: "work",
  });
  assert.equal(db.one<{ state: string }>("SELECT state FROM events WHERE id=?", evBotWatch)!.state, "seen");

  // Owner replies "好的" in the same group -> must NOT close the open watch!
  db.run(
    "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, domain, lane, event_id) VALUES ('om_fake_w1', 'feishu:group', 'oc_fake_proj', 'ou_fake_2', 'other', ?, '周四给排期', 'work', 'triage', ?)",
    now - 3 * 86400_000,
    evWatch,
  );
  const closedByOwner = markReplied("oc_fake_proj", now - 2 * 86400_000, "om_fake_w1");
  assert.equal(closedByOwner, 0);
  assert.equal(db.one<{ state: string }>("SELECT state FROM events WHERE id=?", evWatch)!.state, "open");

  // Auto-tidy turns the watch event into a matter -> waiting_on === 'them'
  setLedgerComplete(undefined);
  await runTidy({ reason: "manual", windowDays: 14, forceModel: true });
  const mid = db.one<{ matter_id: number }>("SELECT matter_id FROM events WHERE id=?", evWatch)!.matter_id;
  assert.ok(mid > 0);

  let r = await call("GET", "/api/v1/matters");
  assert.equal(r.status, 200);
  let m = r.body.matters.find((x: any) => Number(x.id) === mid);
  assert.equal(m.waiting_on, "them");
  assert.equal(m.wait_me_count, 0);
  assert.equal(m.wait_them_count, 1);
  assert.equal(m.wait_since, now - 3 * 86400_000);
  assert.equal(m.auto_created, true);
  assert.ok(m.last_auto_op_id);

  // Add a pending approval on the matter -> wait_me_count increments, waiting_on === 'both'
  const apprId = Number(
    db.run(
      "INSERT INTO approvals(kind, status, title, matter_id, ts) VALUES ('send', 'pending', '发给乙方的确认稿', ?, ?)",
      mid,
      now - 1800_000,
    ).lastInsertRowid,
  );
  r = await call("GET", "/api/v1/matters");
  m = r.body.matters.find((x: any) => Number(x.id) === mid);
  assert.equal(m.waiting_on, "both");
  assert.equal(m.wait_me_count, 1);
  assert.equal(m.wait_them_count, 1);

  // Clear pending approval, then other party delivers schedule asking for confirmation (new reply event)
  db.run("UPDATE approvals SET status='approved' WHERE id=?", apprId);
  const evNewReply = recordEvent({
    source: "feishu",
    ref: "om_fake_r2",
    ts: now - 600_000,
    kind: "ask",
    level: "reply",
    summary: "排期表已发群里，请确认是否可行",
    place: "项目对接群",
    place_id: "oc_fake_proj",
    actor: "乙方经理",
    domain: "work",
    matter_id: mid,
    msg_ids: ["om_fake_r2"],
  });
  const settled = settleProgressedWatches("oc_fake_proj", [evNewReply]);
  assert.equal(settled, 1);
  const watchRow = db.one<{ state: string; done_by: string | null }>("SELECT state, done_by FROM events WHERE id=?", evWatch)!;
  assert.equal(watchRow.state, "done");
  assert.equal(watchRow.done_by, "progressed");

  r = await call("GET", "/api/v1/matters");
  m = r.body.matters.find((x: any) => Number(x.id) === mid);
  assert.equal(m.waiting_on, "me");
  assert.equal(m.wait_me_count, 1);
  assert.equal(m.wait_them_count, 0);

  // #118 reaction closes the reply event AND emits a matter change_log frame so desktop updates live
  const beforeSeq = Number(db.one<{ s: number }>("SELECT COALESCE(MAX(seq),0) s FROM change_log")!.s);
  const closedRx = markRepliedByReaction("om_fake_r2", "OK", now);
  assert.equal(closedRx.length, 1);
  const matterChange = db.one<{ entity: string; ref: string }>(
    "SELECT entity, ref FROM change_log WHERE seq>? AND entity='matter' AND ref=?",
    beforeSeq,
    String(mid),
  );
  assert.ok(matterChange, "reaction close must emit matter change_log upsert");

  r = await call("GET", "/api/v1/matters");
  m = r.body.matters.find((x: any) => Number(x.id) === mid);
  assert.equal(m.wait_me_count, 0);
  assert.equal(m.waiting_on, null);
});

test("4. undo auto_create and drop matter both record auto_tidy dismissals so tidy/run never resurrects them until lifted/undone", async () => {
  const { db, call } = await setup("auto-tidy-undo-drop");
  const now = Date.now();
  setLedgerComplete(undefined);

  // Part A: Undo auto_create -> matter deleted, event & thread unbound, dismissal blocks recreation
  const ev1 = recordEvent({
    source: "feishu",
    ref: "om_fake_u1",
    ts: now - 3600_000,
    kind: "ask",
    level: "reply",
    summary: "请核对测试环境域名证书到期时间",
    place: "运维群",
    place_id: "oc_fake_ops",
    actor: "小周",
    domain: "work",
    topic: "证书到期核对",
  });
  db.run(
    "INSERT INTO threads(id, lane, kind, domain, title, status, pinned, created_at, last_item_at) VALUES ('th_cert', 'console:t:th_cert', 'general', 'work', '证书到期核对', 'open', 0, ?, ?)",
    now - 3600_000,
    now - 1800_000,
  );

  let run1 = await call("POST", "/api/v1/tidy/run", { days: 14 });
  assert.equal(run1.status, 200);
  assert.equal(run1.body.created_matters, 1);
  const mid1 = Number(run1.body.matter_ids[0]);
  const op1 = String(run1.body.op_ids[0]);

  const undoRes = await call("POST", `/api/v1/matter-ops/${op1}/undo`, {});
  assert.equal(undoRes.status, 200);
  assert.equal(db.one("SELECT id FROM matters WHERE id=?", mid1), undefined, "unused auto-created matter is removed");
  assert.equal(db.one<{ matter_id: number | null }>("SELECT matter_id FROM events WHERE id=?", ev1)!.matter_id, null);
  assert.equal(db.one<{ matter_id: number | null }>("SELECT matter_id FROM threads WHERE id='th_cert'")!.matter_id, null);
  assert.ok(db.one("SELECT id FROM dismissals WHERE kind='auto_tidy' AND status='active' AND fp='topic:证书到期核对'"));

  // Running tidy/run again must NOT recreate the undone matter
  const run2 = await call("POST", "/api/v1/tidy/run", { days: 14 });
  assert.equal(run2.status, 200);
  assert.equal(run2.body.created_matters, 0);
  assert.equal(db.one<{ n: number }>("SELECT COUNT(*) n FROM matters")!.n, 0);

  // Part B: Drop an auto-created matter -> open events become dropped, dismissal blocks new events with same topic; undoing drop or lifting restores
  const ev2 = recordEvent({
    source: "feishu",
    ref: "om_fake_d1",
    ts: now - 1800_000,
    kind: "ask",
    level: "reply",
    summary: "请确认展会物料印刷尺寸",
    place: "市场群",
    place_id: "oc_fake_mkt",
    actor: "小陈",
    domain: "work",
    topic: "展会物料印刷",
  });
  const run3 = await call("POST", "/api/v1/tidy/run", { days: 14 });
  assert.equal(run3.body.created_matters, 1);
  const mid2 = String(run3.body.matter_ids[0]);

  const dropRes = await call("POST", `/api/v1/matters/${mid2}/regroup`, { op: "status", status: "dropped", why: "不参加了" });
  assert.equal(dropRes.status, 200);
  const dropOpId = String(dropRes.body.op.id);
  assert.equal(db.one<{ state: string }>("SELECT state FROM events WHERE id=?", ev2)!.state, "dropped");

  // New event with the same topic arrives -> tidy/run must not recreate a matter for it
  recordEvent({
    source: "feishu",
    ref: "om_fake_d2",
    ts: now - 600_000,
    kind: "ask",
    level: "reply",
    summary: "展会物料印刷还需要追加易拉宝吗",
    place: "市场群",
    place_id: "oc_fake_mkt",
    actor: "小陈",
    domain: "work",
    topic: "展会物料印刷",
  });
  const run4 = await call("POST", "/api/v1/tidy/run", { days: 14 });
  assert.equal(run4.body.created_matters, 0);

  // Undo the drop -> matter & event restore, dismissal lifted
  const undoDrop = await call("POST", `/api/v1/matter-ops/${dropOpId}/undo`, {});
  assert.equal(undoDrop.status, 200);
  assert.equal(db.one<{ state: string }>("SELECT state FROM events WHERE id=?", ev2)!.state, "open");
  const liftedRow = db.one<{ status: string }>("SELECT status FROM dismissals WHERE kind='auto_tidy' AND fp='topic:展会物料印刷'")!;
  assert.equal(liftedRow.status, "lifted");

  // Lifting explicitly also works cleanly (idempotent)
  const dId = db.one<{ id: number }>("SELECT id FROM dismissals WHERE kind='auto_tidy' AND fp='topic:证书到期核对'")!.id;
  liftDismissal(dId, "owner@client");
  assert.equal(db.one<{ status: string }>("SELECT status FROM dismissals WHERE id=?", dId)!.status, "lifted");
});

test("5. POST /api/v1/tidy/run idempotency, auth guards (400 without client_op_id, 403 for node), and action_traces audit trail", async () => {
  const { db, call } = await setup("auto-tidy-api-trace");
  const now = Date.now();

  recordEvent({
    source: "feishu",
    ref: "om_fake_t1",
    ts: now - 3600_000,
    kind: "ask",
    level: "decide",
    summary: "请拍板测试集群扩容方案",
    place: "技术架构群",
    place_id: "oc_fake_arch",
    actor: "架构同事",
    domain: "work",
    topic: "测试集群扩容",
  });

  // Missing client_op_id -> 400
  const missingOp = await call("POST", "/api/v1/tidy/run", { days: 14 }, null);
  assert.equal(missingOp.status, 400);

  // Node caller -> 403
  const nodeForbidden = await call("POST", "/api/v1/tidy/run", { days: 14 }, opId(), NODE);
  assert.equal(nodeForbidden.status, 403);

  // Model fails -> degrades cleanly to rules, trace records failed model step AND terminal done step (0 active failed blockers)
  setLedgerComplete(async () => {
    throw new Error("upstream 503");
  });
  try {
    const fixedOp = opId();
    const first = await call("POST", "/api/v1/tidy/run", { days: 14 }, fixedOp);
    assert.equal(first.status, 200);
    assert.equal(first.body.created_matters, 1);
    assert.equal(first.body.degraded_to_rules, true);
    assert.equal(first.body.matter_ids.length, 1);

    // Same client_op_id replay returns exact same response without re-running
    const replay = await call("POST", "/api/v1/tidy/run", { days: 14 }, fixedOp);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, first.body);
    assert.equal(db.one<{ n: number }>("SELECT COUNT(*) n FROM matters")!.n, 1);

    // action_traces query shows stage='auto_tidy', refs include matter:<id>, and countActiveBlockers.failed === 0
    const traces = await call("GET", "/api/v1/traces?category=triage");
    assert.equal(traces.status, 200);
    const autoTrace = traces.body.traces.find((t: any) => t.stage === "auto_tidy");
    assert.ok(autoTrace, "auto_tidy trace should be present in triage traces");
    assert.equal(autoTrace.status, "done");
    assert.ok(autoTrace.refs.includes(`matter:${first.body.matter_ids[0]}`));
    assert.equal(autoTrace.step_count, 2, "failed model step + done rules terminal step");
    assert.equal(countActiveBlockers(db).failed, 0, "terminal done step must not light up global failure blocker");
  } finally {
    setLedgerComplete(undefined);
  }
});
