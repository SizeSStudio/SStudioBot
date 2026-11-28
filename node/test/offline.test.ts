// W5d: offline sessions (the lens run, DESIGN §参3; adapters/offline.ts). Claude Code gets no built-in tools, nothing
// from the machine's settings, only the hub's tools; anything else it asks for is denied without a card. An agent that
// can't promise that is refused (422), and so is an offline open without the hub's tool list. Fictional data only.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeAdapter, type QueryFn } from "../src/adapters/claude.ts";
import { CLAUDE_OFFLINE, OFFLINE } from "../src/adapters/offline.ts";
import { codexAdapter } from "../src/adapters/codex.ts";
import { piAdapter } from "../src/adapters/pi.ts";
import { FakeHub, until } from "./fakes/fake-hub.ts";
import { runNode, type Stop } from "../src/main.ts";
import type { Found } from "../src/adapters/index.ts";

process.env.SBOT_LOG = "off";
const FAKE = join(import.meta.dirname, "fakes", "fake-agent.ts");
chmodSync(FAKE, 0o755);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const e of cleanups.splice(0)) await e(); });

function fakeClaude() {
  const seen: { options?: any } = {};
  const query: QueryFn = ({ prompt, options }) => {
    seen.options = options;
    const gen = (async function* () {
      for await (const _u of prompt) {
        yield { type: "system", subtype: "init", pid: 4243 };
        yield { type: "result", is_error: false, usage: { input_tokens: 1, output_tokens: 1 }, duration_ms: 1 };
      }
    })();
    return Object.assign(gen, { interrupt: async () => {} });
  };
  return { seen, a: claudeAdapter({ query }) };
}
const mcp = { command: "node", args: ["cli.ts", "mcp"], env: { SBOT_NODE_CTL: "/x" }, tools: ["kb_read", "submit_reading"] };

test("claude offline: no built-in tools, no machine settings, only the hub's MCP, everything else denied", async () => {
  const { seen, a } = fakeClaude();
  const ref = await a.createSession({ cwd: "/tmp", mcp, env: { PATH: "/usr/bin" }, prompt: "镜头解读（虚构）", offline: true });
  const o = seen.options;
  assert.deepEqual(o.tools, [], "every built-in tool off");
  assert.deepEqual(o.settingSources, [], "no user / project / local settings, CLAUDE.md, hooks or plugins");
  assert.equal(o.strictMcpConfig, true, "only the MCP servers we pass");
  assert.deepEqual(Object.keys(o.mcpServers), ["sbot"]);
  assert.equal(o.permissionMode, "default");
  assert.deepEqual(o.allowedTools, ["mcp__sbot__kb_read", "mcp__sbot__submit_reading"]);
  for (const t of ["Bash", "Read", "Write", "WebFetch", "WebSearch"]) assert.ok(o.disallowedTools.includes(t), t);
  const v = await o.canUseTool("Bash", { command: "curl example.invalid" });
  assert.equal(v.behavior, "deny", "asked for anything else: denied, no card");
  assert.equal(a.getPendingPermissions(ref).length, 0);
  await a.release(ref);
});

test("claude: a normal session is untouched by the offline policy", async () => {
  const { seen, a } = fakeClaude();
  const ref = await a.createSession({ cwd: "/tmp", mcp, env: { PATH: "/usr/bin" }, prompt: "你好" });
  assert.deepEqual(seen.options.settingSources, ["user", "project", "local"]);
  assert.equal("tools" in seen.options, false);
  assert.equal("strictMcpConfig" in seen.options, false);
  assert.deepEqual(Object.keys(CLAUDE_OFFLINE).sort(), ["disallowedTools", "permissionMode", "settingSources", "strictMcpConfig", "tools"]);
  await a.release(ref);
});

test("node: offline is refused for an agent that can't promise it, and without the hub's tools", async () => {
  const root = mkdtempSync(join(tmpdir(), "sbn-off-"));
  const hub = new FakeHub();
  const sock = join(root, "hub.sock");
  await hub.listen(sock);
  const state = join(root, "state");
  const agents: Found[] = [
    { kind: "codex", caps: codexAdapter({ bin: FAKE }).caps(), make: () => codexAdapter({ bin: FAKE, args: ["codex"] }) },
    { kind: "pi", caps: piAdapter({ bin: FAKE, sessionDir: "" }).caps(), make: () => piAdapter({ bin: FAKE, args: ["pi"], sessionDir: join(state, "pi") }) },
  ];
  const stop: Stop = { now: false };
  const done = runNode({ target: { kind: "local", path: sock }, stop, agents, env: { ...process.env, SBOT_NODE_STATE: state, SBOT_NODE_CONFIG: join(root, "conf"), SBOT_LOG: "off", SBOT_NODE_CWD: root } });
  cleanups.push(async () => { stop.now = true; await hub.close(); await done; });
  await until(() => hub.hellos.length > 0, 10_000, "hello");
  const tools = [{ name: "kb_read", description: "读材料", schema: { type: "object" } }];
  for (const agent of ["pi", "codex"]) {
    assert.ok(!OFFLINE.has(agent));
    const r = await hub.request("POST", "/node/v1/sessions", { task_id: agent === "pi" ? "t1" : "t2", attempt: 1, agent, cwd: root, prompt: "镜头（虚构）", tools, offline: true });
    assert.equal(r.status, 422, `${agent}: ${JSON.stringify(r.body)}`);
  }
  // no claude here: still refused; and claude without the hub's tools would be refused before anything runs
  const r = await hub.request("POST", "/node/v1/sessions", { task_id: "t3", attempt: 1, agent: "claude", cwd: root, prompt: "镜头（虚构）", offline: true });
  assert.equal(r.status, 422);
});
