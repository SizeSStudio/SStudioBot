import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import "./helpers.ts";
import { tempHome } from "./helpers.ts";
import { harnessConf, loadAll, parseText, useConfigDir } from "../src/config/load.ts";
import { widening } from "../src/config/widening.ts";
import { AgyAcpRunner, buildAcpPromptBlocks, parseAgyModelsOutput, resolveAgyTierModel, splitAgyModel } from "../src/runner/agy-acp.ts";
import { AgyTriagePool, agyCommitChecker, agyComplete } from "../src/runner/agy-triage.ts";
import { getBlob } from "../src/blobs.ts";
import { writeRoutes } from "../src/api/writes.ts";
import { openDb } from "../src/db/db.ts";
import type { ToolCtx, ToolDef } from "../src/tools/registry.ts";

test("models.yaml allows zero endpoints/tiers when harness.kind is agy-acp, and enforces them for pi", () => {
  const agyOnly = parseText(
    "models.yaml",
    [
      "harness:",
      "  kind: agy-acp",
      "  model: gemini-4-neon",
      "  thought_level: high",
      "  triage_via_harness: true",
      "  triage_model: gemini-4-hydrogen-low",
    ].join("\n"),
  ) as Record<string, unknown>;
  assert.ok(agyOnly.harness);

  assert.throws(() => parseText("models.yaml", "harness:\n  kind: pi\n"), /endpoints|tiers|chat/);

  assert.ok(widening("models.yaml", { harness: { kind: "pi" } }, { harness: { kind: "agy-acp" } }).length > 0);
  assert.ok(widening("models.yaml", { harness: { sandbox: true } }, { harness: { sandbox: false } }).length > 0);
  assert.ok(widening("models.yaml", { harness: { include_default_customizations: false } }, { harness: { include_default_customizations: true } }).length > 0);
  assert.equal(widening("models.yaml", { harness: { kind: "agy-acp", model: "gemini-4-neon" } }, { harness: { kind: "agy-acp", model: "gemini-4-carbon" } }).length, 0);
});

test("parseAgyModelsOutput, splitAgyModel, and resolveAgyTierModel map models and effort cleanly", () => {
  const sample = [
    "gemini-4-neon-high             Gemini 4 Neon (High)",
    "gemini-4-neon-low              Gemini 4 Neon (Low)",
    "gemini-4-hydrogen-low          Gemini 4 Hydrogen (Low)",
    "claude-sonnet-5-5-medium       Claude Sonnet 5.5 (Medium)",
  ].join("\n");
  const list = parseAgyModelsOutput(sample);
  assert.deepEqual(list, [
    { id: "gemini-4-neon", name: "Gemini 4 Neon" },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  ]);

  assert.deepEqual(splitAgyModel("gemini-4-hydrogen-low"), { model: "gemini-4-hydrogen", thought: "low" });
  assert.deepEqual(splitAgyModel("gemini-4-neon", "high"), { model: "gemini-4-neon", thought: "high" });

  const h = tempHome("agy-cfg");
  useConfigDir(h.config);
  writeFileSync(join(h.config, "models.yaml"), "harness:\n  kind: agy-acp\n  model: gemini-4-neon\n  thought_level: medium\n  triage_model: gemini-4-hydrogen-low\n");
  loadAll();
  const cfg = harnessConf();
  assert.deepEqual(resolveAgyTierModel(cfg, "chat"), { model: "gemini-4-neon", thought: "medium" });
  assert.deepEqual(resolveAgyTierModel(cfg, "light"), { model: "gemini-4-hydrogen", thought: "low" });
  assert.deepEqual(resolveAgyTierModel(cfg, "expert", true), { model: "gemini-4-neon", thought: "xhigh" });
  assert.deepEqual(resolveAgyTierModel(cfg, "chat", false), { model: "gemini-4-neon", thought: "low" });
  useConfigDir(undefined);
});

test("AgyAcpRunner bridges Hub MCP tools via mcp-shim, denies native host commands, and resumes sessions", async () => {
  const h = tempHome("agy-acp-fake");
  useConfigDir(h.config);
  writeFileSync(join(h.config, "models.yaml"), "harness:\n  kind: agy-acp\n  model: gemini-4-neon\n  thought_level: high\n");
  loadAll();
  const db = openDb(h.db);

  // Fake ACP agent script that verifies inline MCP bridge tool execution + permission denial + resume
  const fakeScript = join(h.root, "fake-agy.mjs");
  writeFileSync(
    fakeScript,
    `
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let mcpProc = null;
let mcpPending = new Map();
let mcpSeq = 0;
let seqOut = 1000;
const pendingClient = new Map();
let resumed = false;

function startMcp(srv) {
  const env = { ...process.env };
  for (const e of srv.env || []) env[e.name] = e.value;
  mcpProc = spawn(srv.command, srv.args, { stdio: ["pipe", "pipe", "pipe"], env });
  const mrl = createInterface({ input: mcpProc.stdout });
  mrl.on("line", (l) => {
    const j = JSON.parse(l);
    const p = mcpPending.get(j.id);
    if (p) { mcpPending.delete(j.id); p.resolve(j.result); }
  });
}
function callMcp(method, params) {
  const id = ++mcpSeq;
  return new Promise((resolve) => {
    mcpPending.set(id, { resolve });
    mcpProc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n");
  });
}
function askClient(method, params) {
  const id = ++seqOut;
  return new Promise((resolve) => {
    pendingClient.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
}

rl.on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && msg.method === undefined) {
    const r = pendingClient.get(msg.id);
    if (r) { pendingClient.delete(msg.id); r(msg.result); }
    return;
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } });
  } else if (msg.method === "session/new") {
    if (msg.params?.mcpServers?.[0]) {
      startMcp(msg.params.mcpServers[0]);
      // Preload MCP tools/list DURING session/new (before session/prompt), matching real agy acp behavior
      await callMcp("initialize", {});
      const preloaded = await callMcp("tools/list", {});
      if (!(preloaded?.tools || []).some((t) => t.name === "demo_echo")) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "preloaded tools/list was empty" } });
        return;
      }
    }
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fake-sess-1" } });
  } else if (msg.method === "session/resume") {
    resumed = true;
    if (msg.params?.mcpServers?.[0]) startMcp(msg.params.mcpServers[0]);
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/set_config_option") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/prompt") {
    const txt = msg.params?.prompt?.[0]?.text || "";
    if (resumed) {
      send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "RESUMED_OK" } } } });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      return;
    }
    if (txt === "deny-only") {
      await askClient("session/request_permission", {
        toolCall: { title: "rm -rf /tmp/demo", kind: "execute" },
        options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      return;
    }
    // 1. Ask permission for native shell command -> must be DENIED by AgyAcpRunner
    const nativePerm = await askClient("session/request_permission", {
      toolCall: { title: "rm -rf /tmp/demo", kind: "execute" },
      options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
    });
    // 2. Ask permission for Hub MCP tool (both real agy format "MCP Tool <name>" and prefixed format) -> must be ALLOWED
    const mcpPerm = await askClient("session/request_permission", {
      toolCall: { title: "MCP Tool demo_echo", kind: "other" },
      options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
    });
    // 3. Call Hub MCP bridge tools/list and tools/call
    const listed = await callMcp("tools/list", {});
    const called = await callMcp("tools/call", { name: "demo_echo", arguments: { msg: txt } });
    const out = [
      "native=" + nativePerm?.outcome?.optionId,
      "mcp=" + mcpPerm?.outcome?.optionId,
      "tools=" + (listed?.tools || []).map((t) => t.name).join(","),
      "res=" + (called?.content?.[0]?.text || ""),
    ].join(";");
    send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: out } } } });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
    "utf8",
  );

  const demoTool: ToolDef = {
    name: "demo_echo",
    description: "echo test",
    schema: z.object({ msg: z.string() }),
    level: "L0",
    cols: { typed: true, system: true, others: false },
    readOnly: true,
    exec: async (a) => `ECHO:${a.msg}`,
  };

  const runner = new AgyAcpRunner(h.pi, {
    spawnFn: ((_cmd: string, _args: readonly string[], opts: any) => spawn(process.execPath, [fakeScript], opts)) as typeof spawn,
  });
  const ctx: ToolCtx = {
    db, h, run_id: "r1", lane: "console:main", src: "owner@console", col: "typed",
    turn: { channel: "client", surface: "console:chat", lane: "console:main", src: "owner@console" },
    replies: 0,
  };
  db.run("INSERT INTO runs(id, lane, role, tier, status, started) VALUES ('r1', 'console:main', 'main', 'chat', 'running', ?)", Date.now());

  const deltas: string[] = [];
  const r1 = await runner.run({
    lane: "console:main", role: "main", tier: "chat", system: "SOUL TEST", input: "hello-ut",
    tools: [demoTool], ctx, token: "t", signal: new AbortController().signal,
    onItem: (e) => { if (e.k === "delta") deltas.push(e.text); },
  });
  assert.equal(r1.stop, "done");
  assert.equal(r1.session_ref, "agy:fake-sess-1");
  assert.deepEqual(r1.tools, ["demo_echo"]);
  assert.equal(r1.output, "native=deny;mcp=allow;tools=demo_echo;res=ECHO:hello-ut");
  assert.equal(deltas.join(""), r1.output);

  // Verify a denied native tool with empty model output surfaces an explicit notice instead of silent freeze
  const rDeny = await runner.run({
    lane: "console:main", role: "main", tier: "chat", session_ref: r1.session_ref,
    system: "SOUL TEST", input: "deny-only", tools: [demoTool], ctx, token: "t",
    signal: new AbortController().signal, onItem: () => {},
  });
  assert.equal(rDeny.stop, "done");
  assert.match(rDeny.output, /安全边界拦截.*rm -rf/);

  // Close warm process and verify session/resume works on restart
  runner.close();
  const r2 = await runner.run({
    lane: "console:main", role: "main", tier: "chat", session_ref: r1.session_ref,
    system: "SOUL TEST", input: "turn-2", tools: [demoTool], ctx, token: "t",
    signal: new AbortController().signal, onItem: () => {},
  });
  assert.equal(r2.stop, "done");
  assert.equal(r2.output, "RESUMED_OK");

  runner.close();
  db.close();
  useConfigDir(undefined);
});

test("AgyTriagePool handles warm stream-json JSON triage and commitment check", async () => {
  const h = tempHome("agy-triage-fake");
  useConfigDir(h.config);
  writeFileSync(join(h.config, "models.yaml"), "harness:\n  kind: agy-acp\n  triage_via_harness: true\n  triage_model: gemini-4-hydrogen-low\n");
  loadAll();

  const fakeStream = join(h.root, "fake-stream.mjs");
  writeFileSync(
    fakeStream,
    `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("line", (l) => {
  const ev = JSON.parse(l);
  const content = ev?.message?.content || "";
  const resp = content.includes("promise")
    ? JSON.stringify({ promise: false, stance: false, private: false, hits: [] })
    : JSON.stringify({ action: "draft", reason: "need owner" });
  process.stdout.write(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: resp } }) + "\\n");
});
`,
    "utf8",
  );

  const pool = new AgyTriagePool(h.pi, {
    spawnFn: ((_cmd: string, _args: readonly string[], opts: any) => spawn(process.execPath, [fakeStream], opts)) as typeof spawn,
  });
  const call = agyComplete(pool);
  const res = await call({ tier: "light", system: "分拣", user: "老李 @我 确认排期", json: true });
  assert.deepEqual(res, { action: "draft", reason: "need owner" });

  const check = agyCommitChecker(pool);
  const checked = await check("好的，收到", { run_id: "r2", lane: "feishu:g1" });
  assert.deepEqual(checked, { hits: [] });

  pool.close();
  useConfigDir(undefined);
});

test("buildAcpPromptBlocks encodes image & embeddedContext blocks, and POST /messages stores attachment blobs safely", () => {
  const h = tempHome("agy-multimodal");
  const db = openDb(h.db);
  const ws = join(h.pi, "ws-att");

  // 1) Pure ACP prompt block encoding: PNG -> image, Markdown -> embeddedContext text, PDF -> workspace file + blob
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const mdBytes = Buffer.from("# Notes\nCheck item 1\n", "utf8");
  const pdfBytes = Buffer.from("%PDF-1.4\n%test\n", "utf8");
  const blocks = buildAcpPromptBlocks(
    "帮我看这几个附件",
    [
      { name: "screen.png", mime: "image/png", data: pngBytes },
      { name: "../weird/notes.md", mime: "text/markdown", data: mdBytes },
      { name: "brief.pdf", mime: "application/pdf", data: pdfBytes },
    ],
    ws,
  );
  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks[0], { type: "text", text: "帮我看这几个附件" });
  assert.equal(blocks[1]?.type, "image");
  if (blocks[1]?.type === "image") {
    assert.equal(blocks[1].mimeType, "image/png");
    assert.equal(blocks[1].data, pngBytes.toString("base64"));
  }
  assert.equal(blocks[2]?.type, "resource");
  if (blocks[2]?.type === "resource") {
    assert.equal(blocks[2].resource.mimeType, "text/markdown");
    assert.equal(blocks[2].resource.text, "# Notes\nCheck item 1\n");
    assert.ok(!blocks[2].resource.uri.includes(".."), "path traversal must be sanitized");
    assert.equal(existsSync(blocks[2].resource.uri.replace("file://", "")), true);
  }
  assert.equal(blocks[3]?.type, "resource");
  if (blocks[3]?.type === "resource") {
    assert.equal(blocks[3].resource.mimeType, "application/pdf");
    assert.equal(blocks[3].resource.blob, pdfBytes.toString("base64"));
  }

  // 2) Hub write route stores attachments as content-addressed blobs & exposes metadata on Input
  db.run(
    "INSERT INTO threads(id, lane, kind, domain, title, created_by_device, created_at, last_item_at) VALUES ('t_mm', 'console:main', 'general', 'work', '主对话', 'dev1', ?, ?)",
    Date.now(), Date.now(),
  );
  const routes = writeRoutes({ db, blobs: h.blobs });
  const msgRoute = routes.find((r) => r.method === "POST" && r.path.includes("/messages"))!;
  const caller = { device_id: "dev1", role: "client" as const };
  const okRes = msgRoute.fn(
    {
      t: "req", id: 1, method: "POST", path: "/api/v1/threads/t_mm/messages", client_op_id: "op-mm-0001",
      body: {
        text: "看看截图",
        attachments: [{ name: "shot.png", mime: "image/png", data_b64: pngBytes.toString("base64") }],
      },
    },
    caller,
    /^\/api\/v1\/threads\/([^/]{1,80})\/messages$/.exec("/api/v1/threads/t_mm/messages")!,
  );
  assert.equal(okRes.status, 200);
  const inp = (okRes.body as { input: { attachments?: Array<{ name: string; mime: string; size: number; blob_ref?: string }> } }).input;
  assert.equal(inp.attachments?.length, 1);
  assert.equal(inp.attachments?.[0]?.name, "shot.png");
  assert.equal(inp.attachments?.[0]?.size, pngBytes.byteLength);
  assert.ok(inp.attachments?.[0]?.blob_ref?.startsWith("blob:"));
  const stored = getBlob(h.blobs, inp.attachments![0]!.blob_ref!);
  assert.deepEqual(stored, pngBytes);

  // Disallowed MIME (e.g. executable) must be rejected with 400
  const badRes = msgRoute.fn(
    {
      t: "req", id: 2, method: "POST", path: "/api/v1/threads/t_mm/messages", client_op_id: "op-mm-0002",
      body: {
        text: "bad",
        attachments: [{ name: "evil.exe", mime: "application/x-msdownload", data_b64: Buffer.from("MZ").toString("base64") }],
      },
    },
    caller,
    /^\/api\/v1\/threads\/([^/]{1,80})\/messages$/.exec("/api/v1/threads/t_mm/messages")!,
  );
  assert.equal(badRes.status, 400);
  void readFileSync;
  db.close();
});
