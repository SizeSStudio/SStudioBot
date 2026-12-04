// #117: Unified glue-layer action traces — v3 schema, non-throwing writes, secret/privacy sanitization,
// mandatory blocker_reason, all 6 glue categories (triage, push, approval, lens, task, guard),
// read-only /api/v1/traces API, and /api/v1/status trace_summary. Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Req, Res } from "../../protocol/frames.ts";
import type { Hello } from "../../protocol/node/hello.ts";
import { PROTOCOL } from "../../protocol/version.ts";
import { TracesRes, TraceDetailRes } from "../../protocol/api/traces.ts";
import { ambientHome } from "./helpers.ts";
import { fakeChannel, w1dHome } from "./w1d-helpers.ts";
import { openDb, type Db } from "../src/db/db.ts";
import { cleanupDaily } from "../src/db/cleanup.ts";
import { all, kvSet, run } from "../src/db/ambient.ts";
import {
  countActiveBlockers,
  getTraceTimeline,
  latestTraceStep,
  listTraceGroups,
  recordTrace,
  sanitizeTraceText,
} from "../src/audit/traces.ts";
import { Triage } from "../src/triage/triage.ts";
import { enqueue as outboxEnqueue, Outbox } from "../src/outbox.ts";
import { registerChannel, unregisterChannel } from "../src/channels/registry.ts";
import { enqueue as pushEnqueue, Push } from "../src/push/queue.ts";
import { Scheduler } from "../src/timers/schedule.ts";
import { decide, submitApproval, sweepApprovals } from "../src/approvals.ts";
import { kickLens, requestReading, setLensRunner } from "../src/lens/lens.ts";
import { nodeLensRunner } from "../src/lens/runner.ts";
import { ensureAgentHome, ensureConfigRepo } from "../src/config/seed.ts";
import { loadAll } from "../src/config/load.ts";
import { NodeRegistry } from "../src/tasks/nodes.ts";
import { TaskEngine } from "../src/tasks/engine.ts";
import { nodeRoutes } from "../src/tasks/node-api.ts";
import { nodeTools } from "../src/tasks/tools.ts";
import { createApi, type DispatchCaller } from "../src/api/index.ts";
import { authorize } from "../src/link/roles.ts";
import { registerBuiltinTools } from "../src/tools/builtin.ts";
import { callTool, toolNamed, type ToolCtx } from "../src/tools/registry.ts";
import { classifyNative } from "../src/runner/agy-permission.ts";
import { colOf } from "../src/turn.ts";
import { wallTime } from "../src/time.ts";
import type { NodePeer } from "../src/link/session.ts";

registerBuiltinTools();

const CLIENT_ID = "c".repeat(64);
const NODE_ID = "n".repeat(64);
const CLIENT: DispatchCaller = { device_id: CLIENT_ID, role: "client" };
const NODE: DispatchCaller = { device_id: NODE_ID, role: "node" };
let reqId = 0;
const mkReq = (method: Req["method"], path: string, query?: Record<string, string>): Req => ({
  t: "req",
  id: ++reqId,
  method,
  path,
  ...(query ? { query } : {}),
});

test("v3 migration creates action_traces STRICT table + indexes and cleanupDaily prunes rows >30 days", async () => {
  const { db } = await ambientHome("traces-schema");
  const ver = db.one<{ user_version: number }>("PRAGMA user_version")!.user_version;
  assert.ok(ver >= 3, `expected user_version >= 3, got ${ver}`);
  const idx = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='action_traces'").map((r) => r.name);
  assert.ok(idx.includes("action_traces_ts"));
  assert.ok(idx.includes("action_traces_trace"));
  assert.ok(idx.includes("action_traces_cat_ts"));
  assert.ok(idx.includes("action_traces_status_ts"));

  const now = Date.now();
  recordTrace(db, { trace_id: "old:1", category: "push", stage: "deliver", status: "done", summary: "旧记录", ts: now - 31 * 86_400_000 });
  recordTrace(db, { trace_id: "fresh:1", category: "push", stage: "deliver", status: "done", summary: "新记录", ts: now });
  const pruned = cleanupDaily(db, now);
  assert.equal(pruned.action_traces, 1);
  assert.equal(db.one<{ n: number }>("SELECT COUNT(*) AS n FROM action_traces")!.n, 1);
  db.close();
});

test("recordTrace is fail-safe, enforces non-empty blocker_reason, normalizes trace_id, and scrubs secrets & sensitive keys", async () => {
  const { db } = await ambientHome("traces-sanitize");

  // Dynamically assembled synthetic secret strings so static leak scans stay clean.
  const fakeApiKey = ["sk", "ant", "fake0123456789abcdef012345"].join("-");
  const fakeGhToken = ["ghp", "abcdefghijklmnopqrstuvwxyz012345"].join("_");
  const fakeBearer = ["Bearer", "eyJhbGciOiJIUzI1NiJ9.fakePayload.fakeSig"].join(" ");

  const id1 = recordTrace(db, {
    trace_id: "bad/../path%20#1",
    category: "guard",
    actor: "main",
    stage: "deny",
    status: "blocked",
    summary: `拦截了携带 ${fakeApiKey} 与 ${fakeBearer} 的请求`,
    reason: `api_key=${fakeGhToken}`,
    detail: {
      rule: "hard_redline",
      password: "super-secret-password",
      birth: "1990-01-01 08:00 虚构生辰",
      raw_input: "cat secrets.env",
      self_content: "私密日记全文绝不可落盘",
      cmd: "echo secret",
      safe_flag: true,
    },
  });
  assert.ok(id1 != null);

  // Forced non-empty blocker_reason when omitted on queued/blocked/failed
  recordTrace(db, { trace_id: "force:queued", category: "lens", stage: "enqueue", status: "queued", summary: "镜头入队" });
  recordTrace(db, { trace_id: "force:blocked", category: "lens", stage: "ready_check", status: "blocked", summary: "" });
  recordTrace(db, { trace_id: "force:failed", category: "task", stage: "finish", status: "failed", summary: "执行失败" });

  const row1 = db.one<Record<string, unknown>>("SELECT * FROM action_traces WHERE id = ?", id1)!;
  const tid = String(row1.trace_id);
  assert.ok(!/[\\/%?#\s]|\.\./.test(tid), `normalized trace_id must be path-safe, got ${tid}`);
  assert.ok(!String(row1.summary).includes(fakeApiKey));
  assert.ok(!String(row1.summary).includes("fakePayload"));
  assert.ok(!String(row1.reason).includes(fakeGhToken));
  assert.ok(String(row1.blocker_reason ?? "").length > 0);
  const detailStr = String(row1.detail_json ?? "");
  assert.ok(!detailStr.includes("super-secret-password"));
  assert.ok(!detailStr.includes("虚构生辰"));
  assert.ok(!detailStr.includes("私密日记全文"));
  assert.ok(!detailStr.includes("cat secrets.env"));
  assert.equal(JSON.parse(detailStr).safe_flag, true);
  assert.equal(JSON.parse(detailStr).birth, "[已省略]");

  for (const tidCheck of ["force:queued", "force:blocked", "force:failed"]) {
    const step = latestTraceStep(db, tidCheck);
    assert.ok(step && step.blocker_reason && step.blocker_reason.trim().length > 0, `${tidCheck} must have non-empty blocker_reason`);
  }

  // Sanitizer directly
  assert.ok(!sanitizeTraceText(`token=${fakeGhToken}`).includes(fakeGhToken));

  // Fail-safe on null and closed DB
  assert.equal(recordTrace(null, { trace_id: "x", category: "push", stage: "enqueue", status: "done", summary: "ok" }), null);
  db.close();
  assert.equal(recordTrace(db, { trace_id: "x", category: "push", stage: "enqueue", status: "done", summary: "ok" }), null);
});

test("glue layer #1 (triage): start missing model, classify done/skip, and model-failure fallback write traces", async () => {
  const { db } = await ambientHome("traces-triage", {
    "people.yaml": "owner:\n  name: 小测\n  ids:\n    feishu: ou_ownerfake001\n",
    "gate.yaml": "attention:\n  wait_minutes: 0\n  escalate_wait_minutes: 0\n",
  });

  // Start without model -> blocked trace with action_hint settings:models
  const noModel = new Triage({ notice: () => {} });
  noModel.start();
  noModel.stop();
  const startTraces = listTraceGroups(db, { category: "triage", status: "blocked" });
  assert.ok(startTraces.traces.some((t) => t.stage === "start" && t.action_hint === "settings:models"));

  // Pending messages -> classify with model
  run(
    "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, raw_json, domain, triage_status) VALUES(?,?,?,?,?,?,?,?,?,?)",
    "om_tr_1", "feishu:group", "oc_fake_grp1", "ou_other001", "other", Date.now() - 10_000, "@小测 合同什么时候签？",
    JSON.stringify({ sender_name: "甲", chat_name: "虚构群", mentions: ["ou_ownerfake001"] }), "work", "pending",
  );
  const t = new Triage({
    notice: () => {},
    complete: async () => ({ items: [{ i: 0, action: "notify", why: "需要确认时间" }], events: [] }),
  });
  await t.tick();

  const allTriage = listTraceGroups(db, { category: "triage" });
  assert.ok(allTriage.traces.some((tr) => tr.stage === "classify" && tr.status === "done" && tr.duration_ms != null));

  // Model error -> failed step + rule fallback
  run(
    "INSERT INTO messages(id, surface, chat_id, sender_id, sender_kind, ts, text, raw_json, domain, triage_status) VALUES(?,?,?,?,?,?,?,?,?,?)",
    "om_tr_2", "feishu:group", "oc_fake_grp1", "ou_other001", "other", Date.now() - 5_000, "普通聊天",
    JSON.stringify({ sender_name: "甲", chat_name: "虚构群", mentions: [] }), "work", "pending",
  );
  const tFail = new Triage({
    notice: () => {},
    complete: async () => { throw new Error("upstream 503"); },
  });
  await tFail.tick();
  const failRows = db.all<{ stage: string; status: string; blocker_reason: string | null }>(
    "SELECT stage, status, blocker_reason FROM action_traces WHERE category='triage' AND status='failed'",
  );
  assert.ok(failRows.some((r) => r.stage === "classify" && (r.blocker_reason ?? "").includes("upstream 503")));
  db.close();
});

test("glue layer #2 (push / outbox / scheduler quiet_defer): missing admin_chat blocker, unrouted blocker, deliver receipt, and quiet_defer", async () => {
  const h = await w1dHome("traces-push");
  const db = openDb(h.db);
  const feishu = fakeChannel("feishu", (r) => {
    if (r.target.to === "chat:admin") return { ok: false, error: "no chat for target", retry: false };
    return { ok: true, msg_id: "om_sent_ok1" };
  });
  unregisterChannel("feishu");
  registerChannel(feishu);

  try {
    const ob = new Outbox(db);
    const idAdmin = outboxEnqueue(db, { channel: "feishu", target: { to: "chat:admin" }, payload: "测试管理通知" });
    const idNoPlugin = outboxEnqueue(db, { channel: "missing_chan", target: { chat: "x" }, payload: "无插件消息" });
    const idOk = outboxEnqueue(db, { channel: "feishu", target: { chat: "oc_ok_chat1" }, payload: "正常送达" });
    await ob.drain();

    const adminTimeline = getTraceTimeline(db, `push:outbox:${idAdmin}`);
    assert.ok(adminTimeline);
    assert.equal(adminTimeline.trace.status, "blocked");
    assert.match(adminTimeline.trace.blocker_reason ?? "", /admin_chat/);
    assert.equal(adminTimeline.trace.action_hint, "settings:config:channels.yaml");

    const unroutedTimeline = getTraceTimeline(db, `push:outbox:${idNoPlugin}`);
    assert.ok(unroutedTimeline);
    assert.equal(unroutedTimeline.trace.status, "blocked");
    assert.equal(unroutedTimeline.trace.action_hint, "settings:connectors");

    const okTimeline = getTraceTimeline(db, `push:outbox:${idOk}`);
    assert.ok(okTimeline);
    assert.equal(okTimeline.trace.status, "done");
    assert.ok(okTimeline.trace.refs.includes("om_sent_ok1"));

    // Push queue night deferral
    const push = new Push({ db });
    const night = wallTime(2026, 12, 2, 23, 30);
    const pid = pushEnqueue(db, { cat: "notice", ref: "notice:night1", text: "夜间测试提醒" }, night);
    await push.drain(night);
    const pushTimeline = getTraceTimeline(db, `push:${pid}`);
    assert.ok(pushTimeline);
    assert.ok(pushTimeline.steps.some((s) => s.stage === "enqueue"));
    assert.ok(pushTimeline.steps.some((s) => s.stage === "quiet_defer" && s.status === "queued" && !!s.blocker_reason));
  } finally {
    unregisterChannel("feishu");
    db.close();
  }

  // Scheduler active-conversation quiet_defer trace
  const { db: sdb } = await ambientHome("traces-schedule", {
    "jobs.yaml": 'morning: { every: day, at: "08:30", do: morning }\n',
    "gate.yaml": 'push:\n  quiet_minutes: 5\n  max_delay_minutes: 30\n  night: { from: "22:30", to: "07:30" }\n',
  });
  try {
    const dueAt = wallTime(2026, 12, 3, 8, 30);
    const sched = new Scheduler({
      now: () => dueAt + 1_000,
      onFire: () => {},
    });
    sched.syncJobs();
    sdb.run("UPDATE timers SET due_at = ? WHERE kind = 'schedule'", dueAt);
    // Simulate a running run on console:main right at 08:30 so scheduler defers
    sdb.run(
      "INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES ('r_active_1', 'console:main', 'console:main', 'main', 'chat', 'running', ?)",
      dueAt - 10_000,
    );
    sched.tick();
    const deferRows = sdb.all<{ stage: string; status: string; blocker_reason: string | null }>(
      "SELECT stage, status, blocker_reason FROM action_traces WHERE category='push' AND stage='quiet_defer'",
    );
    assert.ok(deferRows.length >= 1);
    assert.equal(deferRows[0]!.status, "queued");
    assert.ok(deferRows[0]!.blocker_reason && deferRows[0]!.blocker_reason.length > 0);
  } finally {
    sdb.close();
  }
});

test("glue layer #3 (approval): draft, unusable-draft downgrade, not_me block, approve receipt, and expire", async () => {
  const h = await w1dHome("traces-approval");
  const db = openDb(h.db);
  const feishu = fakeChannel("feishu");
  unregisterChannel("feishu");
  registerChannel(feishu);
  db.run(
    "INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'phone', ?, ?), (?, 'node', 'mac', ?, ?)",
    CLIENT_ID, Buffer.alloc(32, 1), Date.now(), NODE_ID, Buffer.alloc(32, 2), Date.now(),
  );

  try {
    // 1. Unusable draft downgraded to reminder -> blocked validate trace
    const badId = submitApproval(db, {
      kind: "send",
      title: "回复虚构群",
      draft: "Antigravity 本轮未返回文本内容，请重试",
      channel: "feishu",
      target: { chat: "oc_fake_01" },
      origin_lane: "triage",
    });
    const badTrace = getTraceTimeline(db, `approval:${badId}`);
    assert.ok(badTrace);
    assert.ok(badTrace.steps.some((s) => s.stage === "validate" && s.status === "blocked" && !!s.blocker_reason));

    // 2. Normal send approval -> node not_me blocked -> client approve -> outbox deliver -> done
    const ob = new Outbox(db);
    const okId = submitApproval(db, {
      kind: "send",
      title: "回复虚构同事",
      draft: "周五下午同步方案",
      channel: "feishu",
      target: { chat: "oc_fake_01" },
      origin_lane: "console:main",
    });
    const denied = decide(db, okId, { by: { kind: "device", device_id: NODE_ID }, decision: "approve" });
    assert.equal(denied.ok, false);
    const approved = decide(db, okId, { by: { kind: "device", device_id: CLIENT_ID }, decision: "approve" });
    assert.equal(approved.ok, true);
    assert.equal(getTraceTimeline(db, `approval:${okId}`)?.trace.status, "running");
    await ob.drain();

    const okTrace = getTraceTimeline(db, `approval:${okId}`);
    assert.ok(okTrace);
    assert.ok(okTrace.steps.some((s) => s.stage === "draft" && s.status === "queued"));
    assert.ok(okTrace.steps.some((s) => s.stage === "decide" && s.status === "blocked"));
    assert.ok(okTrace.steps.some((s) => s.stage === "deliver" && s.status === "done"));
    assert.equal(okTrace.trace.status, "done");
    // Ensure raw draft text was not leaked into detail_json
    assert.ok(!JSON.stringify(okTrace.steps).includes("周五下午同步方案"));

    // 3. Expire sweep
    const expId = submitApproval(db, {
      kind: "send",
      title: "即将过期审批",
      draft: "草稿",
      channel: "feishu",
      target: { chat: "oc_fake_02" },
      origin_lane: "console:main",
    });
    db.run("UPDATE approvals SET expires_at = ? WHERE id = ?", Date.now() - 1000, expId);
    sweepApprovals(db, Date.now());
    const expTrace = getTraceTimeline(db, `approval:${expId}`);
    assert.ok(expTrace);
    assert.ok(expTrace.steps.some((s) => s.stage === "close" && s.status === "failed" && !!s.blocker_reason));
  } finally {
    unregisterChannel("feishu");
    db.close();
  }
});

test("glue layer #4 (lens): unready executor writes deduped blocked trace with settings:models, ready run completes without leaking birth/reading text", async () => {
  const BIRTH_LINE = 'birth: { calendar: solar, date: "1992-05-18", time: "06:40", gender: female, longitude: 120.1, timezone: 8 }\n';
  const { h, db } = await ambientHome("traces-lens", {
    "people.yaml": "owner:\n  name: 小测\n",
    "self.yaml": BIRTH_LINE,
  });
  await ensureConfigRepo(h.config);
  writeFileSync(join(h.config, "people.yaml"), "owner:\n  name: 小测\n");
  writeFileSync(join(h.config, "self.yaml"), BIRTH_LINE);
  loadAll();
  await ensureAgentHome(db, h.agentHome, undefined, "test");

  try {
    // No runner installed yet -> requestReading queues, kickLens records blocked ready_check (deduped)
    setLensRunner(undefined);
    const rid = requestReading({ lens: "liuyao", question: "项目排期节奏", method: "cast", requestedBy: "owner" });
    assert.ok(rid > 0);

    kickLens();
    kickLens(); // repeated tick must deduplicate identical blocked step
    const blockedTimeline = getTraceTimeline(db, `lens:${rid}`);
    assert.ok(blockedTimeline);
    assert.equal(blockedTimeline.trace.status, "blocked");
    assert.equal(blockedTimeline.trace.action_hint, "settings:models");
    assert.equal(blockedTimeline.steps.filter((s) => s.stage === "ready_check" && s.status === "blocked").length, 1);

    // Now install nodeLensRunner with an offline node -> still blocked with executor guidance
    const nodes = new NodeRegistry({ db, hubSha: () => "hubsha0001", tools: nodeTools });
    const engine = new TaskEngine({ db, h, nodes });
    const plugin = mkdtempSync(join(tmpdir(), "sbot-trace-lens-"));
    const nr = nodeLensRunner({ db, nodes, engine, plugin });
    setLensRunner(nr.run, "test", nr.ready, nr.status);
    kickLens();
    const nodeBlocked = getTraceTimeline(db, `lens:${rid}`);
    assert.ok(nodeBlocked);
    assert.equal(nodeBlocked.trace.status, "blocked");
    assert.equal(nodeBlocked.trace.action_hint, "settings:models");

    // Now provide a ready stub runner and verify completion + zero privacy leak
    const SECRET_READING = "私密解读全文_1992-05-18_不可进审计表";
    setLensRunner(
      async () => ({
        reading: SECRET_READING,
        claims: [{ claim: "下周先收敛范围", look_for: "范围确认", revisit_at: "2026-12-20" }],
      }),
      "test",
      () => null,
    );
    kickLens();
    await new Promise((r) => setTimeout(r, 80));
    const doneTimeline = getTraceTimeline(db, `lens:${rid}`);
    assert.ok(doneTimeline);
    assert.equal(doneTimeline.trace.status, "done");
    const serialized = JSON.stringify(doneTimeline);
    assert.ok(!serialized.includes("1992-05-18"), "birth info must never appear in lens traces");
    assert.ok(!serialized.includes(SECRET_READING), "full reading text must never appear in lens traces");
  } finally {
    setLensRunner(undefined);
    db.close();
  }
});

test("glue layer #5 (task): 422 unavailable executor blocked, offline waiting_node, open session, tool error, and turn_end done", async () => {
  const { h, db } = await ambientHome("traces-task");
  await ensureConfigRepo(h.config);
  loadAll();

  const nodes = new NodeRegistry({ db, hubSha: () => "hubsha0002", tools: nodeTools });
  const engine = new TaskEngine({ db, h, nodes });
  const api = createApi({
    db,
    blobs: h.blobs,
    hubSha: () => "hubsha0002",
    authorize,
    tasks: engine,
    node: nodeRoutes({ blobs: h.blobs, nodes, engine }),
  });

  // 1. Online node only has claude; requesting explicit agy executor fails 422 and writes blocked trace
  const nodePeer: NodePeer = {
    async request(_m, path, body): Promise<Res> {
      const b = (body ?? {}) as Record<string, unknown>;
      if (path === "/node/v1/sessions") {
        return { t: "res", id: 0, status: 200, body: { session_ref: `sess-${String(b.task_id)}`, workdir: "/tmp/demo" } };
      }
      return { t: "res", id: 0, status: 200, body: {} };
    },
  };
  const hello: Hello = {
    version: PROTOCOL.current,
    sha: "nodesha0002",
    os: "linux",
    agents: [{ kind: "claude", version: "1.0.0" }],
    capabilities: { claude: { steer: true, resume: true, permissions: true, ask: true } },
    quotas: {},
    cwd: "/tmp/demo",
    app_version: "0.4.0",
    sessions: [],
  };
  await api.dispatch({ t: "req", id: ++reqId, method: "POST", path: "/node/v1/hello", body: hello }, { device_id: NODE_ID, role: "node", peer: nodePeer });

  assert.throws(
    () => engine.start({ goal: "尝试指定未安装的执行器", agent: "agy", node: NODE_ID }),
    (err: unknown) => (err as { status?: number })?.status === 422,
  );
  const blockedTasks = listTraceGroups(db, { category: "task", status: "blocked" });
  assert.ok(blockedTasks.traces.some((tr) => tr.stage === "dispatch" && tr.action_hint === "settings:models"));

  // 2. Normal task dispatch -> open session -> tool error -> turn_end ok
  const started = await engine.start({ goal: "补全行为审计单测", node: NODE_ID, agent: "claude" });
  assert.equal("id" in started, true);
  if (!("id" in started)) return;
  const tid = started.id;
  await new Promise((r) => setTimeout(r, 40));

  // Report tool error + turn_end ok
  await api.dispatch(
    {
      t: "req",
      id: ++reqId,
      method: "POST",
      path: `/node/v1/tasks/${tid}/events`,
      body: {
        attempt: 1,
        from_seq: 0,
        events: [
          { seq: 0, ts: Date.now(), e: { k: "tool_start", item: "c1", name: "bash", args: { cmd: "npm test" } } },
          { seq: 1, ts: Date.now() + 5, e: { k: "tool_end", item: "c1", ok: false, result: "exit 1" } },
          { seq: 2, ts: Date.now() + 10, e: { k: "turn_end", stop: "done" } },
        ],
      },
    },
    { device_id: NODE_ID, role: "node", peer: nodePeer },
  );

  const taskTimeline = getTraceTimeline(db, `task:${tid}`);
  assert.ok(taskTimeline);
  assert.ok(taskTimeline.steps.some((s) => s.stage === "dispatch"));
  assert.ok(taskTimeline.steps.some((s) => s.stage === "execute" && s.status === "running"));
  assert.ok(taskTimeline.steps.some((s) => s.stage === "tool" && s.status === "running"));
  assert.equal(taskTimeline.trace.status, "done");

  // 3. Offline waiting_node task (default "local" node is offline) writes blocked trace
  const waitTask = engine.start({ goal: "等离线节点" });
  await new Promise((r) => setTimeout(r, 40));
  const waitTimeline = getTraceTimeline(db, `task:${waitTask.id}`);
  assert.ok(waitTimeline);
  assert.equal(waitTimeline.trace.status, "blocked");
  assert.equal(waitTimeline.trace.stage, "waiting_node");
  assert.equal(waitTimeline.trace.action_hint, "settings:devices");
  db.close();
});

test("glue layer #6 (guard): callTool commandGuard / selfGuard / pass + classifyNative write sanitized traces", async () => {
  const h = await w1dHome("traces-guard");
  const db = openDb(h.db);
  mkdirSync(join(h.agentHome, "self"), { recursive: true });
  writeFileSync(join(h.agentHome, "self", "rhythm.md"), "虚构私人作息内容_不可进轨迹\n");

  const mkCtx = (src: string, runId: string): ToolCtx => {
    db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES (?, 'console:main', 'console:main', 'main', 'chat', 'running', ?)", runId, Date.now());
    return { db, h, run_id: runId, lane: "console:main", src, col: colOf(src), turn: { channel: "client", surface: "client", src }, replies: 0 };
  };

  try {
    // 1. commandGuard hard redline block via callTool(read_file -> secrets.env)
    const ownerCtx = mkCtx("owner@client", "r_guard_1");
    const rHard = await callTool(toolNamed("read_file")!, { path: h.secrets }, ownerCtx);
    assert.match(rHard, /拒绝/);

    // 2. selfGuard block via others column calling memory_read on self/
    const otherCtx = mkCtx("other@feishu:group", "r_guard_2");
    const rSelf = await callTool(toolNamed("memory_read")!, { path: "self/rhythm.md" }, otherCtx);
    assert.match(rSelf, /看|读|不|拒/);

    // 3. classifyNative allow & deny with trace context (must not leak rawInput)
    const dAllow = classifyNative(
      { kind: "read", title: "Read file", rawInput: { path: "/tmp/demo-safe.txt", content: "不应落盘的正文内容" } },
      { col: "typed", lane: "console:main", mode: "bold", workspaceDir: "/tmp", sbotHome: h.root, ownTool: false, trace: { db, traceId: "guard:native:1", runId: "r_guard_1" } },
    );
    assert.equal(dAllow.act, "allow");

    const dDeny = classifyNative(
      { kind: "execute", title: "Run command", rawInput: { command: `cat ${h.secrets}` } },
      { col: "typed", lane: "console:main", mode: "bold", workspaceDir: "/tmp", sbotHome: h.root, ownTool: false, trace: { db, traceId: "guard:native:2", runId: "r_guard_1" } },
    );
    assert.equal(dDeny.act, "deny");

    const guardRes = listTraceGroups(db, { category: "guard" });
    assert.ok(guardRes.traces.length >= 3);
    assert.ok(guardRes.blocked_count >= 2);
    const dumped = JSON.stringify(guardRes);
    assert.ok(!dumped.includes("不应落盘的正文内容"), "raw file body must not appear in guard traces");
    assert.ok(!dumped.includes("虚构私人作息内容"), "self/ content must not appear in guard traces");
  } finally {
    db.close();
  }
});

test("read-only API: GET /api/v1/traces, GET /api/v1/traces/:traceId, role wall (node=403), and trace_summary counts", async () => {
  const { h, db } = await ambientHome("traces-api");
  db.run(
    "INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'desktop', ?, ?), (?, 'node', 'mac', ?, ?)",
    CLIENT_ID, Buffer.alloc(32, 7), Date.now(), NODE_ID, Buffer.alloc(32, 8), Date.now(),
  );
  const api = createApi({ db, blobs: h.blobs, hubSha: () => "testsha", authorize, pump: { beatMs: 0 } });

  const t0 = Date.now() - 5000;
  recordTrace(db, { trace_id: "lens:101", category: "lens", actor: "lens", stage: "enqueue", status: "queued", summary: "排入紫微解读", refs: ["reading:101", "matter:9"], ts: t0 });
  recordTrace(db, { trace_id: "lens:101", category: "lens", actor: "lens", stage: "ready_check", status: "blocked", summary: "缺少可用断网执行器", blocker_reason: "本机节点离线", action_hint: "settings:models", refs: ["reading:101"], ts: t0 + 100 });
  recordTrace(db, { trace_id: "task:t_ok", category: "task", actor: "claude", stage: "dispatch", status: "running", summary: "派发给 claude", refs: ["task:t_ok", "matter:9"], ts: t0 + 200 });
  recordTrace(db, { trace_id: "task:t_ok", category: "task", actor: "claude", stage: "finish", status: "done", summary: "任务完成", duration_ms: 1450, refs: ["task:t_ok"], ts: t0 + 1650 });
  recordTrace(db, { trace_id: "push:99", category: "push", actor: "outbox", stage: "deliver", status: "failed", summary: "发送超时", blocker_reason: "上游 504", ts: t0 + 2000 });

  // List all
  const resAll = await api.dispatch(mkReq("GET", "/api/v1/traces"), CLIENT);
  assert.equal(resAll.status, 200);
  const parsedAll = TracesRes.parse(resAll.body);
  assert.equal(parsedAll.traces.length, 3);
  assert.equal(parsedAll.blocked_count, 1);
  assert.equal(parsedAll.failed_count, 1);
  assert.equal(parsedAll.counts.done, 1);

  // Filter status=issues
  const resIssues = await api.dispatch(mkReq("GET", "/api/v1/traces", { status: "issues" }), CLIENT);
  assert.equal(resIssues.status, 200);
  const parsedIssues = TracesRes.parse(resIssues.body);
  assert.deepEqual(parsedIssues.traces.map((x) => x.trace_id).sort(), ["lens:101", "push:99"]);

  // Filter category=lens
  const resLens = await api.dispatch(mkReq("GET", "/api/v1/traces", { category: "lens" }), CLIENT);
  assert.equal(TracesRes.parse(resLens.body).traces.length, 1);

  // Filter ref=matter:9
  const resRef = await api.dispatch(mkReq("GET", "/api/v1/traces", { ref: "matter:9" }), CLIENT);
  assert.deepEqual(TracesRes.parse(resRef.body).traces.map((x) => x.trace_id).sort(), ["lens:101", "task:t_ok"]);

  // Limit
  const resLim = await api.dispatch(mkReq("GET", "/api/v1/traces", { limit: "1" }), CLIENT);
  assert.equal(TracesRes.parse(resLim.body).traces.length, 1);

  // Detail timeline
  const resDetail = await api.dispatch(mkReq("GET", "/api/v1/traces/lens:101"), CLIENT);
  assert.equal(resDetail.status, 200);
  const detail = TraceDetailRes.parse(resDetail.body);
  assert.equal(detail.trace.trace_id, "lens:101");
  assert.equal(detail.trace.status, "blocked");
  assert.equal(detail.steps.length, 2);
  assert.equal(detail.steps[0]!.stage, "enqueue");
  assert.equal(detail.steps[1]!.stage, "ready_check");

  // Missing trace -> 404
  const res404 = await api.dispatch(mkReq("GET", "/api/v1/traces/does_not_exist"), CLIENT);
  assert.equal(res404.status, 404);

  // Role wall: node device is rejected with 403
  const resNode = await api.dispatch(mkReq("GET", "/api/v1/traces"), NODE);
  assert.equal(resNode.status, 403);

  // countActiveBlockers matches status trace_summary contract
  const summary = countActiveBlockers(db);
  assert.equal(summary.blocked, 1);
  assert.equal(summary.failed, 1);
  db.close();
});
