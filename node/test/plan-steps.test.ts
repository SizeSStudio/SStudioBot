// Unit & wire tests for live plan step translation across all three Node adapters (#195):
// - ACP adapter: `sessionUpdate === "plan"` -> `{ k: "plan", steps }`
// - Codex adapter: `turn/plan/updated` -> `{ k: "plan", steps }`
// - Claude adapter: `TodoWrite` tool_use -> `{ k: "plan", steps }` while suppressing raw JSON tool_start/tool_end noise
// Fictional test data only.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acpAdapter } from "../src/adapters/acp.ts";
import { codexAdapter } from "../src/adapters/codex.ts";
import { claudeAdapter, type QueryFn } from "../src/adapters/claude.ts";
import type { AgentEvent } from "../src/adapters/types.ts";

const dummyMcp = { command: process.execPath, args: ["-e", ""], env: {}, tools: ["submit_report"] };

test("ACP adapter translates sessionUpdate=plan entries into normalized k=plan events without splitting text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ut-node-acp-plan-"));
  const script = join(dir, "fake-acp-plan.mjs");
  writeFileSync(
    script,
    `
let buf = "";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line.startsWith("{")) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-plan-1" } });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "plan",
            entries: [
              { content: "核对协议变更", status: "completed", priority: "high" },
              { content: "补齐适配器单测", status: "in_progress", priority: "medium" },
              { content: "验证构建门禁", status: "pending", priority: "low" },
            ],
          },
        },
      });
      // Malformed / empty plan update must be ignored cleanly
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: { update: { sessionUpdate: "plan", entries: [{ content: "   ", status: "pending" }] } },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "前半段" } } },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "plan",
            entries: [
              { content: "核对协议变更", status: "completed" },
              { content: "补齐适配器单测", status: "completed" },
              { content: "验证构建门禁", status: "in_progress" },
            ],
          },
        },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "后半段" } } },
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
`,
    "utf8",
  );

  const adapter = acpAdapter({ name: "mock-plan", cmd: [process.execPath, script] });
  const events: AgentEvent[] = [];
  let done!: () => void;
  const doneP = new Promise<void>((r) => { done = r; });

  const ref = await adapter.createSession({
    cwd: dir,
    mcp: dummyMcp,
    env: { PATH: process.env.PATH ?? "" },
    prompt: "plan-demo",
  });
  adapter.subscribe(ref, (e) => {
    events.push(e);
    if (e.k === "turn_end") done();
  });
  await doneP;
  await adapter.release(ref);

  const plans = events.filter((e): e is Extract<AgentEvent, { k: "plan" }> => e.k === "plan");
  assert.equal(plans.length, 2, "only non-empty plan updates emit");
  assert.deepEqual(plans[0]!.steps, [
    { title: "核对协议变更", status: "done" },
    { title: "补齐适配器单测", status: "in_progress" },
    { title: "验证构建门禁", status: "pending" },
  ]);
  assert.deepEqual(plans[1]!.steps, [
    { title: "核对协议变更", status: "done" },
    { title: "补齐适配器单测", status: "done" },
    { title: "验证构建门禁", status: "in_progress" },
  ]);
  const msgs = events.filter((e): e is Extract<AgentEvent, { k: "message" }> => e.k === "message");
  assert.equal(msgs.length, 1, "plan update must not split assistant message");
  assert.equal(msgs[0]!.text, "前半段后半段");
});

test("Codex adapter translates turn/plan/updated into normalized k=plan events", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ut-node-codex-plan-"));
  const script = join(dir, "fake-codex-plan.mjs");
  writeFileSync(
    script,
    `
let buf = "";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line.startsWith("{")) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ id: msg.id, result: { userAgent: "fake-codex" } });
    } else if (msg.method === "thread/start") {
      send({ id: msg.id, result: { thread: { id: "th-codex-plan" } } });
    } else if (msg.method === "turn/start") {
      send({ id: msg.id, result: { turn: { id: "turn-1" } } });
      send({ method: "turn/started", params: { turn: { id: "turn-1" } } });
      send({
        method: "turn/plan/updated",
        params: {
          threadId: "th-codex-plan",
          turnId: "turn-1",
          plan: [
            { step: "读取仓库架构", status: "completed" },
            { step: "修改 codex 适配器", status: "inProgress" },
            { step: "跑单测", status: "pending" },
          ],
        },
      });
      send({
        method: "turn/plan/updated",
        params: {
          threadId: "th-codex-plan",
          turnId: "turn-1",
          plan: [
            { step: "读取仓库架构", status: "completed" },
            { step: "修改 codex 适配器", status: "completed" },
            { step: "跑单测", status: "inProgress" },
          ],
        },
      });
      send({ method: "turn/completed", params: { turn: { id: "turn-1", status: "completed" } } });
    }
  }
});
`,
    "utf8",
  );

  const adapter = codexAdapter({ bin: process.execPath, args: [script] });
  const events: AgentEvent[] = [];
  let done!: () => void;
  const doneP = new Promise<void>((r) => { done = r; });

  const ref = await adapter.createSession({
    cwd: dir,
    mcp: dummyMcp,
    env: { PATH: process.env.PATH ?? "" },
    prompt: "codex-plan",
  });
  adapter.subscribe(ref, (e) => {
    events.push(e);
    if (e.k === "turn_end") done();
  });
  await doneP;
  await adapter.release(ref);

  const plans = events.filter((e): e is Extract<AgentEvent, { k: "plan" }> => e.k === "plan");
  assert.equal(plans.length, 2);
  assert.deepEqual(plans[0]!.steps, [
    { title: "读取仓库架构", status: "done" },
    { title: "修改 codex 适配器", status: "in_progress" },
    { title: "跑单测", status: "pending" },
  ]);
  assert.deepEqual(plans[1]!.steps, [
    { title: "读取仓库架构", status: "done" },
    { title: "修改 codex 适配器", status: "done" },
    { title: "跑单测", status: "in_progress" },
  ]);
});

test("Claude adapter translates TodoWrite to k=plan and suppresses TodoWrite raw tool noise while keeping regular tools", async () => {
  const query: QueryFn = ({ prompt }) => {
    const gen = (async function* () {
      for await (const _u of prompt) {
        yield { type: "system", subtype: "init", pid: 9001 };
        yield {
          type: "assistant",
          message: {
            id: "a1",
            content: [
              {
                type: "tool_use",
                id: "tu-todo-1",
                name: "TodoWrite",
                input: {
                  todos: [
                    { content: "排查根因", status: "completed" },
                    { content: "修改协议与单测", status: "in_progress" },
                    { content: "执行门禁验证", status: "pending" },
                  ],
                },
              },
              {
                type: "tool_use",
                id: "tu-read-1",
                name: "Read",
                input: { file_path: "protocol/plan.ts" },
              },
            ],
          },
        };
        yield {
          type: "user",
          message: {
            content: [
              { type: "tool_result", tool_use_id: "tu-todo-1", content: "Todos updated" },
              { type: "tool_result", tool_use_id: "tu-read-1", content: "file body" },
            ],
          },
        };
        // Empty TodoWrite should not emit an empty plan and must still suppress tool_start/tool_end noise
        yield {
          type: "assistant",
          message: {
            id: "a2",
            content: [
              { type: "tool_use", id: "tu-todo-empty", name: "TodoWrite", input: { todos: [] } },
              { type: "text", text: "全部完成" },
            ],
          },
        };
        yield {
          type: "user",
          message: {
            content: [{ type: "tool_result", tool_use_id: "tu-todo-empty", content: "ok" }],
          },
        };
        yield { type: "result", is_error: false, usage: { input_tokens: 10, output_tokens: 12 }, duration_ms: 15 };
      }
    })();
    return Object.assign(gen, { interrupt: async () => {} });
  };

  const adapter = claudeAdapter({ query });
  const events: AgentEvent[] = [];
  let done!: () => void;
  const doneP = new Promise<void>((r) => { done = r; });

  const ref = await adapter.createSession({
    cwd: "/tmp",
    mcp: dummyMcp,
    env: {},
    prompt: "claude-plan",
  });
  adapter.subscribe(ref, (e) => {
    events.push(e);
    if (e.k === "turn_end") done();
  });
  await doneP;
  await adapter.release(ref);

  const plans = events.filter((e): e is Extract<AgentEvent, { k: "plan" }> => e.k === "plan");
  assert.equal(plans.length, 1);
  assert.deepEqual(plans[0]!.steps, [
    { title: "排查根因", status: "done" },
    { title: "修改协议与单测", status: "in_progress" },
    { title: "执行门禁验证", status: "pending" },
  ]);

  const toolStarts = events.filter((e): e is Extract<AgentEvent, { k: "tool_start" }> => e.k === "tool_start");
  const toolEnds = events.filter((e): e is Extract<AgentEvent, { k: "tool_end" }> => e.k === "tool_end");
  assert.deepEqual(toolStarts.map((e) => ({ item: e.item, name: e.name })), [{ item: "tu-read-1", name: "Read" }]);
  assert.deepEqual(toolEnds.map((e) => e.item), ["tu-read-1"]);
});
