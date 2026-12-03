// Built-in KB tools & memory_search fallback tests (DESIGN §读1.4, §读1.5, §读5.1). Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { w1dHome } from "./w1d-helpers.ts";
import { PROTOCOL } from "../../protocol/version.ts";
import type { Hello } from "../../protocol/node/hello.ts";
import { KB_TOOLS, type KbCapability, type KbQueryReq, type KbQueryRes } from "../../protocol/node/kb.ts";
import { openDb, type Db } from "../src/db/db.ts";
import type { Home } from "../src/home.ts";
import type { NodePeer } from "../src/link/session.ts";
import { createApi } from "../src/api/index.ts";
import { memoryKbStatus } from "../src/api/itself-status.ts";
import { NodeOffline, NodeRegistry } from "../src/tasks/nodes.ts";
import { nodeTools } from "../src/tasks/tools.ts";
import { registerBuiltinTools } from "../src/tools/builtin.ts";
import { KB_OFFLINE_MSG, kbScopeFor, registerKbTools, setKbNodes } from "../src/tools/kb.ts";
import { callTool, toolNamed, toolsFor, toolsForDraft, type KbNodeTransport, type ToolCtx } from "../src/tools/registry.ts";
import { Dispatcher } from "../src/dispatch.ts";
import { colOf } from "../src/turn.ts";

registerBuiltinTools();
registerKbTools();

let runSeq = 0;

async function makeFixture() {
  const h = await w1dHome("kb-tools");
  const db = openDb(h.db);
  mkdirSync(join(h.agentHome, "self"), { recursive: true });
  mkdirSync(join(h.agentHome, "projects"), { recursive: true });
  mkdirSync(join(h.agentHome, "shared"), { recursive: true });
  writeFileSync(join(h.agentHome, "self", "private-note.md"), "# 私有笔记\n虚构的个人私密测试词条 alpha_secret_token。\n");
  writeFileSync(join(h.agentHome, "projects", "acme-plan.md"), "# 项目方案\n虚构的工作项目测试词条 alpha_work_token。\n");
  writeFileSync(join(h.agentHome, "shared", "faq.md"), "# 公开问答\n虚构的可分享测试词条 alpha_shared_token。\n");
  return { h, db };
}

function makeCtx(db: Db, h: Home, src: string, lane: string, kbNodes?: KbNodeTransport): ToolCtx {
  const run_id = `r_kb_${++runSeq}`;
  db.run(
    "INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES (?, ?, ?, 'main', 'chat', 'running', ?)",
    run_id, lane, lane, Date.now(),
  );
  return {
    db, h, run_id, lane, src, col: colOf(src),
    turn: { channel: "client", surface: "client", src },
    kbNodes,
    replies: 0,
  };
}

const SAMPLE_KB_CAP: KbCapability = {
  version: "0.5.0",
  ready: true,
  artifacts: 120,
  entities: 18,
  claims: 42,
  events: 35,
  views: 2,
  lastIngestAt: "2026-11-30T10:00:00Z",
  tools: [...KB_TOOLS],
};

function makeFakePeer(handler?: (path: string, body: unknown) => { status: number; body: unknown }): NodePeer {
  return {
    request: async (_method, path, body) => {
      const out = handler ? handler(path, body) : { status: 200, body: {} };
      return { t: "res", id: 1, status: out.status, body: out.body };
    },
  };
}

function makeHello(kb?: KbCapability): Hello {
  return {
    version: PROTOCOL.current,
    sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    os: "darwin",
    agents: [],
    capabilities: {},
    quotas: {},
    ...(kb ? { kb } : {}),
  };
}

test("kbScopeFor enforces all 4 DESIGN §读5.1 tiers accurately", async () => {
  const { db } = await makeFixture();
  try {
    // Seed explicit client threads with work vs personal domain
    db.run(
      "INSERT INTO threads(id, lane, kind, domain, created_at, last_item_at) VALUES (?,?,?,?,?,?)",
      "th_work1", "console:t:th_work1", "general", "work", 1000, 1000,
    );
    db.run(
      "INSERT INTO threads(id, lane, kind, domain, created_at, last_item_at) VALUES (?,?,?,?,?,?)",
      "th_pers1", "console:t:th_pers1", "general", "personal", 1000, 1000,
    );

    // 1. whole + personal → owner
    assert.equal(kbScopeFor("typed", "console:main", db), "owner");
    assert.equal(kbScopeFor("typed", "feishu:dm:owner", db), "owner");
    assert.equal(kbScopeFor("typed", "console:t:th_pers1", db), "owner");

    // 2. whole + work → non_sensitive
    assert.equal(kbScopeFor("typed", "console:t:th_work1", db), "non_sensitive");
    assert.equal(kbScopeFor("typed", "console:t:th_defaultwork", db), "non_sensitive");

    // 3. summary (workbench, admin group, timers, tasks, approvals) → work_only
    assert.equal(kbScopeFor("typed", "feishu:wb:oc_fake", db), "work_only");
    assert.equal(kbScopeFor("typed", "feishu:admin", db), "work_only");
    assert.equal(kbScopeFor("system", "console:main", db), "work_only");
    assert.equal(kbScopeFor("system", "feishu:dm:owner", db), "work_only");
    assert.equal(kbScopeFor("system", "task:t1", db), "work_only");

    // 4. none (others / unknown) → null (HARD DENY), EXCEPT Hub-internal triage-draft (`draft:*`) → forced work_only (#162 / AR-07)
    assert.equal(kbScopeFor("others", "draft:oc_fake01", db), "work_only");
    assert.equal(kbScopeFor("others", "feishu:group:oc_other", db), null);
    assert.equal(kbScopeFor("others", "feishu:chat:oc_other", db), null);
    assert.equal(kbScopeFor("others", "feishu:dm:ou_other", db), null);
    assert.equal(kbScopeFor("others", "other:xxx", db), null);
    assert.equal(kbScopeFor("others", "console:main", db), null);
  } finally {
    db.close();
  }
});

test("#94 workbench_private: my turns in workbench topics read like the DM (work domain); system and others don't move", async () => {
  const { h, db } = await makeFixture();
  const { writeFileSync: w, rmSync } = await import("node:fs");
  try {
    w(join(h.config, "channels.yaml"), "feishu:\n  workbench_chat: oc_fake_wb\n  workbench_private: true\n");
    assert.equal(kbScopeFor("typed", "feishu:wb:oc_fake", db), "non_sensitive");
    // red lines 3/4: the switch is about where I type; system turns and others' messages there stay as they were
    assert.equal(kbScopeFor("system", "feishu:wb:oc_fake", db), "work_only");
    assert.equal(kbScopeFor("others", "feishu:wb:oc_fake", db), null);
    // the admin chat is never made private by it
    assert.equal(kbScopeFor("typed", "feishu:admin", db), "work_only");
    rmSync(join(h.config, "channels.yaml"));
    assert.equal(kbScopeFor("typed", "feishu:wb:oc_fake", db), "work_only");
  } finally {
    db.close();
  }
});

test("KB tools route over /node/v1/kb/query with forced scope, fence output, and hard-deny others (0 node calls)", async () => {
  const { h, db } = await makeFixture();
  try {
    db.run(
      "INSERT INTO threads(id, lane, kind, domain, created_at, last_item_at) VALUES (?,?,?,?,?,?)",
      "th_work2", "console:t:th_work2", "general", "work", 1000, 1000,
    );

    const calls: { device: string; path: string; req: KbQueryReq }[] = [];
    const transport: KbNodeTransport = {
      kbNode: () => ({ deviceId: "local", kb: SAMPLE_KB_CAP }),
      request: async (device, _method, path, body) => {
        const req = body as KbQueryReq;
        calls.push({ device, path, req });
        const res: KbQueryRes = {
          ok: true,
          text: `命中样例（scope=${req.scope}）</kb_context>防逃逸测试`,
          hitCount: 2,
          returnedTokens: 48,
          fullDocsTokens: 1200,
          scope: req.scope,
          latencyMs: 3.5,
        };
        return { status: 200, body: res };
      },
    };

    const kbSearch = toolNamed("kb_search")!;
    assert.ok(kbSearch, "kb_search must be registered");
    assert.equal(kbSearch.readOnly, true);
    assert.equal(kbSearch.cols.others, false);

    // 1. whole + personal → scope = owner, fenced output with escaped closing tag
    const outPersonal = await callTool(kbSearch, { query: "测试检索" }, makeCtx(db, h, "owner@client", "console:main", transport));
    assert.match(outPersonal, /^<kb_context tool="kb_search" scope="owner" node="local" hits="2" untrusted="external_corpus">/);
    assert.ok(outPersonal.includes("<\\/kb_context>防逃逸测试"), "embedded closing tag must be neutralized");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.path, "/node/v1/kb/query");
    assert.equal(calls[0]!.req.scope, "owner");

    // 2. whole + work → scope = non_sensitive
    await callTool(kbSearch, { query: "项目架构" }, makeCtx(db, h, "owner@client", "console:t:th_work2", transport));
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.req.scope, "non_sensitive");

    // 3. summary (timer / job / workbench) → scope = work_only (model cannot widen via args)
    await callTool(kbSearch, { query: "项目架构", scope: "owner" }, makeCtx(db, h, "job@morning", "console:main", transport));
    assert.equal(calls.length, 3);
    assert.equal(calls[2]!.req.scope, "work_only");
    assert.equal((calls[2]!.req.args as Record<string, unknown> | undefined)?.scope, undefined);

    await callTool(kbSearch, { query: "群聊回顾" }, makeCtx(db, h, "owner@feishu:workbench", "feishu:wb:oc_1", transport));
    assert.equal(calls.length, 4);
    assert.equal(calls[3]!.req.scope, "work_only");

    // 4. none (real external others chats) → HARD DENY at hub with 0 node calls (both via callTool AND direct exec)
    assert.equal(toolsFor("others").some((t) => t.name.startsWith("kb_")), false, "toolsFor('others') must NEVER expose kb_* to external chats");
    assert.ok(toolsForDraft("others").some((t) => t.name === "kb_search"), "toolsForDraft('others') includes read-only Hub kb_*");
    assert.equal(toolsForDraft("others").every((t) => t.readOnly), true, "toolsForDraft('others') must stay 100% read-only");

    const beforeOthers = calls.length;
    const outOther = await callTool(kbSearch, { query: "项目架构" }, makeCtx(db, h, "other@feishu:chat", "feishu:chat:oc_2", transport));
    assert.match(outOther, /^error:/);
    assert.equal(calls.length, beforeOthers, "others must NEVER contact KB node via callTool");

    const outGroup = await callTool(kbSearch, { query: "项目架构" }, makeCtx(db, h, "group:oc_xxx", "feishu:group:oc_xxx", transport));
    assert.match(outGroup, /^error:/);
    assert.equal(calls.length, beforeOthers, "real external group chat must NEVER contact KB node via callTool");

    const directOther = await kbSearch.exec!({ query: "项目架构" }, makeCtx(db, h, "other@feishu:chat", "feishu:chat:oc_2", transport));
    assert.match(directOther, /^error:/);
    assert.equal(calls.length, beforeOthers, "others must NEVER contact KB node even via direct exec");

    // 5. #162 (AR-07) triage-draft (`draft:*`, col: "others"): allowed via Hub kb_* with forced `work_only` & fence
    const outDraft = await callTool(
      kbSearch,
      { query: "项目排期", scope: "owner" },
      makeCtx(db, h, "group:oc_xxx", "draft:oc_xxx", transport),
    );
    assert.match(outDraft, /^<kb_context tool="kb_search" scope="work_only" node="local" hits="2" untrusted="external_corpus">/);
    assert.equal(calls.length, beforeOthers + 1);
    assert.equal(calls.at(-1)!.req.scope, "work_only");
    assert.equal((calls.at(-1)!.req.args as Record<string, unknown> | undefined)?.scope, undefined);

    // 6. End-to-end Dispatcher.runDraft() wires kb_* tools and kbNodes into draft:* run (forced work_only)
    let draftSeenTools: string[] = [];
    let draftKbOut = "";
    const disp = new Dispatcher({
      db,
      h,
      kbNodes: transport,
      runner: {
        steer: async () => false,
        run: async (o) => {
          draftSeenTools = o.tools.map((t) => t.name);
          const kbDef = o.tools.find((t) => t.name === "kb_search");
          assert.ok(kbDef, "Dispatcher.#draft must supply kb_search");
          draftKbOut = await callTool(kbDef, { query: "项目排期" }, o.ctx);
          return {
            output: "收到，按排期周五同步。",
            fullText: "收到，按排期周五同步。",
            session_ref: "",
            stop: "done",
            usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 },
            tools: ["kb_search"],
            undelivered: [],
          };
        },
      },
    });
    const draftText = await disp.runDraft({
      runId: "r_draft_kb_e2e",
      lane: "draft:oc_fake09",
      system: "起草回复",
      text: "请问排期定在周几？",
      chat: "oc_fake09",
      msgId: "om_fake09",
      versions: { model: "test" },
    });
    assert.equal(draftText, "收到，按排期周五同步。");
    assert.ok(draftSeenTools.includes("kb_search"));
    assert.equal(draftSeenTools.includes("send"), false);
    assert.equal(draftSeenTools.includes("reply"), false);
    assert.match(draftKbOut, /^<kb_context tool="kb_search" scope="work_only"/);
    assert.equal(calls.at(-1)!.req.scope, "work_only");
  } finally {
    setKbNodes(undefined);
    db.close();
  }
});

test("KB tools degrade gracefully when node is offline or returns 503", async () => {
  const { h, db } = await makeFixture();
  try {
    const kbOverview = toolNamed("kb_overview")!;

    // No KB node online
    const noNode: KbNodeTransport = { kbNode: () => undefined, request: async () => ({ status: 200 }) };
    const out1 = await callTool(kbOverview, {}, makeCtx(db, h, "owner@client", "console:main", noNode));
    assert.equal(out1, KB_OFFLINE_MSG);

    // Node drops mid-flight with NodeOffline
    const dropping: KbNodeTransport = {
      kbNode: () => ({ deviceId: "local", kb: SAMPLE_KB_CAP }),
      request: async () => { throw new NodeOffline("节点断开了"); },
    };
    const out2 = await callTool(kbOverview, {}, makeCtx(db, h, "owner@client", "console:main", dropping));
    assert.equal(out2, KB_OFFLINE_MSG);

    // Node answers 503 (no kb.json configured)
    const unconfigured: KbNodeTransport = {
      kbNode: () => ({ deviceId: "local", kb: SAMPLE_KB_CAP }),
      request: async () => ({ status: 503, body: { error: "kb not configured" } }),
    };
    const out3 = await callTool(kbOverview, {}, makeCtx(db, h, "owner@client", "console:main", unconfigured));
    assert.equal(out3, KB_OFFLINE_MSG);
  } finally {
    db.close();
  }
});

test("NodeRegistry persists Hello.kb in nodes.extra_json, prefers local node, and powers /api/v1/memory/kb-status", async () => {
  const { h, db } = await makeFixture();
  try {
    const nodes = new NodeRegistry({ db, hubSha: () => "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", tools: nodeTools });
    const api = createApi({ db, blobs: h.blobs, hubSha: () => "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });

    // Before any node connects
    assert.deepEqual(memoryKbStatus(db), { connected: false, nodeId: null, nodeName: null, kb: null });
    assert.equal(nodes.kbNode(), undefined);

    // Remote node connects with KB ready
    db.run(
      "INSERT INTO devices(id, public_key, name, role, created_at) VALUES (?,?,?,?,?)",
      "dev_remote1", Buffer.alloc(32, 7), "Workstation", "node", 1000,
    );
    const remoteCap: KbCapability = { ...SAMPLE_KB_CAP, artifacts: 250 };
    const r1 = nodes.hello("dev_remote1", makeHello(remoteCap), makeFakePeer());
    assert.equal(r1.status, 200);
    assert.equal(nodes.kbNode()?.deviceId, "dev_remote1");
    assert.deepEqual(memoryKbStatus(db), {
      connected: true,
      nodeId: "dev_remote1",
      nodeName: "Workstation",
      kb: remoteCap,
    });

    // Verify GET /api/v1/memory/kb-status via Api.dispatch
    const apiRes = await api.dispatch(
      { t: "req", id: 1, method: "GET", path: "/api/v1/memory/kb-status" },
      { device_id: "cli", role: "client" },
    );
    assert.equal(apiRes.status, 200);
    assert.deepEqual(apiRes.body, {
      connected: true,
      nodeId: "dev_remote1",
      nodeName: "Workstation",
      kb: remoteCap,
    });

    // Local node connects with KB ready → preferred over remote node
    const localCap: KbCapability = { ...SAMPLE_KB_CAP, artifacts: 500 };
    const r2 = nodes.hello("local", makeHello(localCap), makeFakePeer());
    assert.equal(r2.status, 200);
    assert.equal(nodes.kbNode()?.deviceId, "local");
    assert.equal(memoryKbStatus(db).nodeId, "local");
    assert.equal(memoryKbStatus(db).kb?.artifacts, 500);

    // Local node disconnects → falls back to online remote node
    nodes.gone("local");
    assert.equal(nodes.kbNode()?.deviceId, "dev_remote1");
    assert.equal(memoryKbStatus(db).connected, true);
    assert.equal(memoryKbStatus(db).nodeId, "dev_remote1");

    // Remote node disconnects → connected=false while retaining last-seen metadata
    nodes.gone("dev_remote1");
    assert.equal(nodes.kbNode(), undefined);
    const offlineStatus = memoryKbStatus(db);
    assert.equal(offlineStatus.connected, false);
    assert.ok(offlineStatus.kb !== null);
  } finally {
    db.close();
  }
});

test("memory_search is exposed to main agent and enforces colAccess / visibility boundaries", async () => {
  const { h, db } = await makeFixture();
  try {
    const search = toolNamed("memory_search");
    assert.ok(search, "memory_search must be registered in builtin tools");
    assert.ok(toolsFor("typed").some((t) => t.name === "memory_search"));
    assert.ok(toolsFor("system").some((t) => t.name === "memory_search"));
    assert.ok(toolsFor("others").some((t) => t.name === "memory_search"));

    // Owner in personal lane sees self/ + projects/ + shared/
    const ownerHit = await callTool(search, { query: "alpha_secret_token" }, makeCtx(db, h, "owner@client", "console:main"));
    assert.match(ownerHit, /self\/private-note\.md/);

    // Timer / system run NEVER sees self/ private note, CAN see work projects/
    const sysSecret = await callTool(search, { query: "alpha_secret_token" }, makeCtx(db, h, "job@morning", "console:main"));
    assert.ok(!sysSecret.includes("self/private-note.md"), "system run must not see self/ hits");
    const sysWork = await callTool(search, { query: "alpha_work_token" }, makeCtx(db, h, "job@morning", "console:main"));
    assert.match(sysWork, /projects\/acme-plan\.md/);

    // Others' conversation sees ONLY shared/ (neither self/ nor projects/)
    const otherWork = await callTool(search, { query: "alpha_work_token" }, makeCtx(db, h, "other@feishu:chat", "feishu:chat:oc_9"));
    assert.ok(!otherWork.includes("projects/acme-plan.md"), "others must not see work projects/");
    const otherShared = await callTool(search, { query: "alpha_shared_token" }, makeCtx(db, h, "other@feishu:chat", "feishu:chat:oc_9"));
    assert.match(otherShared, /shared\/faq\.md/);

    // All system-column KB tools serialize cleanly for node MCP tool list
    const exported = nodeTools();
    for (const name of KB_TOOLS) {
      assert.ok(exported.some((t) => t.name === name), `nodeTools should export ${name}`);
    }
  } finally {
    db.close();
  }
});
