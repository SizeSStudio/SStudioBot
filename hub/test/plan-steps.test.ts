// Hub integration tests for Issue #195 live plan steps:
// 1. Background task k="plan" persistence (v5 steps_json), redaction, whole-list overwrite, change_log emit, and lens privacy skip.
// 2. Main conversation AgyAcpRunner sessionUpdate="plan" -> Dispatcher single in-place kind="plan" run_item + status finalization.
// Fictional test data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Req, Res } from "../../protocol/frames.ts";
import type { Hello } from "../../protocol/node/hello.ts";
import { PROTOCOL } from "../../protocol/version.ts";
import { ambientHome, tempHome } from "./helpers.ts";
import { createApi, type DispatchCaller } from "../src/api/index.ts";
import { itemView, taskView } from "../src/api/views.ts";
import { loadAll, useConfigDir } from "../src/config/load.ts";
import { openDb, type Row } from "../src/db/db.ts";
import { LATEST } from "../src/db/migrate.ts";
import { Dispatcher } from "../src/dispatch.ts";
import { ingest } from "../src/inbox.ts";
import { AgyAcpRunner } from "../src/runner/agy-acp.ts";
import type { ItemEvent, Runner } from "../src/runner/types.ts";
import { authorize } from "../src/link/roles.ts";
import { NodeRegistry } from "../src/tasks/nodes.ts";
import { TaskEngine } from "../src/tasks/engine.ts";
import { nodeRoutes } from "../src/tasks/node-api.ts";
import { nodeTools } from "../src/tasks/tools.ts";
import { refreshKnown } from "../src/tools/redact.ts";
import type { ToolCtx } from "../src/tools/registry.ts";
import type { NodePeer } from "../src/link/session.ts";

const DEMO_SECRET = "zz-plan-fictional-secret-987654";

class MockNode implements NodePeer {
  readonly id: string;
  constructor(id: string) { this.id = id; }
  async request(method: Req["method"], path: string, body: unknown): Promise<Res> {
    if (method === "POST" && path === "/node/v1/sessions") {
      const b = body as { task_id: string; attempt: number; cwd: string };
      return { t: "res", id: 0, status: 200, body: { session_ref: `sess-${b.task_id}-${b.attempt}`, workdir: b.cwd } } as Res;
    }
    return { t: "res", id: 0, status: 200, body: {} } as Res;
  }
}

test("background task k=plan persists redacted steps_json (v5), overwrites in place, emits task ev, and skips lens profile tasks", async () => {
  const { h, db } = await ambientHome("plan-task", {}, `DEMO_PLAN_KEY=${DEMO_SECRET}\n`);
  useConfigDir(h.config);
  loadAll();
  refreshKnown();
  assert.equal(db.userVersion(), LATEST);

  const nodes = new NodeRegistry({ db, hubSha: () => "hubsha1111", tools: nodeTools });
  const tasks = new TaskEngine({ db, h, nodes });
  const api = createApi({
    db,
    blobs: h.blobs,
    hubSha: () => "hubsha1111",
    authorize,
    tasks,
    node: nodeRoutes({ blobs: h.blobs, nodes, engine: tasks }),
  });
  const peer = new MockNode("n-plan");
  const nodeCaller: DispatchCaller = { device_id: "n-plan", role: "node", peer };

  const hello: Hello = {
    version: PROTOCOL.current,
    sha: "testsha0000",
    os: "darwin",
    agents: [{ kind: "codex", version: "1.0" }],
    capabilities: { codex: { steer: true, resume: true, rewind: false, permissions: true, ask: false } },
    sessions: [],
    quotas: {},
    cwd: "/tmp/demo",
    app_version: "0.4.0",
    max_parallel: 2,
  };
  assert.equal((await api.dispatch({ t: "req", id: 1, method: "POST", path: "/node/v1/hello", body: hello }, nodeCaller)).status, 200);

  const t = tasks.start({ goal: "贯通分步骤清单", node: "n-plan", agent: "codex", origin_lane: "console:main" });
  const tid = String(t.id);
  await tasks.idle();

  // Wait for openTaskSession to finish writing session_ref & status='running' before clearing change_log
  for (let i = 0; i < 60; i++) {
    const cur = db.one<Row>("SELECT attempt, session_ref, status FROM tasks WHERE id = ?", tid)!;
    if (Number(cur.attempt) >= 1 && cur.session_ref && cur.status === "running") break;
    await new Promise((r) => setTimeout(r, 15));
  }
  const settled = db.one<Row>("SELECT attempt, session_ref, status FROM tasks WHERE id = ?", tid)!;
  const attempt = Number(settled.attempt);
  assert.ok(attempt >= 1 && Boolean(settled.session_ref) && settled.status === "running");

  db.raw.exec("DELETE FROM change_log");
  const r1 = await api.dispatch({
    t: "req", id: 2, method: "POST", path: `/node/v1/tasks/${tid}/events`,
    body: {
      attempt,
      from_seq: 0,
      events: [{
        seq: 0,
        ts: Date.now(),
        e: {
          k: "plan",
          steps: [
            { title: "核对协议变更", status: "done" },
            { title: `携带秘密 ${DEMO_SECRET} 跑测试`, status: "in_progress" },
            { title: "验收截图", status: "pending" },
          ],
        },
      }],
    },
  }, nodeCaller);
  assert.equal(r1.status, 200);

  const row1 = db.one<Row>("SELECT * FROM tasks WHERE id = ?", tid)!;
  const view1 = taskView(h.blobs, row1, db);
  assert.equal(view1.steps?.length, 3);
  assert.equal(view1.steps?.[0]?.status, "done");
  assert.equal(view1.steps?.[1]?.status, "in_progress");
  assert.equal(view1.steps?.[1]?.title.includes(DEMO_SECRET), false, "plan step titles must be redacted before storage");
  const cl1 = db.all<{ entity: string; ref: string }>("SELECT entity, ref FROM change_log WHERE entity = 'task' AND ref = ?", tid);
  assert.equal(cl1.length, 1, "first plan update emits task change_log event");

  // Posting identical steps again should NOT emit redundant change_log churn
  const rDup = await api.dispatch({
    t: "req", id: 3, method: "POST", path: `/node/v1/tasks/${tid}/events`,
    body: {
      attempt,
      from_seq: 1,
      events: [{
        seq: 1,
        ts: Date.now(),
        e: {
          k: "plan",
          steps: [
            { title: "核对协议变更", status: "done" },
            { title: `携带秘密 ${DEMO_SECRET} 跑测试`, status: "in_progress" },
            { title: "验收截图", status: "pending" },
          ],
        },
      }],
    },
  }, nodeCaller);
  assert.equal(rDup.status, 200);
  const clDup = db.all<{ entity: string }>("SELECT entity FROM change_log WHERE entity = 'task' AND ref = ?", tid);
  assert.equal(clDup.length, 1, "identical plan snapshot does not re-emit task event");

  // Second distinct plan snapshot overwrites whole list in place
  const r2 = await api.dispatch({
    t: "req", id: 4, method: "POST", path: `/node/v1/tasks/${tid}/events`,
    body: {
      attempt,
      from_seq: 2,
      events: [{
        seq: 2,
        ts: Date.now(),
        e: {
          k: "plan",
          steps: [
            { title: "核对协议变更", status: "done" },
            { title: "补齐单测", status: "done" },
          ],
        },
      }],
    },
  }, nodeCaller);
  assert.equal(r2.status, 200);
  const view2 = taskView(h.blobs, db.one<Row>("SELECT * FROM tasks WHERE id = ?", tid)!, db);
  assert.deepEqual(view2.steps, [
    { title: "核对协议变更", status: "done" },
    { title: "补齐单测", status: "done" },
  ]);
  const cl2 = db.all<{ entity: string }>("SELECT entity FROM change_log WHERE entity = 'task' AND ref = ?", tid);
  assert.equal(cl2.length, 2);

  // Privacy guard: profile task (e.g. lens) ignores k="plan"
  db.kvSet(`task.profile:${tid}`, "lens");
  const r3 = await api.dispatch({
    t: "req", id: 5, method: "POST", path: `/node/v1/tasks/${tid}/events`,
    body: {
      attempt,
      from_seq: 3,
      events: [{ seq: 3, ts: Date.now(), e: { k: "plan", steps: [{ title: "私密排盘步骤", status: "in_progress" }] } }],
    },
  }, nodeCaller);
  assert.equal(r3.status, 200);
  const view3 = taskView(h.blobs, db.one<Row>("SELECT * FROM tasks WHERE id = ?", tid)!, db);
  assert.equal(view3.steps?.some((s) => s.title.includes("私密")), false);

  db.close();
});

test("AgyAcpRunner translates sessionUpdate=plan into onItem({ k: 'plan', steps })", async () => {
  const h = tempHome("agy-plan");
  useConfigDir(h.config);
  writeFileSync(join(h.config, "models.yaml"), "harness:\n  kind: agy-acp\n  model: gemini-4-neon\n  thought_level: high\n");
  loadAll();
  const db = openDb(h.db);
  const fakeScript = join(h.root, "fake-agy-plan.mjs");
  writeFileSync(
    fakeScript,
    `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "agy-plan-s1" } });
  } else if (msg.method === "session/set_config_option") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        update: {
          sessionUpdate: "plan",
          entries: [
            { content: "读取上下文", status: "completed", priority: "high" },
            { content: "实现步骤条", status: "in_progress", priority: "high" },
          ],
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        update: {
          sessionUpdate: "plan",
          entries: [
            { content: "读取上下文", status: "completed" },
            { content: "实现步骤条", status: "completed" },
          ],
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "完成了。" } } },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
    "utf8",
  );

  const runner = new AgyAcpRunner(h.pi, {
    spawnFn: ((_bin: string, _args: string[], opts: any) => spawn(process.execPath, [fakeScript], opts)) as typeof spawn,
  });
  const ctx: ToolCtx = {
    db, h, run_id: "r_plan_1", lane: "console:main", src: "client:dev1", col: "typed",
    turn: { channel: "client", surface: "console:chat", lane: "console:main" }, replies: 0,
  };
  const seen: ItemEvent[] = [];
  const res = await runner.run({
    lane: "console:main", role: "main", tier: "chat", system: "test", input: "开始",
    tools: [], ctx, token: "tok", signal: new AbortController().signal,
    onItem: (e) => seen.push(e),
  });
  await runner.close();
  db.close();

  assert.equal(res.stop, "done");
  const plans = seen.filter((e): e is Extract<ItemEvent, { k: "plan" }> => e.k === "plan");
  assert.equal(plans.length, 2);
  assert.deepEqual(plans[0]!.steps, [
    { title: "读取上下文", status: "done" },
    { title: "实现步骤条", status: "in_progress" },
  ]);
  assert.deepEqual(plans[1]!.steps, [
    { title: "读取上下文", status: "done" },
    { title: "实现步骤条", status: "done" },
  ]);
});

test("Dispatcher upserts a single in-place plan run_item per run, redacts secrets, and finalizes status on completion", async () => {
  const { h, db } = await ambientHome("dispatch-plan", {}, `DEMO_PLAN_KEY=${DEMO_SECRET}\n`);
  useConfigDir(h.config);
  loadAll();
  refreshKnown();

  const pushed: ItemEvent[] = [];
  const fakeRunner: Runner = {
    async run(o) {
      o.onItem({
        k: "plan",
        steps: [
          { title: "核对协议", status: "done" },
          { title: `检查 ${DEMO_SECRET}`, status: "in_progress" },
          { title: "收尾", status: "pending" },
        ],
      });
      o.onItem({
        k: "plan",
        steps: [
          { title: "核对协议", status: "done" },
          { title: `检查 ${DEMO_SECRET}`, status: "done" },
          { title: "收尾", status: "in_progress" },
        ],
      });
      o.onItem({ k: "message", text: "已经处理好了。" });
      return {
        output: "已经处理好了。",
        fullText: "已经处理好了。",
        session_ref: "sess-1",
        stop: "done",
        usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 },
        tools: [],
        undelivered: [],
      };
    },
    async steer() { return false; },
  };

  const dispatcher = new Dispatcher({
    db, h, runner: fakeRunner,
    onItem: (_runId, _lane, e) => pushed.push(e),
  });
  ingest(db, {
    lane: "console:main",
    kind: "user",
    source: "client",
    source_msg_id: "dev1:op-plan-1",
    device_id: "dev1",
    payload: { text: "帮我检查方案", ts: Date.now(), owner: true, turn: { channel: "client", surface: "console:chat", lane: "console:main" } },
  });
  dispatcher.kick();
  await dispatcher.idle();

  const planRows = db.all<Row>("SELECT * FROM run_items WHERE lane = 'console:main' AND kind = 'plan'");
  assert.equal(planRows.length, 1, "multiple plan snapshots must update a single run_item in place");
  const iv = itemView(db, h.blobs, planRows[0]!);
  assert.equal(iv.kind, "plan");
  assert.equal(iv.status, "done", "running plan item finalizes to done when run completes");
  assert.ok(iv.ended != null);
  const body = iv.body as { steps: Array<{ title: string; status: string }> };
  assert.equal(body.steps.length, 3);
  assert.equal(body.steps[1]!.status, "done");
  assert.equal(body.steps[1]!.title.includes(DEMO_SECRET), false, "plan item body must be redacted");
  assert.equal(body.steps[2]!.status, "in_progress");
  assert.equal(pushed.filter((e) => e.k === "plan").length, 2, "pump onItem notified for each plan update");

  const cl = db.all<{ entity: string; ref: string }>("SELECT entity, ref FROM change_log WHERE entity = 'item' AND ref = ?", String(planRows[0]!.id));
  assert.ok(cl.length >= 2, "insert + in-place update emit change_log item upserts");

  db.close();
});
