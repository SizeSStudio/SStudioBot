// Regression tests for Dispatcher state machine fixes (Issue #179):
// - BUG-08A: #steer() must respect a pending /new barrier and never inject post-/new messages into the old run.
// - BUG-08B: #command() /new must wait for earlier due inputs on an idle lane instead of jumping ahead of them.
// - BUG-09: #execute() exceptions before runner.run() must mark runs failed and close inbox rows with zero orphans.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { until, w1dHome } from "./w1d-helpers.ts";
import { openDb } from "../src/db/db.ts";
import { ingest, type Ingest } from "../src/inbox.ts";
import { Dispatcher, type DispatchDeps } from "../src/dispatch.ts";
import { registerBuiltinTools } from "../src/tools/builtin.ts";
import { setAdminSink } from "../src/notify.ts";
import type { RunOpts, RunResult, Runner } from "../src/runner/types.ts";

registerBuiltinTools();

type Script = (o: RunOpts, n: number) => Promise<Partial<RunResult>> | Partial<RunResult>;

class ScriptedRunner implements Runner {
  calls: RunOpts[] = [];
  steered: { lane: string; text: string; id: number }[] = [];
  live = new Set<string>();
  script: Script;
  constructor(script: Script = () => ({ output: "好。" })) {
    this.script = script;
  }
  async run(o: RunOpts): Promise<RunResult> {
    const n = this.calls.push(o) - 1;
    this.live.add(o.lane);
    try {
      const r = await this.script(o, n);
      return {
        output: "",
        fullText: r.output ?? "",
        session_ref: o.session_ref ?? `sess-${o.lane}-${n + 1}`,
        stop: "done",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        tools: [],
        undelivered: [],
        ...r,
      };
    } finally {
      this.live.delete(o.lane);
    }
  }
  async steer(lane: string, text: string, id: number) {
    if (!this.live.has(lane)) return false;
    this.steered.push({ lane, text, id });
    return true;
  }
}

async function setup(runner: Runner, extra: Partial<DispatchDeps> = {}) {
  const h = await w1dHome("dispatch-sm", { port: 1 });
  const db = openDb(h.db);
  setAdminSink(() => {});
  const d = new Dispatcher({ db, h, runner, ...extra });
  return { h, db, d, async done() { await d.stop(1000); db.close(); } };
}

let seq = 0;
const mine = (lane: string, text: string, extra: Partial<Ingest> = {}): Ingest => ({
  lane,
  kind: "user",
  source: "client",
  source_msg_id: `sm_${++seq}`,
  payload: { text },
  turn: { channel: "client", surface: "client" },
  device_id: "cli",
  ...extra,
});

test("BUG-08A: #steer() never steers messages queued after a pending /new into the active run", async () => {
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const runner = new ScriptedRunner(async (o, n) => {
    if (n === 0) {
      await firstGate;
      return { output: "旧话题完成", session_ref: "sess-gen1" };
    }
    return { output: "新话题完成", session_ref: "sess-gen2" };
  });
  const s = await setup(runner);
  s.d.start(25);

  ingest(s.db, mine("client:main", "旧话题第一句"));
  await until(() => runner.live.has("client:main"), 5000, "first run active");

  // Message before /new may still be steered into the active run.
  const beforeNew = ingest(s.db, mine("client:main", "旧话题补充"));
  await until(() => runner.steered.some((x) => x.id === beforeNew.id), 5000, "pre-/new steered");

  // Enqueue /new and a post-/new message while gen1 is still running.
  ingest(s.db, mine("client:main", "/new", { kind: "command" }));
  const afterNew = ingest(s.db, mine("client:main", "全新话题开始"));

  // Trigger multiple ticks while gen1 is still active; post-/new must never be steered.
  s.d.kick();
  await new Promise((r) => setTimeout(r, 80));
  s.d.kick();
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(
    runner.steered.some((x) => x.id === afterNew.id),
    false,
    "message queued after /new must not be steered into the active old session",
  );
  assert.equal(
    s.db.one<{ status: string }>("SELECT status FROM inbox WHERE id = ?", afterNew.id)!.status,
    "received",
  );

  // Finish gen1; /new should roll the session and then start gen2 with afterNew only.
  releaseFirst();
  await s.d.idle();

  assert.equal(runner.calls.length, 2);
  assert.match(runner.calls[0]!.input, /旧话题第一句/);
  assert.doesNotMatch(runner.calls[0]!.input, /全新话题开始/);
  assert.equal(runner.calls[1]!.session_ref, undefined, "post-/new run must start a fresh session");
  assert.match(runner.calls[1]!.input, /全新话题开始/);
  assert.equal(
    s.db.one<{ session_ref: string }>("SELECT session_ref FROM sessions WHERE key = 'client:main'")!.session_ref,
    "sess-gen2",
  );
  await s.done();
});

test("BUG-08B: /new on an idle lane waits for earlier due messages before rolling the session", async () => {
  const runner = new ScriptedRunner((_o, n) => ({
    output: `reply-${n + 1}`,
    session_ref: n === 0 ? "sess-gen1" : "sess-gen2",
  }));
  const s = await setup(runner);

  // Seed an existing session on the idle lane.
  s.db.run(
    "INSERT INTO sessions(key, harness, session_ref, generation, surface, tier, status, started, last_active) VALUES ('client:main', 'pi', 'sess-gen1', 1, 'client', 'chat', 'active', 1000, 1000)",
  );

  // Queue msg1, /new, and msg2 BEFORE the dispatcher ticks (exact BUG-08B counterexample).
  ingest(s.db, mine("client:main", "老会话尾巴消息"));
  ingest(s.db, mine("client:main", "/new", { kind: "command" }));
  ingest(s.db, mine("client:main", "新会话首条消息"));

  s.d.start(25);
  await s.d.idle();

  assert.equal(runner.calls.length, 2, "old and new messages must run in separate turns");
  assert.equal(runner.calls[0]!.session_ref, "sess-gen1", "earlier message must stay on the old session");
  assert.match(runner.calls[0]!.input, /老会话尾巴消息/);
  assert.doesNotMatch(runner.calls[0]!.input, /新会话首条消息/);

  assert.equal(runner.calls[1]!.session_ref, undefined, "post-/new message must start a fresh session");
  assert.match(runner.calls[1]!.input, /新会话首条消息/);
  assert.doesNotMatch(runner.calls[1]!.input, /老会话尾巴消息/);

  const sess = s.db.one<{ session_ref: string; generation: number }>(
    "SELECT session_ref, generation FROM sessions WHERE key = 'client:main'",
  )!;
  assert.equal(sess.session_ref, "sess-gen2");
  assert.ok(sess.generation >= 2, "session generation must advance");
  await s.done();
});

test("BUG-08B edge: /new is not blocked by an earlier row whose not_before is in the future", async () => {
  const runner = new ScriptedRunner(() => ({ output: "ok", session_ref: "sess-fresh" }));
  const s = await setup(runner);
  s.db.run(
    "INSERT INTO sessions(key, harness, session_ref, generation, surface, tier, status, started, last_active) VALUES ('client:main', 'pi', 'sess-old', 1, 'client', 'chat', 'active', 1000, 1000)",
  );

  const delayed = ingest(s.db, mine("client:main", "延后重试任务", { kind: "timer", source: "timer", not_before: Date.now() + 60_000 }));
  const cmd = ingest(s.db, mine("client:main", "/new", { kind: "command" }));

  s.d.start(25);
  await until(
    () => s.db.one<{ status: string }>("SELECT status FROM inbox WHERE id = ?", cmd.id)!.status === "done",
    5000,
    "/new should proceed when earlier row is not yet due",
  );
  const sess = s.db.one<{ session_ref: string | null }>("SELECT session_ref FROM sessions WHERE key = 'client:main'")!;
  assert.equal(sess.session_ref, null);
  assert.equal(s.db.one<{ status: string }>("SELECT status FROM inbox WHERE id = ?", delayed.id)!.status, "received");
  await s.done();
});

test("BUG-09: pre-try throw in #execute() (stream/replyTurn) marks run failed and leaves no orphan processing/running", async () => {
  let failStream = true;
  const runner = new ScriptedRunner(() => ({ output: "恢复正常", session_ref: "sess-ok" }));
  const s = await setup(runner, {
    stream: () => {
      if (failStream) throw new Error("simulated pre-try stream init crash");
      return undefined;
    },
  });
  s.d.start(25);

  const row1 = ingest(s.db, mine("client:main", "触发前置异常"));
  await s.d.idle();

  assert.equal(runner.calls.length, 0, "runner.run should not have started after stream() threw");
  const run1 = s.db.one<{ status: string; stop_reason: string | null; error: string | null; ended: number | null }>(
    "SELECT status, stop_reason, error, ended FROM runs ORDER BY started LIMIT 1",
  )!;
  assert.equal(run1.status, "failed");
  assert.equal(run1.stop_reason, "error");
  assert.match(String(run1.error ?? ""), /simulated pre-try stream init crash/);
  assert.ok(run1.ended != null);
  assert.equal(
    s.db.one<{ status: string }>("SELECT status FROM inbox WHERE id = ?", row1.id)!.status,
    "failed",
  );
  assert.equal(
    s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'")!.n,
    0,
    "no orphan running rows",
  );
  assert.equal(
    s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM inbox WHERE status = 'processing'")!.n,
    0,
    "no orphan processing rows",
  );
  assert.equal(
    s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM run_tokens WHERE status = 'active'")!.n,
    0,
    "run token must be revoked on pre-try crash",
  );

  // Subsequent turn on the same lane must proceed cleanly once the fault clears.
  failStream = false;
  const row2 = ingest(s.db, mine("client:main", "后续正常消息"));
  await s.d.idle();
  assert.equal(runner.calls.length, 1);
  assert.equal(
    s.db.one<{ status: string }>("SELECT status FROM inbox WHERE id = ?", row2.id)!.status,
    "done",
  );
  await s.done();
});

test("BUG-09: getBlob() throwing EISDIR before runner.run() still closes run, inbox, and revokes token", async () => {
  const runner = new ScriptedRunner(() => ({ output: "never" }));
  const s = await setup(runner);

  // Create a directory at a valid 64-hex blob path so getBlob() throws EISDIR during pre-run attachment loading.
  const badSha = "a".repeat(64);
  mkdirSync(join(s.h.blobs, badSha), { recursive: true });
  const row = ingest(
    s.db,
    mine("client:main", "附件异常测试", {
      payload: {
        text: "附件异常测试",
        attachments: [{ name: "broken.png", mime: "image/png", blob_ref: `blob:${badSha}` }],
      },
    }),
  );

  s.d.start(25);
  await s.d.idle();

  assert.equal(runner.calls.length, 0);
  assert.equal(
    s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'")!.n,
    0,
  );
  assert.equal(
    s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM inbox WHERE status = 'processing'")!.n,
    0,
  );
  assert.equal(
    s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM run_tokens WHERE status = 'active'")!.n,
    0,
  );
  assert.equal(
    s.db.one<{ status: string }>("SELECT status FROM inbox WHERE id = ?", row.id)!.status,
    "failed",
  );
  const run = s.db.one<{ status: string; stop_reason: string | null; error: string | null }>(
    "SELECT status, stop_reason, error FROM runs ORDER BY started DESC LIMIT 1",
  )!;
  assert.equal(run.status, "failed");
  assert.equal(run.stop_reason, "error");
  assert.match(String(run.error ?? ""), /EISDIR/i);
  await s.done();
});
