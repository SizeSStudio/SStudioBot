// Regression tests for AgyAcpRunner warm-lane state machine fixes (Issue #179):
// - BUG-13: /new clearing session_ref (or switching session_ref) must drop the warm lane, start a fresh ACP session,
//           and never leak sessionAllow cache across sessions.
// - BUG-14: run() finally must wake parked permission waiters immediately so dangling glance cards are voided without
//           hanging until timeout.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import "./helpers.ts";
import { tempHome } from "./helpers.ts";
import { until } from "./w1d-helpers.ts";
import { loadAll, useConfigDir } from "../src/config/load.ts";
import { openDb } from "../src/db/db.ts";
import { AgyAcpRunner } from "../src/runner/agy-acp.ts";
import { decide } from "../src/approvals.ts";
import type { ToolCtx } from "../src/tools/registry.ts";

function writeFakeAgy(scriptPath: string) {
  writeFileSync(
    scriptPath,
    `
import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const stateFile = process.env.FAKE_AGY_STATE;
function bump(field) {
  const cur = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { newCount: 0, resumeCount: 0 };
  cur[field] = (cur[field] || 0) + 1;
  writeFileSync(stateFile, JSON.stringify(cur));
  return cur;
}
const rl = createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let seqOut = 2000;
const pending = new Map();
function askClient(method, params) {
  const id = ++seqOut;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
}
rl.on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && msg.method === undefined) {
    const r = pending.get(msg.id);
    if (r) { pending.delete(msg.id); r(msg.result); }
    return;
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } });
  } else if (msg.method === "session/new") {
    const st = bump("newCount");
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fake-sess-" + st.newCount } });
  } else if (msg.method === "session/resume") {
    bump("resumeCount");
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/set_config_option") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/prompt") {
    const txt = msg.params?.prompt?.[0]?.text || "";
    if (txt === "ask-risk") {
      const r = await askClient("session/request_permission", {
        toolCall: { title: "rm -rf /tmp/demo-cache", kind: "execute" },
        options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
      });
      const out = r?.outcome?.optionId ?? "cancelled";
      send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "perm=" + out } } } });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      return;
    }
    if (txt === "dangling-perm") {
      // Fire a permission request and finish the prompt turn WITHOUT waiting for the card response (BUG-14).
      void askClient("session/request_permission", {
        toolCall: { title: "rm -rf /tmp/dangling", kind: "execute" },
        options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
      });
      setTimeout(() => {
        send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "finished-early" } } } });
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      }, 60);
      return;
    }
    send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok:" + txt } } } });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
    "utf8",
  );
}

test("BUG-13: /new clearing session_ref drops warm lane, opens fresh ACP session, and resets sessionAllow", async () => {
  const h = tempHome("agy-bug13");
  useConfigDir(h.config);
  writeFileSync(
    join(h.config, "models.yaml"),
    "harness:\n  kind: agy-acp\n  model: gemini-4-neon\n  thought_level: high\n  review_patterns:\n    - rm -rf\n",
  );
  loadAll();
  const db = openDb(h.db);
  const fakeScript = join(h.root, "fake-agy-sm.mjs");
  const stateFile = join(h.root, "fake-agy-state.json");
  writeFakeAgy(fakeScript);

  let spawns = 0;
  const runner = new AgyAcpRunner(h.pi, {
    approvalWaitMs: 30_000,
    spawnFn: ((_bin: string, _args: string[], opts: any) => {
      spawns++;
      return spawn(process.execPath, [fakeScript], {
        ...opts,
        env: { ...(opts?.env ?? {}), FAKE_AGY_STATE: stateFile },
      });
    }) as typeof spawn,
  });

  const ctx: ToolCtx = {
    db,
    h,
    run_id: "r-bug13-1",
    lane: "console:main",
    src: "owner@client",
    col: "typed",
    turn: { channel: "client", surface: "client", lane: "console:main", src: "owner@client" },
    replies: 0,
  };

  try {
    // Turn 1 (gen1): request high-risk native permission -> approve with allow_session
    const p1 = runner.run({
      lane: "console:main",
      role: "main",
      tier: "chat",
      system: "SOUL",
      input: "ask-risk",
      tools: [],
      ctx,
      token: "t",
      signal: new AbortController().signal,
      onItem: () => {},
    });
    await until(() => !!db.one("SELECT id FROM approvals WHERE kind = 'glance' AND status = 'pending'"), 5000, "card1");
    const card1 = db.one<{ id: number }>("SELECT id FROM approvals WHERE kind = 'glance' AND status = 'pending' ORDER BY id DESC LIMIT 1")!;
    assert.equal(
      decide(db, card1.id, {
        decision: "approve",
        by: { kind: "device", device_id: "cli" },
        answer: { option_id: "allow_session" },
      }).ok,
      true,
    );
    const r1 = await p1;
    assert.equal(r1.stop, "done");
    assert.equal(r1.output, "perm=allow");
    assert.equal(r1.session_ref, "agy:fake-sess-1");
    assert.equal(spawns, 1);

    // Same session (session_ref matches warm lane): sessionAllow cache grants without opening a new card
    const cardsBeforeCached = db.one<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE kind = 'glance'")!.n;
    const r1b = await runner.run({
      lane: "console:main",
      role: "main",
      tier: "chat",
      session_ref: r1.session_ref,
      system: "SOUL",
      input: "ask-risk",
      tools: [],
      ctx: { ...ctx, run_id: "r-bug13-1b" },
      token: "t",
      signal: new AbortController().signal,
      onItem: () => {},
    });
    assert.equal(r1b.output, "perm=allow");
    assert.equal(spawns, 1, "matching session_ref reuses warm lane");
    assert.equal(
      db.one<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE kind = 'glance'")!.n,
      cardsBeforeCached,
      "sessionAllow applies within the same session",
    );

    // Simulate /new: session_ref is cleared (undefined). Must drop warm lane, open fresh session, and require a NEW card!
    const p2 = runner.run({
      lane: "console:main",
      role: "main",
      tier: "chat",
      session_ref: undefined,
      system: "SOUL",
      input: "ask-risk",
      tools: [],
      ctx: { ...ctx, run_id: "r-bug13-2" },
      token: "t",
      signal: new AbortController().signal,
      onItem: () => {},
    });
    await until(
      () => db.one<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE kind = 'glance' AND status = 'pending'")!.n === 1,
      5000,
      "post-/new must open a fresh glance card instead of leaking sessionAllow",
    );
    const card2 = db.one<{ id: number }>("SELECT id FROM approvals WHERE kind = 'glance' AND status = 'pending' ORDER BY id DESC LIMIT 1")!;
    assert.notEqual(card2.id, card1.id);
    assert.equal(
      decide(db, card2.id, {
        decision: "reject",
        by: { kind: "device", device_id: "cli" },
        answer: { option_id: "deny" },
      }).ok,
      true,
    );
    const r2 = await p2;
    assert.equal(r2.stop, "done");
    assert.equal(r2.output, "perm=deny");
    assert.equal(r2.session_ref, "agy:fake-sess-2", "must start a fresh ACP session id after /new");
    assert.equal(spawns, 2, "must respawn warm process after /new");

    // Verify mismatched session_ref also drops warm lane instead of silently reusing fake-sess-2
    const r3 = await runner.run({
      lane: "console:main",
      role: "main",
      tier: "chat",
      session_ref: "agy:some-other-session",
      system: "SOUL",
      input: "hello-switched",
      tools: [],
      ctx: { ...ctx, run_id: "r-bug13-3" },
      token: "t",
      signal: new AbortController().signal,
      onItem: () => {},
    });
    assert.equal(r3.stop, "done");
    assert.equal(spawns, 3, "mismatched session_ref must drop warm lane");
    assert.equal(r3.session_ref, "agy:some-other-session");
  } finally {
    runner.close();
    db.close();
    useConfigDir(undefined);
  }
});

test("BUG-14: run() finally wakes parked permission waiters immediately and voids dangling glance cards", async () => {
  const h = tempHome("agy-bug14");
  useConfigDir(h.config);
  writeFileSync(
    join(h.config, "models.yaml"),
    "harness:\n  kind: agy-acp\n  model: gemini-4-neon\n  thought_level: high\n  review_patterns:\n    - rm -rf\n",
  );
  loadAll();
  const db = openDb(h.db);
  const fakeScript = join(h.root, "fake-agy-bug14.mjs");
  const stateFile = join(h.root, "fake-agy-bug14-state.json");
  writeFakeAgy(fakeScript);

  // Set a very long approvalWaitMs so the test would fail/timeout if finally didn't wake the waiter.
  const runner = new AgyAcpRunner(h.pi, {
    approvalWaitMs: 60_000,
    spawnFn: ((_bin: string, _args: string[], opts: any) =>
      spawn(process.execPath, [fakeScript], {
        ...opts,
        env: { ...(opts?.env ?? {}), FAKE_AGY_STATE: stateFile },
      })) as typeof spawn,
  });

  const ctx: ToolCtx = {
    db,
    h,
    run_id: "r-bug14-1",
    lane: "console:main",
    src: "owner@client",
    col: "typed",
    turn: { channel: "client", surface: "client", lane: "console:main", src: "owner@client" },
    replies: 0,
  };

  try {
    const t0 = Date.now();
    const res = await runner.run({
      lane: "console:main",
      role: "main",
      tier: "chat",
      system: "SOUL",
      input: "dangling-perm",
      tools: [],
      ctx,
      token: "t",
      signal: new AbortController().signal,
      onItem: () => {},
    });
    assert.equal(res.stop, "done");
    assert.equal(res.output, "finished-early");

    // Waiter must wake and void the dangling glance card immediately (far below 60s waitMs).
    await until(() => {
      const card = db.one<{ status: string; decided_by: string | null }>(
        "SELECT status, decided_by FROM approvals WHERE kind = 'glance' ORDER BY id DESC LIMIT 1",
      );
      return card?.status === "invalidated" && runner.pendingApprovalWaiterCount === 0;
    }, 1000, "dangling glance card must be invalidated immediately after turn ends");

    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 2000, `expected immediate wakeup after turn finish, took ${elapsed}ms`);

    const card = db.one<{ status: string; decided_by: string | null }>(
      "SELECT status, decided_by FROM approvals WHERE kind = 'glance' ORDER BY id DESC LIMIT 1",
    )!;
    assert.equal(card.status, "invalidated");
    assert.equal(card.decided_by, "code:agy_turn_over");
    assert.equal(runner.pendingApprovalWaiterCount, 0);
  } finally {
    runner.close();
    db.close();
    useConfigDir(undefined);
  }
});
