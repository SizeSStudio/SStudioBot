// TLA+ Batch A (Issue #178) state-machine race regression tests for node/src/sessions.ts (BUG-07).
// Verifies:
//  1) concurrent turn() on the same ref returns 409 via #turnInFlight and releases on completion;
//  2) startTurn() throwing rolls s.state back to pre-turn state (e.g. 'idle') and persists via #save();
//  3) #postPermission receiving stale:true auto-rejects and restores s.state='running' when no pending permissions remain.
// All data is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sessions } from "../src/sessions.ts";
import { Channel, type AgentAdapter, type Answer, type Caps, type OpenOpts, type PermissionRequest } from "../src/adapters/types.ts";
import type { AgentEvent } from "../../protocol/node/v1.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeAdapter implements AgentAdapter {
  readonly kind = "fake";
  readonly channels = new Map<string, Channel>();
  onExit?: (ref: string, why: string) => void;
  resumeCount = 0;
  startTurnCount = 0;
  readonly responses: { ref: string; id: string; answer: Answer }[] = [];

  onResume?: (ref: string, o: OpenOpts) => Promise<void>;
  onStartTurn?: (ref: string, text: string) => Promise<void>;
  #seq = 0;

  caps(): Caps {
    return { steer: true, resume: true, rewind: false, permissions: true, ask: true };
  }

  async createSession(_o: OpenOpts & { prompt: string }): Promise<string> {
    const ref = `fake-sess-${++this.#seq}`;
    this.channels.set(ref, new Channel());
    return ref;
  }

  async resumeSession(ref: string, o: OpenOpts): Promise<void> {
    this.resumeCount++;
    if (!this.channels.has(ref)) this.channels.set(ref, new Channel());
    if (this.onResume) await this.onResume(ref, o);
  }

  async startTurn(ref: string, text: string): Promise<void> {
    this.startTurnCount++;
    if (this.onStartTurn) await this.onStartTurn(ref, text);
  }

  async steer(_ref: string, _text: string): Promise<boolean> {
    return true;
  }

  async interrupt(_ref: string): Promise<void> {}

  subscribe(ref: string, on: (e: AgentEvent) => void): () => void {
    let ch = this.channels.get(ref);
    if (!ch) {
      ch = new Channel();
      this.channels.set(ref, ch);
    }
    return ch.subscribe(on);
  }

  getPendingPermissions(ref: string): PermissionRequest[] {
    return this.channels.get(ref)?.pending() ?? [];
  }

  async respondToPermission(ref: string, id: string, answer: Answer): Promise<void> {
    this.responses.push({ ref, id, answer });
    this.channels.get(ref)?.respond(id, answer);
  }

  async release(_ref: string): Promise<void> {}

  emit(ref: string, e: AgentEvent) {
    this.channels.get(ref)?.emit(e);
  }

  askPermission(ref: string, title = "确认执行"): Promise<Answer> {
    return this.channels.get(ref)!.request("permission", {
      title,
      detail: { command: "echo hi" },
      options: [
        { id: "allow_once", label: "允许", kind: "allow_once" },
        { id: "reject_once", label: "拒绝", kind: "reject_once" },
      ],
    });
  }
}

async function until(f: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

function makeSessions(opts?: {
  onRequest?: (method: "POST", path: string, body: unknown) => Promise<{ status: number; body?: unknown }>;
}) {
  const dir = mkdtempSync(join(tmpdir(), "sbn-sm-"));
  const adapter = new FakeAdapter();
  const sessions = new Sessions({
    stateDir: dir,
    defaultCwd: dir,
    agents: [{ kind: "fake", caps: adapter.caps(), make: () => adapter }],
    mcpCommand: { command: "node", args: [], ctl: join(dir, "ctl.sock") },
    request: opts?.onRequest ?? (async () => ({ status: 200, body: {} })),
    online: () => true,
    helloTools: () => [],
    onStatus: () => {},
    log: () => {},
  });
  const readSaved = () => JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8")) as {
    sessions: { ref: string; state: string }[];
  };
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  return { dir, adapter, sessions, readSaved, cleanup };
}

test("BUG-07a: startTurn throwing restores s.state to idle and persists sessions.json instead of deadlocking running", async () => {
  const ctx = makeSessions();
  try {
    const opened = await ctx.sessions.open({ task_id: "t1", attempt: 1, agent: "fake", cwd: ctx.dir, prompt: "初始任务" });
    assert.equal(opened.status, 200);
    const ref = (opened.body as { session_ref: string }).session_ref;

    // NodeTurnFinish -> session becomes idle
    ctx.adapter.emit(ref, { k: "turn_end", stop: "done" });
    await until(() => ctx.sessions.get(ref)?.state === "idle");

    // NodeStartTurnThrows
    ctx.adapter.onStartTurn = async () => {
      throw new Error("synthetic startTurn crash");
    };
    await assert.rejects(
      () => ctx.sessions.turn(ref, { text: "第二轮", attempt: 1 }),
      /synthetic startTurn crash/,
    );

    // State must be restored to 'idle' both in memory and persisted on disk
    assert.equal(ctx.sessions.get(ref)?.state, "idle", "in-memory state must roll back to idle");
    const saved = ctx.readSaved().sessions.find((x) => x.ref === ref);
    assert.equal(saved?.state, "idle", "sessions.json must persist rolled-back idle state");

    // Subsequent turn must NOT be blocked with 409 (both s.state and #turnInFlight recovered)
    ctx.adapter.onStartTurn = async () => {};
    const retry = await ctx.sessions.turn(ref, { text: "重试第二轮", attempt: 1 });
    assert.equal(retry.status, 200);
    assert.equal(ctx.sessions.get(ref)?.state, "running");
  } finally {
    ctx.cleanup();
  }
});

test("BUG-07b: concurrent turn() on the same ref during lazy #revive returns 409 and releases #turnInFlight in finally", async () => {
  const ctx = makeSessions();
  try {
    const opened = await ctx.sessions.open({ task_id: "t2", attempt: 1, agent: "fake", cwd: ctx.dir, prompt: "初始" });
    const ref = (opened.body as { session_ref: string }).session_ref;

    ctx.adapter.emit(ref, { k: "turn_end", stop: "done" });
    await until(() => ctx.sessions.get(ref)?.state === "idle");

    // Idle-release the session so s.live = false (next turn must #revive)
    const rel = await ctx.sessions.release(ref);
    assert.equal(rel.status, 200);
    assert.equal(ctx.sessions.get(ref)?.live, false);

    const reviveGate = deferred<void>();
    ctx.adapter.onResume = () => reviveGate.promise;

    // Fire two concurrent turn() calls while #revive is in flight
    const p1 = ctx.sessions.turn(ref, { text: "第一个 turn", attempt: 1 });
    await until(() => ctx.adapter.resumeCount === 1);
    const p2 = await ctx.sessions.turn(ref, { text: "并发第二个 turn", attempt: 1 });
    assert.equal(p2.status, 409, "second concurrent turn on same ref must be rejected with 409");
    assert.equal(ctx.adapter.resumeCount, 1, "#revive must only run once");

    reviveGate.resolve();
    const r1 = await p1;
    assert.equal(r1.status, 200);
    assert.equal(ctx.adapter.startTurnCount, 1);

    // Finish turn and verify #turnInFlight was released so a later turn works
    ctx.adapter.emit(ref, { k: "turn_end", stop: "done" });
    await until(() => ctx.sessions.get(ref)?.state === "idle");
    ctx.adapter.onResume = undefined;
    const r3 = await ctx.sessions.turn(ref, { text: "下一轮", attempt: 1 });
    assert.equal(r3.status, 200);
  } finally {
    ctx.cleanup();
  }
});

test("BUG-07c: #postPermission receiving stale:true auto-rejects and restores s.state=running only when no other pending permissions exist", async () => {
  let permReply: { status: number; body?: unknown } = { status: 200, body: { stale: true } };
  const ctx = makeSessions({
    onRequest: async (_method, path) => {
      if (path === "/node/v1/permissions") return permReply;
      return { status: 200, body: {} };
    },
  });
  try {
    const opened = await ctx.sessions.open({ task_id: "t3", attempt: 1, agent: "fake", cwd: ctx.dir, prompt: "权限测试" });
    const ref = (opened.body as { session_ref: string }).session_ref;
    assert.equal(ctx.sessions.get(ref)?.state, "running");

    // Case 1: Single stale permission -> auto-rejected and state restored from waiting -> running
    const ans1 = await ctx.adapter.askPermission(ref, "过期权限请求");
    assert.equal(ans1.option_id, "reject");
    await until(() => ctx.sessions.get(ref)?.state === "running");
    assert.equal(ctx.sessions.get(ref)?.state, "running", "state must return to running once last stale permission is auto-rejected");
    assert.equal(ctx.readSaved().sessions.find((x) => x.ref === ref)?.state, "running");

    // Case 2: One active non-stale permission + one stale permission -> stays waiting until active one is answered
    permReply = { status: 200, body: { approval_id: 101 } };
    const pActive = ctx.adapter.askPermission(ref, "有效权限");
    await until(() => ctx.sessions.get(ref)?.state === "waiting");

    permReply = { status: 200, body: { stale: true } };
    const ansStale = await ctx.adapter.askPermission(ref, "第二条过期权限");
    assert.equal(ansStale.option_id, "reject");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctx.sessions.get(ref)?.state, "waiting", "must remain waiting while another pending permission exists");

    // Answering the remaining active permission returns state to running
    const activeId = ctx.adapter.getPendingPermissions(ref)[0]!.id;
    const ansRes = await ctx.sessions.answer(activeId, { task_id: "t3", attempt: 1, option_id: "allow_once" });
    assert.deepEqual(ansRes, { status: 200, body: { ok: true } });
    assert.equal((await pActive).option_id, "allow_once");
    assert.equal(ctx.sessions.get(ref)?.state, "running");
  } finally {
    ctx.cleanup();
  }
});
