// Issue #189 (PD-05): Lightweight config-driven "Specialists" (专项幕僚) —
// config/specialists.yaml schema/form/widening, safe instructions path resolution,
// Entry 1 (task_start + liveTasksSection + MCP/readonly enforcement + #186 report-back),
// Entry 2 (direct sidebar thread + work-domain self/ isolation + readonly pi/agy enforcement + fail-closed).
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Req, Res } from "../../protocol/frames.ts";
import type { Hello } from "../../protocol/node/hello.ts";
import { PROTOCOL } from "../../protocol/version.ts";
import { ambientHome } from "./helpers.ts";
import { w1dHome } from "./w1d-helpers.ts";
import { openDb } from "../src/db/db.ts";
import { createApi, type DispatchCaller } from "../src/api/index.ts";
import { authorize } from "../src/link/roles.ts";
import { parseConfig, CONFIG_FILES } from "../src/config/schemas.ts";
import { loadAll, parseText, specialistsConf, useConfigDir } from "../src/config/load.ts";
import { widening } from "../src/config/widening.ts";
import { specProblems } from "../src/config/form.ts";
import { SEED_CONFIG } from "../src/config/write.ts";
import { ensureConfigRepo } from "../src/config/seed.ts";
import { resolveSpecialistInstructions, validateSpecialistInstructions } from "../src/config/specialists.ts";
import { ensureRepo } from "../src/memory/repo.ts";
import { addLearned } from "../src/improve/learned.ts";
import { NodeRegistry } from "../src/tasks/nodes.ts";
import { TaskEngine } from "../src/tasks/engine.ts";
import { nodeRoutes } from "../src/tasks/node-api.ts";
import { nodeTools } from "../src/tasks/tools.ts";
import { registerBuiltinTools } from "../src/tools/builtin.ts";
import { registerTaskTools, setTaskRuntime } from "../src/tools/tasks.ts";
import { registerKbTools, kbScopeFor } from "../src/tools/kb.ts";
import { registerLedgerTools } from "../src/ledgers/tools.ts";
import { callTool, toolNamed, type ToolCtx } from "../src/tools/registry.ts";
import { liveTasksSection } from "../src/runner/prompt.ts";
import { classifyNative, getSpecialistLanePolicy } from "../src/runner/agy-permission.ts";
import { Dispatcher } from "../src/dispatch.ts";
import { ingest } from "../src/inbox.ts";
import { createThreadAutoTitler } from "../src/api/auto-title.ts";
import { colOf, type TurnContext } from "../src/turn.ts";
import { setAdminSink } from "../src/notify.ts";
import { refreshKnown } from "../src/tools/redact.ts";
import type { NodePeer } from "../src/link/session.ts";
import type { RunOpts, RunResult, Runner } from "../src/runner/types.ts";

registerBuiltinTools();
registerTaskTools();
registerKbTools();
registerLedgerTools();

const CLIENT: DispatchCaller = { device_id: "d".repeat(64), role: "client" };
let reqSeq = 0;
let opSeq = 0;
const nextOp = () => `op_sp_${String(++opSeq).padStart(4, "0")}`;
const mkReq = (method: Req["method"], path: string, body?: unknown): Req => ({
  t: "req",
  id: ++reqSeq,
  method,
  path,
  ...(body !== undefined ? { body: body as never } : {}),
  ...(method !== "GET" ? { client_op_id: nextOp() } : {}),
});

type Handler = (body: any, path: string) => { status: number; body?: unknown };

class FakeNode implements NodePeer {
  readonly id: string;
  readonly got: { method: string; path: string; body: any }[] = [];
  on: Record<string, Handler> = {};
  #api: ReturnType<typeof createApi>;
  #n = 1;
  #seq = new Map<string, number>();

  constructor(id: string, api: ReturnType<typeof createApi>) {
    this.id = id;
    this.#api = api;
    this.on = {
      "POST /node/v1/sessions": (b) => ({
        status: 200,
        body: {
          session_ref: b.resume_ref ?? `s-${b.task_id}-${b.attempt}`,
          workdir: b.cwd,
        },
      }),
      "POST turns": () => ({ status: 200, body: {} }),
      "POST steer": () => ({ status: 200, body: { applied: true } }),
      "POST interrupt": () => ({ status: 200, body: {} }),
      "DELETE session": () => ({ status: 200, body: { released: true } }),
    };
  }

  async request(method: Req["method"], path: string, body: unknown): Promise<Res> {
    this.got.push({ method, path, body });
    const key = this.on[`${method} ${path}`]
      ? `${method} ${path}`
      : /\/turns$/.test(path) ? "POST turns"
      : /\/steer$/.test(path) ? "POST steer"
      : /\/interrupt$/.test(path) ? "POST interrupt"
      : method === "DELETE" ? "DELETE session"
      : `${method} ${path}`;
    const h = this.on[key];
    const r = h ? h(body, path) : { status: 404, body: { error: "fake: no route" } };
    return { t: "res", id: 0, status: r.status, ...(r.body === undefined ? {} : { body: r.body }) } as Res;
  }

  caller(): DispatchCaller { return { device_id: this.id, role: "node", peer: this }; }
  post(path: string, body: unknown, method: Req["method"] = "POST") {
    return this.#api.dispatch({ t: "req", id: this.#n++, method, path, body } as Req, this.caller());
  }

  hello(extra: Partial<Hello> = {}) {
    return this.post("/node/v1/hello", {
      version: PROTOCOL.current,
      sha: "nodesha0000",
      os: "darwin",
      agents: [{ kind: "agy", version: "1.0.0" }, { kind: "claude", version: "1.0.0" }],
      capabilities: {
        agy: { steer: true, resume: true, permissions: true, ask: true },
        claude: { steer: true, resume: true, permissions: true, ask: true },
      },
      quotas: {},
      cwd: "/tmp/demo-ws",
      app_version: "0.4.0",
      sessions: [],
      ...extra,
    });
  }

  events(task: string, attempt: number, es: unknown[]) {
    const k = `${task}:${attempt}`;
    const from = this.#seq.get(k) ?? 0;
    this.#seq.set(k, from + es.length);
    return this.post(`/node/v1/tasks/${task}/events`, {
      attempt,
      from_seq: from,
      events: es.map((e, i) => ({ seq: from + i, ts: Date.now(), e })),
    });
  }
}

class ScriptedRunner implements Runner {
  calls: RunOpts[] = [];
  script: (o: RunOpts) => Promise<Partial<RunResult>> | Partial<RunResult>;
  constructor(script: (o: RunOpts) => Promise<Partial<RunResult>> | Partial<RunResult> = () => ({ output: "审校完毕。" })) {
    this.script = script;
  }
  async run(o: RunOpts): Promise<RunResult> {
    this.calls.push(o);
    const r = await this.script(o);
    return {
      output: r.output ?? "",
      fullText: r.output ?? "",
      session_ref: `sess-${o.lane}`,
      stop: "done",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      tools: [],
      undelivered: [],
      ...r,
    };
  }
  async steer() { return false; }
}

async function until(fn: () => boolean, ms = 4000, label = "condition") {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

// ── 1. Schema, Seed, FormSpec & Path-Traversal Defense ──────────────────────────────────────────────────────────

test("specialists.yaml: seed parses, FormSpec aligns 1:1, and path traversal / symlink escapes are blocked", async () => {
  assert.ok(CONFIG_FILES.includes("specialists.yaml"));
  assert.deepEqual(specProblems(), [], "every FormSpec including specialists.yaml must match its Zod schema");

  const seedText = readFileSync(join(SEED_CONFIG, "specialists.yaml"), "utf8");
  assert.equal(seedText.includes("\u4e3b\u4eba"), false, "seed template must never contain banned honorific (PD-02)");
  const parsedSeed = parseText("specialists.yaml", seedText) as { specialists: unknown[] };
  assert.deepEqual(parsedSeed.specialists, []);

  // Valid inline and relative agent-home/specialists/<id>.md refs
  assert.equal(
    parseConfig("specialists.yaml", {
      specialists: [
        {
          id: "compliance-auditor",
          name: "合规审计官",
          description: "审查隐私与权限边界",
          instructions: "agent-home/specialists/compliance-auditor.md",
        },
        {
          id: "article-reviewer",
          name: "文章审校官",
          description: "核对论证结构与措辞",
          instructions: "先给结论，指出事实硬伤与赘词。",
          tier: "expert",
        },
      ],
    }).success,
    true,
  );

  // Duplicate IDs rejected
  assert.equal(
    parseConfig("specialists.yaml", {
      specialists: [
        { id: "dup-role", name: "一", description: "描述一", instructions: "指令一" },
        { id: "dup-role", name: "二", description: "描述二", instructions: "指令二" },
      ],
    }).success,
    false,
  );

  // Bad slug IDs rejected
  for (const badId of ["", "A", "BadUpper", "../escape", "a/b", "1start"]) {
    assert.equal(
      parseConfig("specialists.yaml", {
        specialists: [{ id: badId, name: "测", description: "测", instructions: "测" }],
      }).success,
      false,
      `bad id should fail: ${badId}`,
    );
  }

  // Path traversal attempts rejected by both validator and Zod schema
  const badPaths = [
    "../secrets.env",
    "agent-home/specialists/../../secrets.env",
    "agent-home/self/practice.md",
    "specialists/../self/practice.md",
    "specialists/nested/role.md",
    "agent-home/specialists/role.txt",
    "/etc/passwd",
    "~/self.yaml",
    "file:../keys/hub.key",
    "agent-home\\specialists\\role.md",
  ];
  for (const p of badPaths) {
    assert.ok(validateSpecialistInstructions(p) !== null, `path must be rejected: ${p}`);
    assert.equal(
      parseConfig("specialists.yaml", {
        specialists: [{ id: "bad-ref", name: "测", description: "测", instructions: p }],
      }).success,
      false,
      `schema must reject traversal path: ${p}`,
    );
  }

  // Runtime resolver: valid file, missing file, and symlink escape outside agent-home/specialists/
  const { h, db } = await ambientHome("sp-path");
  try {
    mkdirSync(join(h.agentHome, "specialists"), { recursive: true });
    mkdirSync(join(h.agentHome, "self"), { recursive: true });
    writeFileSync(join(h.agentHome, "specialists", "compliance.md"), "# 合规准则\n严禁明文密钥。\n");
    writeFileSync(join(h.agentHome, "self", "practice.md"), "虚构私人练习记录。\n");
    symlinkSync(join(h.agentHome, "self", "practice.md"), join(h.agentHome, "specialists", "leak-link.md"));

    assert.equal(
      resolveSpecialistInstructions({ id: "t1", name: "测试", instructions: "直接内联审校指令" }, h.agentHome).source,
      "inline",
    );
    const ok = resolveSpecialistInstructions(
      { id: "compliance", name: "合规审计官", instructions: "agent-home/specialists/compliance.md" },
      h.agentHome,
    );
    assert.equal(ok.source, "file");
    assert.match(ok.text, /严禁明文密钥/);

    assert.throws(
      () => resolveSpecialistInstructions({ id: "nf", name: "测", instructions: "agent-home/specialists/not-found.md" }, h.agentHome),
      /不存在/,
    );
    assert.throws(
      () => resolveSpecialistInstructions({ id: "lk", name: "测", instructions: "agent-home/specialists/leak-link.md" }, h.agentHome),
      /越出|越界/,
    );
  } finally {
    db.close();
  }
});

// ── 2. Widening Guard & Form API ────────────────────────────────────────────────────────────────────────────────

test("widening & config API: readonly=false and domain=personal require 409 need_ack; defaults and tightening stay quiet", async () => {
  const { h, db } = await ambientHome("sp-widen", {
    "mcp.yaml": [
      "servers:",
      "  - id: docs_ro",
      "    transport: stdio",
      "    command: /usr/bin/true",
      "    write_capable: false",
      "    enabled: true",
      "",
    ].join("\n"),
  });
  db.run(
    "INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'mac', ?, ?)",
    CLIENT.device_id,
    Buffer.alloc(32, 3),
    Date.now(),
  );
  await ensureConfigRepo(h.config);
  useConfigDir(h.config);
  loadAll();
  const notices: string[] = [];
  setAdminSink((t) => { notices.push(t); });

  const api = createApi({
    db,
    blobs: h.blobs,
    hubSha: () => "sha-sp",
    pump: { beatMs: 60_000 },
    itself: { writes: { agentHome: h.agentHome, secretsFile: h.secrets, keysDir: h.keys } },
  });

  try {
    // Form endpoint populates mcp_servers options from mcp.yaml
    const formRes = await api.dispatch(mkReq("GET", "/api/v1/config/specialists.yaml/form"), CLIENT);
    assert.equal(formRes.status, 200);
    const formBody = formRes.body as { hash: string; context?: { options?: { mcp_servers?: { value: string }[] } } };
    assert.deepEqual(formBody.context?.options?.mcp_servers?.map((o) => o.value), ["docs_ro"]);

    // Adding a default readonly + work specialist: 0 widenings, 200 immediately
    const roYaml = [
      "specialists:",
      "  - id: compliance-auditor",
      "    name: 合规审计官",
      "    description: 只读核对红线与合规风险",
      "    instructions: 逐条核对合规边界，只出审计结论不改代码。",
      "    domain: work",
      "    readonly: true",
      "    enabled: true",
      "",
    ].join("\n");
    const saveRo = await api.dispatch(mkReq("PUT", "/api/v1/config/specialists.yaml", { yaml: roYaml, hash: formBody.hash }), CLIENT);
    assert.equal(saveRo.status, 200, JSON.stringify(saveRo.body));
    const h1 = (saveRo.body as { hash: string }).hash;

    // Widening readonly: true -> false must 409 need_ack
    const rwYaml = roYaml.replace("readonly: true", "readonly: false");
    const tryRw = await api.dispatch(mkReq("PUT", "/api/v1/config/specialists.yaml", { yaml: rwYaml, hash: h1 }), CLIENT);
    assert.equal(tryRw.status, 409);
    const rwBody = tryRw.body as { need_ack: string[] };
    assert.ok(rwBody.need_ack.some((m) => m.includes("readonly: false") && m.includes("合规审计官")));

    // Re-send with ack succeeds and emits admin notice
    const saveRw = await api.dispatch(mkReq("PUT", "/api/v1/config/specialists.yaml", { yaml: rwYaml, hash: h1, ack: rwBody.need_ack }), CLIENT);
    assert.equal(saveRw.status, 200, JSON.stringify(saveRw.body));
    assert.ok(notices.some((n) => n.includes("specialists.yaml") && n.includes("readonly: false")));
    const h2 = (saveRw.body as { hash: string }).hash;

    // Widening domain: work -> personal must 409 need_ack
    const persYaml = rwYaml.replace("domain: work", "domain: personal");
    const tryPers = await api.dispatch(mkReq("PUT", "/api/v1/config/specialists.yaml", { yaml: persYaml, hash: h2 }), CLIENT);
    assert.equal(tryPers.status, 409);
    const persBody = tryPers.body as { need_ack: string[] };
    assert.ok(persBody.need_ack.some((m) => m.includes("personal") && m.includes("self/")));

    const savePers = await api.dispatch(mkReq("PUT", "/api/v1/config/specialists.yaml", { yaml: persYaml, hash: h2, ack: persBody.need_ack }), CLIENT);
    assert.equal(savePers.status, 200);
    const h3 = (savePers.body as { hash: string }).hash;

    // Tightening back to readonly: true + domain: work is quiet (0 widenings)
    const tighten = await api.dispatch(mkReq("PUT", "/api/v1/config/specialists.yaml", { yaml: roYaml, hash: h3 }), CLIENT);
    assert.equal(tighten.status, 200);

    // Pure widening() unit check: re-enabling a disabled writable specialist also triggers widening
    const reenableWiden = widening(
      "specialists.yaml",
      { specialists: [{ id: "x", name: "改稿官", description: "d", instructions: "i", domain: "work", readonly: false, enabled: false }] },
      { specialists: [{ id: "x", name: "改稿官", description: "d", instructions: "i", domain: "work", readonly: false, enabled: true }] },
    );
    assert.equal(reenableWiden.length, 1);
    assert.match(reenableWiden[0]!, /readonly: false/);
  } finally {
    api.stop();
    useConfigDir(undefined);
    db.close();
  }
});

// ── 3. Entry 1: Main Secretary Swarm Dispatch (liveTasksSection + task_start + MCP/readonly + #186 report-back) ─

test("Entry 1 (Swarm): liveTasksSection isolation, task_start(specialist) enforcement, MCP allowlist & #186 report-back", async () => {
  const { h, db } = await ambientHome("sp-swarm", {
    "people.yaml": "owner:\n  name: 林测\n",
    "mcp.yaml": [
      "servers:",
      "  - id: docs_ro",
      "    transport: stdio",
      "    command: /usr/bin/true",
      "    write_capable: false",
      "    enabled: true",
      "  - id: ops_rw",
      "    transport: stdio",
      "    command: /usr/bin/true",
      "    write_capable: true",
      "    enabled: true",
      "  - id: extra_ro",
      "    transport: stdio",
      "    command: /usr/bin/true",
      "    write_capable: false",
      "    enabled: true",
      "",
    ].join("\n"),
    "specialists.yaml": [
      "specialists:",
      "  - id: compliance-auditor",
      "    name: 合规审计官",
      "    description: 严格审计隐私与权限风险",
      "    instructions: agent-home/specialists/compliance-auditor.md",
      "    domain: work",
      "    readonly: true",
      "    agent: claude",
      "    mcp_servers:",
      "      - docs_ro",
      "      - ops_rw",
      "    enabled: true",
      "  - id: plain-reviewer",
      "    name: 极简审校官",
      "    description: 无外部 MCP 的纯文本审校",
      "    instructions: 逐句核对逻辑漏洞。",
      "    domain: work",
      "    readonly: true",
      "    enabled: true",
      "  - id: private-coach",
      "    name: 私人复盘顾问",
      "    description: 仅限私密场景使用",
      "    instructions: 协助个人日课回顾。",
      "    domain: personal",
      "    readonly: true",
      "    enabled: true",
      "  - id: retired-role",
      "    name: 已停用角色",
      "    description: 不应出现",
      "    instructions: 停用。",
      "    enabled: false",
      "",
    ].join("\n"),
  });
  mkdirSync(join(h.agentHome, "specialists"), { recursive: true });
  writeFileSync(join(h.agentHome, "specialists", "compliance-auditor.md"), "审计原则：逐条检查四条安全底线，严禁改写文件。\n");
  useConfigDir(h.config);
  loadAll();
  refreshKnown();
  setAdminSink(() => {});

  const nodes = new NodeRegistry({ db, hubSha: () => "hubsha-sp", tools: nodeTools });
  const engine = new TaskEngine({ db, h, nodes });
  setTaskRuntime({ tasks: engine, nodes });
  const api = createApi({
    db,
    blobs: h.blobs,
    hubSha: () => "hubsha-sp",
    authorize,
    tasks: engine,
    node: nodeRoutes({ blobs: h.blobs, nodes, engine }),
  });
  const local = new FakeNode("local", api);
  await local.hello();

  const makeCtx = (
    src = "owner@client",
    lane = "console:main",
    turn: TurnContext = { channel: "client", surface: "client", lane },
  ): ToolCtx => {
    const run_id = `r_sp_${++reqSeq}`;
    db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES (?,?,?, 'main', 'chat', 'running', ?)", run_id, lane, lane, Date.now());
    return { db, h, run_id, lane, src, col: colOf(src), turn, tasks: engine, taskNodes: nodes, replies: 0 };
  };

  try {
    // 1) liveTasksSection visibility matrix
    const now = Date.now();
    const typedSec = liveTasksSection(db, nodes, "typed", now, "console:main");
    assert.match(typedSec, /compliance-auditor/);
    assert.match(typedSec, /合规审计官/);
    assert.match(typedSec, /private-coach/);
    assert.ok(!typedSec.includes("retired-role"), "disabled specialist must be hidden");

    const wbSec = liveTasksSection(db, nodes, "typed", now, "feishu:wb:ops");
    assert.match(wbSec, /compliance-auditor/);
    assert.ok(!wbSec.includes("private-coach"), "shared workbench must hide personal specialists");

    const sysSec = liveTasksSection(db, nodes, "system", now, "console:main");
    assert.match(sysSec, /compliance-auditor/);
    assert.ok(!sysSec.includes("private-coach"), "system turns must hide personal specialists");

    assert.equal(liveTasksSection(db, nodes, "others", now, "feishu:chat:oc_demo"), "", "others col must get empty string");

    // 2) Guard rejections on task_start
    const taskStart = toolNamed("task_start")!;
    const badMissing = await callTool(taskStart, { goal: "测", specialist: "no-such-role" }, makeCtx());
    assert.match(badMissing, /没有找到专项幕僚/);

    const badDisabled = await callTool(taskStart, { goal: "测", specialist: "retired-role" }, makeCtx());
    assert.match(badDisabled, /已停用/);

    const badSharedPersonal = await callTool(
      taskStart,
      { goal: "测", specialist: "private-coach" },
      makeCtx("owner@feishu:workbench", "feishu:wb:ops", { channel: "feishu", surface: "feishu:workbench", lane: "feishu:wb:ops" }),
    );
    assert.match(badSharedPersonal, /私人域/);

    const pmId = Number(db.run("INSERT INTO matters(title, domain, status, opened_at) VALUES ('虚构私事', 'personal', 'active', ?)", Date.now()).lastInsertRowid);
    const badWorkPersonalMatter = await callTool(
      taskStart,
      { goal: "测", specialist: "compliance-auditor", matter_id: pmId },
      makeCtx(),
    );
    assert.match(badWorkPersonalMatter, /私人事项/);

    // 3) Dispatch compliance-auditor (even when caller tries permission: "workspace-auto")
    const out1 = await callTool(
      taskStart,
      { goal: "审查 PR #189 的权限改动", specialist: "compliance-auditor", permission: "workspace-auto" },
      makeCtx(),
    );
    const m1 = /已派发后台任务\s+([a-z0-9_]+)/i.exec(out1);
    assert.ok(m1, `expected task id in: ${out1}`);
    const tid1 = m1[1]!;
    assert.match(out1, /专项幕僚：合规审计官/);

    await until(() => local.got.some((g) => g.path === "/node/v1/sessions" && g.body.task_id === tid1), 3000, "session open");
    const open1 = local.got.find((g) => g.path === "/node/v1/sessions" && g.body.task_id === tid1)!;
    assert.equal(open1.body.agent, "claude", "specialist default agent must apply");
    assert.equal(open1.body.permission, "strict", "readonly specialist must force strict permission");
    assert.match(open1.body.prompt, /严禁改写文件/);
    assert.match(open1.body.prompt, /权限硬约束（只读模式）/);
    // External MCP allowlist: docs_ro passes, ops_rw dropped (write_capable on readonly), extra_ro dropped (not in allowlist)
    const mcpIds1 = ((open1.body.mcp_servers ?? []) as { id: string }[]).map((s) => s.id);
    assert.deepEqual(mcpIds1, ["docs_ro"]);

    // 4) Node tool-call enforcement: readonly specialist task cannot invoke non-readonly system tools (e.g. send)
    const denySend = await local.post("/node/v1/tool-calls", {
      task_id: tid1,
      attempt: 1,
      tool_call_id: "tc_ro_send",
      name: "send",
      args: { channel: "feishu", target: "oc_demo", text: "不该发出" },
    });
    assert.equal(denySend.status, 200);
    const denyBody = denySend.body as { text: string; is_error?: boolean };
    assert.equal(denyBody.is_error, true);
    assert.match(String(denyBody.text), /只读模式/);

    // 5) Specialist with empty mcp_servers gets zero external MCPs
    const out2 = await callTool(taskStart, { goal: "审校产品文案", specialist: "plain-reviewer" }, makeCtx());
    const tid2 = /已派发后台任务\s+([a-z0-9_]+)/i.exec(out2)![1]!;
    await until(() => local.got.some((g) => g.path === "/node/v1/sessions" && g.body.task_id === tid2), 3000, "session 2 open");
    const open2 = local.got.find((g) => g.path === "/node/v1/sessions" && g.body.task_id === tid2)!;
    assert.equal(open2.body.mcp_servers, undefined, "empty mcp_servers must not widen to any external MCP");

    // 6) #186 report-back loop: task completes -> auto-ingests task_done into origin_lane
    await local.post("/node/v1/tool-calls", {
      task_id: tid1,
      attempt: 1,
      tool_call_id: "tc_report",
      name: "submit_report",
      args: { summary: "合规审计通过：未发现越权放宽。" },
    });
    await local.events(tid1, 1, [{ k: "turn_end", stop: "done" }]);
    const reportRow = db.one<{ lane: string; source: string; payload_json: string }>(
      "SELECT lane, source, payload_json FROM inbox WHERE source = 'task_done' AND lane = 'console:main' ORDER BY id DESC LIMIT 1",
    );
    assert.ok(reportRow, "completed specialist task must auto-report back to origin_lane");
    assert.match(reportRow.payload_json, /合规审计通过/);
  } finally {
    setTaskRuntime(undefined);
    api.stop();
    useConfigDir(undefined);
    db.close();
  }
});

// ── 4. Entry 2: Direct Sidebar Thread (POST /threads + Dispatcher + self/ isolation + readonly pi/agy + auto-title) ─

test("Entry 2 (Direct Thread): POST /threads validation, work-domain self/ isolation, readonly pi & agy enforcement, fail-closed on disable", async () => {
  const h = await w1dHome("sp-direct", { port: 1 });
  const db = openDb(h.db);
  await ensureRepo(h.agentHome);
  mkdirSync(join(h.agentHome, "self"), { recursive: true });
  mkdirSync(join(h.agentHome, "specialists"), { recursive: true });

  // Seed private files that work-domain specialists must NEVER see
  writeFileSync(join(h.agentHome, "self", "practice.md"), "虚构私人修习密钥标记：PRIVATE_PRACTICE_TOKEN\n");
  writeFileSync(join(h.agentHome, "VOICE.md"), "虚构私人口吻标记：PRIVATE_VOICE_TOKEN\n");
  writeFileSync(join(h.agentHome, "USER.md"), "虚构私人画像标记：PRIVATE_USER_TOKEN\n");
  writeFileSync(join(h.agentHome, "MEMORY.md"), "虚构私人记忆标记：PRIVATE_MEMORY_TOKEN\n");
  writeFileSync(join(h.agentHome, "specialists", "compliance-auditor.md"), "你是严格只读的合规审计官，仅基于工作材料给审计意见。\n");

  const spYaml = [
    "specialists:",
    "  - id: compliance-auditor",
    "    name: 合规审计官",
    "    description: 审计隐私与越权风险",
    "    instructions: agent-home/specialists/compliance-auditor.md",
    "    domain: work",
    "    readonly: true",
    "    tier: expert",
    "    mcp_servers:",
    "      - docs_ro",
    "    enabled: true",
    "  - id: retired-role",
    "    name: 已停用审校",
    "    description: 已停用",
    "    instructions: 不应运行",
    "    enabled: false",
    "",
  ].join("\n");
  writeFileSync(join(h.config, "specialists.yaml"), spYaml);
  useConfigDir(h.config);
  loadAll();

  db.run(
    "INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'desktop', ?, ?)",
    CLIENT.device_id,
    Buffer.alloc(32, 9),
    Date.now(),
  );
  addLearned(db, { kind: "insight", text: "虚构私人洞见：PRIVATE_LEARNED_TOKEN", src: ["dream:2026-10-01"], visibility: "owner" });
  addLearned(db, { kind: "style", text: "虚构共享风格：SHARED_LEARNED_TOKEN", src: ["dream:2026-10-01"], visibility: "shared" });

  const api = createApi({ db, blobs: h.blobs, hubSha: () => "sha-direct", pump: { beatMs: 60_000 } });

  // Capture runtime state & run inside FakeRunner
  type Captured = {
    tier: string;
    system: string;
    toolNames: string[];
    memSelf: string;
    memSearchSelf: string;
    writeCall: string;
    sendCall: string;
    kbScope: string | null;
    agyPolicyPresent: boolean;
    agyEditVerdict: string;
    agySelfVerdict: string;
    agyBadMcpVerdict: string;
    agyGoodMcpVerdict: string;
    agyReadVerdict: string;
  };
  const capturedList: Captured[] = [];

  const runner = new ScriptedRunner(async (o) => {
    const memSelf = await callTool(toolNamed("memory_read")!, { path: "self/practice.md" }, o.ctx);
    const memSearchSelf = await callTool(toolNamed("memory_search")!, { query: "PRIVATE_PRACTICE_TOKEN" }, o.ctx);
    const writeCall = await callTool(toolNamed("write_file")!, { path: "/tmp/sp-nope.txt", content: "nope" }, o.ctx);
    const sendCall = await callTool(toolNamed("send")!, { channel: "feishu", target: "oc_demo", text: "nope" }, o.ctx);
    const kbScope = kbScopeFor(o.ctx.col, o.ctx.lane, db);

    const env = {
      ownTool: false,
      col: "typed" as const,
      lane: o.lane,
      sbotHome: h.root,
      workspaceDir: "/tmp/demo-ws",
      mode: "bold" as const,
      writeCapableMcpIds: new Set(["ops_rw"]),
    };
    capturedList.push({
      tier: o.tier,
      system: o.system,
      toolNames: o.tools.map((t) => t.name).sort(),
      memSelf,
      memSearchSelf,
      writeCall,
      sendCall,
      kbScope,
      agyPolicyPresent: Boolean(getSpecialistLanePolicy(o.lane)),
      agyEditVerdict: classifyNative({ title: "Edit README.md", kind: "edit", locations: [{ path: "/tmp/demo-ws/README.md" }] }, env).act,
      agySelfVerdict: classifyNative({ title: "Read practice", kind: "read", locations: [{ path: join(h.agentHome, "self", "practice.md") }] }, env).act,
      agyBadMcpVerdict: classifyNative({ title: "extra_ro:search_docs", kind: "read" }, env).act,
      agyGoodMcpVerdict: classifyNative({ title: "docs_ro:search_docs", kind: "read" }, env).act,
      agyReadVerdict: classifyNative({ title: "Read README", kind: "read", locations: [{ path: "/tmp/demo-ws/README.md" }] }, env).act,
    });
    return { output: "合规审计完成：未见违规项。" };
  });

  const dispatcher = new Dispatcher({ db, h, runner });

  try {
    // 1) POST /api/v1/threads validation
    const r404 = await api.dispatch(mkReq("POST", "/api/v1/threads", { specialist_id: "unknown-sp" }), CLIENT);
    assert.equal(r404.status, 404);

    const rDisabled = await api.dispatch(mkReq("POST", "/api/v1/threads", { specialist_id: "retired-role" }), CLIENT);
    assert.equal(rDisabled.status, 409);

    const rBadDomain = await api.dispatch(
      mkReq("POST", "/api/v1/threads", { specialist_id: "compliance-auditor", domain: "personal" }),
      CLIENT,
    );
    assert.equal(rBadDomain.status, 409);

    const pmId = Number(db.run("INSERT INTO matters(title, domain, status, opened_at) VALUES ('私人健康', 'personal', 'active', ?)", Date.now()).lastInsertRowid);
    const rBadMatter = await api.dispatch(
      mkReq("POST", "/api/v1/threads", { specialist_id: "compliance-auditor", matter_id: pmId }),
      CLIENT,
    );
    assert.equal(rBadMatter.status, 409);

    // Valid creation: specialist_id persisted, domain locked to work, title defaults to specialist name
    const rOk = await api.dispatch(mkReq("POST", "/api/v1/threads", { specialist_id: "compliance-auditor" }), CLIENT);
    assert.equal(rOk.status, 200, JSON.stringify(rOk.body));
    const th = (rOk.body as { thread: { id: string; lane: string; domain: string; title: string; specialist_id: string | null } }).thread;
    assert.equal(th.specialist_id, "compliance-auditor");
    assert.equal(th.domain, "work");
    assert.equal(th.title, "合规审计官");

    // 2) Dispatch message into specialist thread
    ingest(db, {
      lane: th.lane,
      kind: "user",
      source: "client",
      source_msg_id: "sp_m1",
      payload: { text: "请按工作规范审查这份方案。" },
      turn: { channel: "client", surface: "client", lane: th.lane },
      device_id: CLIENT.device_id,
    });
    dispatcher.start(30);
    await dispatcher.idle();

    assert.equal(capturedList.length, 1, "runner should have executed specialist turn");
    const c = capturedList[0]!;
    assert.equal(c.tier, "expert", "specialist configured tier should override default chat tier");
    assert.match(c.system, /专项幕僚角色/);
    assert.match(c.system, /你是严格只读的合规审计官/);
    // Strict work-domain isolation in system prompt
    assert.ok(!c.system.includes("PRIVATE_PRACTICE_TOKEN"), "work specialist must never load self/practice.md");
    assert.ok(!c.system.includes("PRIVATE_VOICE_TOKEN"), "work specialist must never load VOICE.md");
    assert.ok(!c.system.includes("PRIVATE_USER_TOKEN"), "work specialist must never load USER.md");
    assert.ok(!c.system.includes("PRIVATE_MEMORY_TOKEN"), "work specialist must never load MEMORY.md");
    assert.ok(!c.system.includes("PRIVATE_LEARNED_TOKEN"), "work specialist must never load owner-only learned items");
    assert.ok(c.system.includes("SHARED_LEARNED_TOKEN"), "shared work style stays visible");

    // Readonly + work toolset filtering
    for (const forbidden of ["write_file", "bash", "send", "task_start", "self_profile", "self_page", "self_list"]) {
      assert.equal(c.toolNames.includes(forbidden), false, `tool ${forbidden} must not be exposed to readonly work specialist`);
    }
    assert.ok(c.toolNames.includes("memory_read") && c.toolNames.includes("memory_search"));

    // Defense-in-depth inside callTool & kbScopeFor
    assert.match(c.memSelf, /^error:/, "memory_read on self/ must be refused");
    assert.ok(!c.memSearchSelf.includes("PRIVATE_PRACTICE_TOKEN"), "memory_search must exclude self/");
    assert.match(c.writeCall, /只读模式/);
    assert.match(c.sendCall, /只读模式/);
    assert.equal(c.kbScope, "work_only", "work specialist thread must clamp KB scope to work_only");

    // agy-permission enforcement during run, and cleanup after run
    assert.equal(c.agyPolicyPresent, true);
    assert.equal(c.agyEditVerdict, "deny", "readonly specialist must deny native edit");
    assert.equal(c.agySelfVerdict, "deny", "work specialist must deny reading self/practice.md");
    assert.equal(c.agyBadMcpVerdict, "deny", "unallowlisted colon MCP must be denied even if kind=read");
    assert.equal(c.agyGoodMcpVerdict, "allow", "allowlisted readonly MCP must be allowed");
    assert.equal(c.agyReadVerdict, "allow", "workspace file read must be allowed");
    assert.equal(getSpecialistLanePolicy(th.lane), undefined, "lane policy must be cleared after run finishes");

    // 3) auto-title must skip specialist threads (never overwrite specialist title or attach personal matter)
    let llmCalled = false;
    const titler = createThreadAutoTitler(db, async () => {
      llmCalled = true;
      return '{"title":"被误改的标题","matter_id":null}';
    });
    await titler({ lane: th.lane, runId: "r_sp_auto", status: "done" });
    assert.equal(llmCalled, false, "createThreadAutoTitler must skip specialist threads");
    assert.equal(db.one<{ title: string }>("SELECT title FROM threads WHERE lane = ?", th.lane)!.title, "合规审计官");

    // 4) Fail-closed when specialist is later disabled: never fall back to unrestricted main agent
    writeFileSync(join(h.config, "specialists.yaml"), spYaml.replace("enabled: true", "enabled: false"));
    loadAll();
    const callsBefore = runner.calls.length;
    ingest(db, {
      lane: th.lane,
      kind: "user",
      source: "client",
      source_msg_id: "sp_m2",
      payload: { text: "停用后再发一句" },
      turn: { channel: "client", surface: "client", lane: th.lane },
      device_id: CLIENT.device_id,
    });
    await dispatcher.idle();
    assert.equal(runner.calls.length, callsBefore, "disabled specialist must fail closed without invoking main runner");
    const lastOut = db.one<{ payload: string }>("SELECT payload FROM outbox WHERE lane = ? ORDER BY id DESC LIMIT 1", th.lane);
    assert.ok(lastOut && /已停用|specialists\.yaml/.test(lastOut.payload), `expected fail-closed notice, got: ${lastOut?.payload}`);
  } finally {
    await dispatcher.stop(1000);
    api.stop();
    useConfigDir(undefined);
    db.close();
  }
});
