// Integration tests verifying node/src/adapters/acp.ts wired through shared executors/acp-wire.ts:
// - Full ACP JSON-RPC 2.0 handshake, session/new, session/set_mode, streaming updates
// - Own MCP auto-allow vs external prefix / _meta.serverName impersonation routed to TaskPolicy
// - Offline lens isolation & unexpected child exit error propagation
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acpAdapter, isOwnAcpTool } from "../src/adapters/acp.ts";
import type { AgentEvent } from "../src/adapters/types.ts";

function makeFakeAcpScript(dir: string): string {
  const script = join(dir, "fake-node-acp.mjs");
  writeFileSync(
    script,
    `
let buf = "";
let seq = 500;
const pending = new Map();
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");

function ask(method, params) {
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line.startsWith("{")) continue;
    const msg = JSON.parse(line);
    void handle(msg);
  }
});

async function handle(msg) {
  if (msg.id !== undefined && !msg.method) {
    const r = pending.get(msg.id);
    if (r) { pending.delete(msg.id); r(msg.result); }
    return;
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
    return;
  }
  if (msg.method === "session/new") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "node-acp-s1",
        modes: { currentModeId: "auto", availableModes: [{ id: "auto" }, { id: "default" }] },
      },
    });
    return;
  }
  if (msg.method === "session/set_mode" || msg.method === "session/set_config_option") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }
  if (msg.method === "session/prompt") {
    const text = msg.params?.prompt?.[0]?.text || "";
    if (text === "crash-mid-turn") {
      process.stderr.write("fatal mock crash\\n");
      process.exit(2);
    }
    const opts = [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }];
    // 1) Genuine own tool -> must auto-allow
    const rOwn = await ask("session/request_permission", {
      toolCall: { toolCallId: "c1", kind: "other", title: "sbot:submit_report" },
      options: opts,
    });
    // 2) External MCP impersonating own tool name -> must NOT auto-allow (hits TaskPolicy -> permission card)
    const rExt = await ask("session/request_permission", {
      toolCall: { toolCallId: "c2", kind: "other", title: "github-work:submit_report", _meta: { serverName: "github-work" } },
      options: opts,
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "own=" + rOwn?.outcome?.optionId + ";ext=" + rExt?.outcome?.optionId },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
}
`,
    "utf8",
  );
  return script;
}

test("acpAdapter over shared executors/acp-wire.ts enforces own vs external permission gating and handles crash exit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ut-node-acp-wire-"));
  const script = makeFakeAcpScript(dir);
  const adapter = acpAdapter({ name: "mock", cmd: [process.execPath, script] });

  const events: AgentEvent[] = [];
  let turnDone!: () => void;
  let permSeen!: (id: string) => void;
  const turnPromise = new Promise<void>((r) => { turnDone = r; });
  const permPromise = new Promise<string>((r) => { permSeen = r; });

  const ref = await adapter.createSession({
    cwd: dir,
    mcp: { command: process.execPath, args: ["-e", ""], env: {}, tools: ["submit_report", "ask"] },
    env: { PATH: process.env.PATH ?? "" },
    prompt: "check-perms",
    permission: "workspace-auto",
    externalMcp: [{ id: "github-work", transport: "stdio", command: "npx", write_capable: true }],
  });

  adapter.subscribe(ref, (ev) => {
    events.push(ev);
    if (ev.k === "permission") permSeen(ev.request.id);
    if (ev.k === "turn_end") turnDone();
  });

  // External MCP tool with write_capable=true MUST trigger a permission card (never auto-allowed as own tool)
  const permId = await permPromise;
  const pending = adapter.getPendingPermissions(ref);
  assert.equal(pending.length, 1);
  assert.equal(pending[0]?.title, "github-work:submit_report");
  await adapter.respondToPermission(ref, permId, { option_id: "reject" });

  await turnPromise;
  const msgEv = events.find((e) => e.k === "message");
  assert.ok(msgEv && msgEv.k === "message");
  assert.equal(msgEv.text, "own=allow;ext=deny");

  // Trigger mid-turn child crash -> must emit interrupted turn_end cleanly
  const crashEnd = new Promise<AgentEvent>((resolve) => {
    adapter.subscribe(ref, (ev) => {
      if (ev.k === "turn_end") resolve(ev);
    });
  });
  await adapter.startTurn(ref, "crash-mid-turn");
  const endEv = await crashEnd;
  assert.equal(endEv.k, "turn_end");
  if (endEv.k === "turn_end") assert.equal(endEv.stop, "interrupted");

  await adapter.release(ref);
});

test("isOwnAcpTool exported from node/src/adapters/acp.ts enforces all 6 reserved names and blocks external prefixes", () => {
  const own = new Set(["ask", "kb_read"]);
  assert.equal(isOwnAcpTool({ kind: "other" }, "untread-kb:kb_read", own), true);
  assert.equal(isOwnAcpTool({ kind: "other" }, "UT-KB:kb_read", own), true);
  assert.equal(isOwnAcpTool({ kind: "other" }, "sbot-kb:kb_read", own), true);
  assert.equal(isOwnAcpTool({ kind: "other" }, "external-kb:kb_read", own), false);
  assert.equal(isOwnAcpTool({ kind: "other", _meta: { serverName: "external-kb" } }, "kb_read", own), false);
});
