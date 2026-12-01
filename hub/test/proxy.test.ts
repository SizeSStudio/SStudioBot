// LLM proxy (R7; 03 proxy): bad/revoked token 401, wrong tier 403, over a budget line it alerts once and never refuses;
// metering, request capture, the key swap, and reshaping on a model change. The upstream is a local fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { w1dHome } from "./w1d-helpers.ts";
import { fakeLlm, fakeModelsYaml, FAKE_KEY } from "./fake-llm.ts";
import { openDb, type Db } from "../src/db/db.ts";
import { issueToken, revokeRun, shapeForModel, startProxy } from "../src/proxy.ts";
import { setAdminSink } from "../src/notify.ts";

async function setup(models = (port: number) => fakeModelsYaml(port)) {
  const llm = await fakeLlm();
  const h = await w1dHome("proxy", { models: models(llm.port) });
  const db = openDb(h.db);
  const srv = await startProxy(db, h.blobs, 0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/llm`;
  const notes: string[] = [];
  setAdminSink((t) => { notes.push(t); });
  return {
    h, db, llm, base, notes,
    async done() { await new Promise<void>((r) => srv.close(() => r())); srv.closeAllConnections(); await llm.close(); db.close(); },
  };
}
function run(db: Db, id: string, o: { tier?: string; role?: string; lane?: string; device?: string } = {}) {
  db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, device_id, started) VALUES (?,?,?,?,?, 'running', ?, ?)",
    id, o.lane ?? "client:main", o.lane ?? "client:main", o.role ?? "main", o.tier ?? "chat", o.device ?? null, Date.now());
  return issueToken(db, { run_id: id, tier: (o.tier ?? "chat") as "chat", requester: o.role ?? "main" });
}
const ask = (base: string, token: string | undefined, body: Record<string, unknown>) => fetch(`${base}/v1/messages`, {
  method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-api-key": token } : {}), "anthropic-version": "2023-06-01" },
  body: JSON.stringify({ max_tokens: 64, stream: true, messages: [{ role: "user", content: "在吗" }], ...body }),
});

test("401: no token, a made-up token, a revoked token; the upstream is never reached", async () => {
  const s = await setup();
  const tok = run(s.db, "r_p1");
  assert.equal((await ask(s.base, undefined, { model: "sbot-chat" })).status, 401);
  assert.equal((await ask(s.base, "run_madeup", { model: "sbot-chat" })).status, 401);
  const ok = await ask(s.base, tok, { model: "sbot-chat" });
  assert.equal(ok.status, 200);
  await ok.text();
  revokeRun(s.db, "r_p1");
  const after = await ask(s.base, tok, { model: "sbot-chat" });
  assert.equal(after.status, 401);
  assert.equal(((await after.json()) as { error: { type: string } }).error.type, "authentication_error");
  assert.equal(s.llm.seen.length, 1);
  await s.done();
});

test("403: another tier is refused; the run's own tier and light pass", async () => {
  const s = await setup();
  const tok = run(s.db, "r_p2", { tier: "chat" });
  const bad = await ask(s.base, tok, { model: "sbot-expert" });
  assert.equal(bad.status, 403);
  assert.equal(((await bad.json()) as { error: { type: string } }).error.type, "permission_error");
  assert.equal((await ask(s.base, tok, { model: "sbot-work" })).status, 403);
  for (const m of ["sbot-chat", "sbot-light"]) { const r = await ask(s.base, tok, { model: m }); assert.equal(r.status, 200, m); await r.text(); }
  assert.deepEqual(s.llm.seen.map((x) => x.body.model), ["claude-fake-chat", "claude-fake-light"], "aliases resolved to real names");
  // the real key goes upstream, the run token never does
  assert.equal(s.llm.seen[0]!.headers["x-api-key"], FAKE_KEY);
  assert.ok(!JSON.stringify(s.llm.seen[0]!.headers).includes(tok));
  await s.done();
});

test("bulk: optional; unset it is light's model, set its own; a light token can't ask for it", async () => {
  const s = await setup();
  const bulkTok = run(s.db, "r_pb1", { tier: "bulk" });
  for (const m of ["sbot-bulk", "sbot-light"]) { const r = await ask(s.base, bulkTok, { model: m }); assert.equal(r.status, 200, m); await r.text(); }
  assert.deepEqual(s.llm.seen.map((x) => x.body.model), ["claude-fake-light", "claude-fake-light"]);
  const light = await ask(s.base, run(s.db, "r_pb2", { tier: "light" }), { model: "sbot-bulk" });
  assert.equal(light.status, 403);
  await light.text();
  assert.deepEqual(s.db.all<{ tier: string }>("SELECT tier FROM usage ORDER BY id").map((u) => u.tier), ["bulk", "light"]);
  await s.done();
  const t = await setup((port) => fakeModelsYaml(port, "  bulk: { endpoint: fake, model: qwen-fake-bulk, price: { in: 0.2, out: 0.8 } }"));
  const r = await ask(t.base, run(t.db, "r_pb3", { tier: "bulk" }), { model: "sbot-bulk" });
  assert.equal(r.status, 200);
  await r.text();
  assert.equal(t.llm.seen[0]!.body.model, "qwen-fake-bulk");
  await t.done();
});

test("thinking_budget: set on a tier, its requests get thinking on and that much more room; unset or caller-set, untouched", async () => {
  const s = await setup((port) => fakeModelsYaml(port, "  bulk: { endpoint: fake, model: qwen-fake-bulk, thinking_budget: 1024 }"));
  const tok = run(s.db, "r_pt1", { tier: "bulk" });
  for (const b of [{ model: "sbot-bulk" }, { model: "sbot-bulk", thinking: { type: "disabled" } }, { model: "sbot-light" }]) {
    const r = await ask(s.base, tok, b); assert.equal(r.status, 200); await r.text();
  }
  const [budgeted, callerSet, light] = s.llm.seen.map((x) => x.body as { max_tokens: number; thinking?: unknown });
  assert.deepEqual(budgeted!.thinking, { type: "enabled", budget_tokens: 1024 });
  assert.equal(budgeted!.max_tokens, 64 + 1024);
  assert.deepEqual(callerSet!.thinking, { type: "disabled" }, "a caller's own setting wins");
  assert.equal(callerSet!.max_tokens, 64);
  assert.equal(light!.thinking, undefined, "the light tier has no budget, so its request goes as sent");
  assert.equal(light!.max_tokens, 64);
  await s.done();
});

test("per-turn thinking override: true enables thinking once, false suppresses tier thinking_budget", async () => {
  const s = await setup((port) => fakeModelsYaml(port)
    .replace("model: claude-fake-work, price: { in: 1, out: 2 } }", "model: claude-fake-work, price: { in: 1, out: 2 }, thinking_budget: 2048 }"));
  try {
    // 1) work tier has thinking_budget=2048, but turn explicitly disables thinking
    const tokOff = issueToken(s.db, { run_id: "r_pt_off", tier: "work", requester: "main", thinking: false });
    s.db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES ('r_pt_off', 'client:main', 'client:main', 'main', 'work', 'running', ?)", Date.now());
    const rOff = await ask(s.base, tokOff, { model: "sbot-work" });
    assert.equal(rOff.status, 200);
    await rOff.text();
    // 2) chat tier has no thinking_budget, but turn explicitly enables thinking
    const tokOn = issueToken(s.db, { run_id: "r_pt_on", tier: "chat", requester: "main", thinking: true });
    s.db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES ('r_pt_on', 'client:main', 'client:main', 'main', 'chat', 'running', ?)", Date.now());
    const rOn = await ask(s.base, tokOn, { model: "sbot-chat" });
    assert.equal(rOn.status, 200);
    await rOn.text();

    const [offBody, onBody] = s.llm.seen.map((x) => x.body as { max_tokens: number; thinking?: unknown });
    assert.equal(offBody!.thinking, undefined, "thinking: false suppresses tier thinking_budget");
    assert.equal(offBody!.max_tokens, 64);
    assert.deepEqual(onBody!.thinking, { type: "enabled", budget_tokens: 10_000 });
    assert.equal(onBody!.max_tokens, 10_064, "max_tokens inflated once (not doubled)");
  } finally {
    await s.done();
  }
});

test("over budget: alerts once per line and keeps answering", async () => {
  // each fake answer spends 7 output tokens: the run line (10) is crossed on the 2nd call, the tier line (2 calls) too
  const s = await setup((port) => fakeModelsYaml(port, "budgets: { run_output_tokens: 10, daily_cost: 0.00001 }")
    .replace("model: claude-fake-chat, price: { in: 1, out: 2 } }", "model: claude-fake-chat, price: { in: 1, out: 2 }, daily_alert: 2 }"));
  const tok = run(s.db, "r_p3");
  for (let i = 0; i < 4; i++) {
    const r = await ask(s.base, tok, { model: "sbot-chat" });
    assert.equal(r.status, 200, `call ${i + 1} is never refused`);
    await r.text();
  }
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(s.notes.filter((n) => n.includes("单 run 告警线")).length, 1, s.notes.join(" | "));
  assert.equal(s.notes.filter((n) => n.includes("全天告警线")).length, 1);
  assert.equal(s.notes.filter((n) => n.includes("chat 档已调用")).length, 1);
  assert.ok(s.notes.every((n) => n.includes("没拦")));
  assert.equal(s.db.one<{ n: number }>("SELECT spent_output AS n FROM run_tokens WHERE run_id = 'r_p3'")!.n, 28);
  await s.done();
});

test("metering: usage row with source proxy and the run's device; main requests kept gzip'd", async () => {
  const s = await setup();
  const tok = run(s.db, "r_p4", { device: "dev_fake1" });
  const r = await ask(s.base, tok, { model: "sbot-chat" });
  await r.text();
  const u = s.db.one<{ source: string; device_id: string; run_id: string; tier: string; model: string; input_tokens: number; output_tokens: number; cost: number; status: number }>("SELECT * FROM usage")!;
  assert.deepEqual([u.source, u.device_id, u.run_id, u.tier, u.model, u.input_tokens, u.output_tokens, u.status], ["proxy", "dev_fake1", "r_p4", "chat", "claude-fake-chat", 11, 7, 200]);
  assert.ok(Math.abs(u.cost - (11 * 1 + 7 * 2) / 1e6) < 1e-12);
  const req = s.db.one<{ body_ref: string; bytes: number }>("SELECT body_ref, bytes FROM requests WHERE run_id = 'r_p4'")!;
  const f = join(s.h.blobs, req.body_ref.slice(5));
  assert.ok(existsSync(f));
  assert.equal(readFileSync(f).length, req.bytes);
  assert.equal(JSON.parse(gunzipSync(readFileSync(f)).toString()).model, "claude-fake-chat");
  // a light-role run's requests are metered but not kept
  const t2 = run(s.db, "r_p5", { role: "lens" });
  await (await ask(s.base, t2, { model: "sbot-chat" })).text();
  assert.equal(s.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM requests WHERE run_id = 'r_p5'")!.n, 0);
  await s.done();
});

test("model change: thinking dropped, tool ids reshaped for the target family, pairs kept", async () => {
  const s = await setup();
  s.db.run("INSERT INTO sessions(key, harness, model, status) VALUES ('client:main', 'pi', 'gpt-fake-old', 'active')");
  const tok = run(s.db, "r_p6");
  const messages = [
    { role: "user", content: "查一下" },
    { role: "assistant", content: [{ type: "thinking", thinking: "…", signature: "sig" }, { type: "tool_use", id: "call_abc123", name: "memory_read", input: { path: "x" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "call_abc123", content: "ok" }] },
  ];
  await (await ask(s.base, tok, { model: "sbot-chat", messages })).text();
  const sent = s.llm.seen[0]!.body.messages;
  assert.ok(!sent[1].content.some((b: { type: string }) => b.type === "thinking"));
  const id = sent[1].content[0].id;
  assert.match(id, /^toolu_/);
  assert.equal(sent[2].content[0].tool_use_id, id);
  assert.equal(s.db.one<{ m: string }>("SELECT model AS m FROM sessions WHERE key = 'client:main'")!.m, "claude-fake-chat", "the lane's last model is remembered");
  // same model next time: thinking stays
  const same = { messages: [{ role: "assistant", content: [{ type: "thinking", thinking: "…" }, { type: "text", text: "x" }] }] };
  assert.equal(shapeForModel(structuredClone(same), "claude-fake-chat", "claude-fake-chat"), false);
  const toGpt = { messages: [{ role: "assistant", content: [{ type: "tool_use", id: "toolu_x1", name: "a", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_x1" }] }] };
  assert.equal(shapeForModel(toGpt, "gpt-fake-expert", "claude-fake-chat"), true);
  assert.match((toGpt.messages[0]!.content[0] as { id: string }).id, /^call_/);
  assert.equal((toGpt.messages[0]!.content[0] as { id: string }).id, (toGpt.messages[1]!.content[0] as { tool_use_id: string }).tool_use_id);
  await s.done();
});

test("OpenAI Chat Completions adapter: non-streaming, streaming (with tool_calls), keyless loopback, and NULL unpriced cost", async () => {
  const http = await import("node:http");
  const seenReqs: { url: string; auth?: string; body: Record<string, any> }[] = [];
  const oaiServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c)).on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, any>;
      seenReqs.push({ url: req.url ?? "", auth: req.headers.authorization, body });

      if (body.stream === true) {
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
        const events = [
          { id: "chatcmpl-s1", model: body.model, choices: [{ index: 0, delta: { role: "assistant", content: "先查一下" }, finish_reason: null }] },
          { id: "chatcmpl-s1", model: body.model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_stream_1", type: "function", function: { name: "lookup", arguments: '{"q":' } }] }, finish_reason: null }] },
          { id: "chatcmpl-s1", model: body.model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"天气"}' } }] }, finish_reason: null }] },
          { id: "chatcmpl-s1", model: body.model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
          { id: "chatcmpl-s1", model: body.model, choices: [], usage: { prompt_tokens: 42, completion_tokens: 19, prompt_tokens_details: { cached_tokens: 10 } } },
        ];
        for (const ev of events) res.write(`data: ${JSON.stringify(ev)}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "chatcmpl-j1",
        model: body.model,
        choices: [{
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: "你好，这是 OpenAI 兼容回复。" },
        }],
        usage: { prompt_tokens: 25, completion_tokens: 13 },
      }));
    });
  });
  await new Promise<void>((r) => oaiServer.listen(0, "127.0.0.1", r));
  const oaiPort = (oaiServer.address() as { port: number }).port;

  // Notice: `local_oai` uses /v1 URL (auto-inferred as openai!), has NO price, and references an UNSET key_ref (keyless loopback!)
  const s = await setup(() => [
    "endpoints:",
    "  local_oai:",
    `    base_url: http://127.0.0.1:${oaiPort}/v1`,
    "    auth: bearer",
    "    key_ref: OLLAMA_UNSET_KEY",
    "tiers:",
    "  chat: { endpoint: local_oai, model: qwen2.5:14b, thinking_budget: 2048 }",
    "  work: { endpoint: local_oai, model: deepseek-chat, price: { in: 1, out: 2 } }",
    "  light: { endpoint: local_oai, model: qwen2.5:7b }",
    "",
  ].join("\n"));

  try {
    // 1) Non-streaming Anthropic request -> OpenAI /v1/chat/completions (keyless loopback, no Anthropic thinking injected!)
    const tok1 = run(s.db, "r_oai_1", { tier: "chat" });
    const r1 = await ask(s.base, tok1, {
      model: "ut-chat",
      stream: false,
      system: "你是助手",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "lookup", input: { q: "a" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      ],
      tools: [{ name: "lookup", description: "search", input_schema: { type: "object", properties: { q: { type: "string" } } } }],
    });
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as Record<string, any>;
    assert.equal(j1.type, "message");
    assert.equal(j1.stop_reason, "end_turn");
    assert.equal(j1.content[0].type, "text");
    assert.equal(j1.content[0].text, "你好，这是 OpenAI 兼容回复。");
    assert.deepEqual(j1.usage, { input_tokens: 25, output_tokens: 13 });

    // Upstream received normalized /v1/chat/completions (not /v1/v1/...), no auth header, no thinking param
    assert.equal(seenReqs[0]!.url, "/v1/chat/completions");
    assert.equal(seenReqs[0]!.auth, undefined);
    assert.equal(seenReqs[0]!.body.thinking, undefined);
    assert.equal(seenReqs[0]!.body.messages[0].role, "system");
    assert.equal(seenReqs[0]!.body.messages[3].role, "tool");
    assert.equal(seenReqs[0]!.body.tools[0].function.name, "lookup");

    // Unpriced tier stores cost = NULL (never masks unpriced as 0)
    const u1 = s.db.one<{ input_tokens: number; output_tokens: number; cost: number | null }>(
      "SELECT input_tokens, output_tokens, cost FROM usage WHERE run_id = 'r_oai_1'",
    )!;
    assert.equal(u1.input_tokens, 25);
    assert.equal(u1.output_tokens, 13);
    assert.equal(u1.cost, null, "unpriced tier must store NULL cost");

    // 2) Streaming SSE Anthropic request -> OpenAI SSE -> Anthropic SSE with text + tool_calls + usage
    const tok2 = run(s.db, "r_oai_2", { tier: "work" });
    const r2 = await ask(s.base, tok2, { model: "ut-work", stream: true });
    assert.equal(r2.status, 200);
    assert.match(r2.headers.get("content-type") ?? "", /text\/event-stream/);
    const sseText = await r2.text();
    assert.match(sseText, /event: message_start/);
    assert.match(sseText, /"type":"text_delta","text":"先查一下"/);
    assert.match(sseText, /"type":"tool_use","id":"call_stream_1","name":"lookup"/);
    assert.match(sseText, /"type":"input_json_delta","partial_json":"\{\\"q\\":/);
    assert.match(sseText, /"stop_reason":"tool_use"/);
    assert.match(sseText, /event: message_stop/);

    const u2 = s.db.one<{ input_tokens: number; output_tokens: number; cache_read: number; cost: number | null }>(
      "SELECT input_tokens, output_tokens, cache_read, cost FROM usage WHERE run_id = 'r_oai_2'",
    )!;
    assert.equal(u2.input_tokens, 42);
    assert.equal(u2.output_tokens, 19);
    assert.equal(u2.cache_read, 10);
    assert.ok(typeof u2.cost === "number" && u2.cost > 0);
  } finally {
    await s.done();
    await new Promise<void>((r) => oaiServer.close(() => r()));
  }
});
