// Wave 6 · Track 1 tests:
//   1. Observer unblocked without admin_chat (still refreshes chats, never silently sets reviewed: true)
//   2. confirmGroupsReview() & POST /api/v1/connectors/feishu/groups/review route + status.groups
//   3. events_query tool (returns fyi/seen & unattached events + sources/observer status; enforces §读5.1 & blocks others)
//   4. liveSourcesSection() / systemPrompt() live inventory + ut-kb status (absent in others)
//   5. morningText() 24h fyi external sources + ut-kb guidance
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ambientHome } from "./helpers.ts";
import { confirmGroupsReview, groupsReviewSummary, Observer } from "../src/channels/feishu/observer.ts";
import type { FeishuChannel } from "../src/channels/feishu/plugin.ts";
import { createApi } from "../src/api/index.ts";
import { registerLedgerTools } from "../src/ledgers/tools.ts";
import { morningText } from "../src/ledgers/morning.ts";
import { liveSourcesSection, systemPrompt } from "../src/runner/prompt.ts";
import { callTool, toolNamed, toolsFor, type ToolCtx } from "../src/tools/registry.ts";

function fakeLarkWithChats(chats: Array<{ chat_id: string; name: string; external?: boolean; muted?: boolean }>) {
  return async (args: string[]) => {
    if (args[0] === "auth" && args[1] === "status") {
      return JSON.stringify({ identities: { user: { status: "ready", openId: "ou_fake001" } } });
    }
    if (args[0] === "im" && args[1] === "+chat-list") {
      const excludeMuted = args.includes("--exclude-muted");
      const filtered = excludeMuted ? chats.filter((c) => !c.muted) : chats;
      return JSON.stringify({ data: { chats: filtered } });
    }
    if (args[0] === "im" && args[1] === "+messages-search") {
      return JSON.stringify({ data: { messages: [] } });
    }
    return JSON.stringify({});
  };
}

describe("Wave 6 · Track 1 (Feishu observer unblock, events_query, live prompt, morning ut-kb)", () => {
  it("Observer refreshes chats without admin_chat while keeping reviewed: false, then confirmGroupsReview enables polling", async () => {
    const { h, db } = await ambientHome("w6-observer", {
      "channels.yaml": "feishu:\n  mode: shadow\n",
      "groups.yaml": "reviewed: false\ndefault: always\n",
    });

    const chats = [
      { chat_id: "oc_proj1", name: "产品研发群" },
      { chat_id: "oc_ext1", name: "客户合作群", external: true },
      { chat_id: "oc_hr1", name: "HR 内部沟通" },
      { chat_id: "oc_muted1", name: "全员公告", muted: true },
    ];
    let cardsSent = 0;
    const fakePlugin = {
      sendCardTo: async () => { cardsSent++; return "om_card_1"; },
    } as unknown as FeishuChannel;

    const obs = new Observer({ lark: fakeLarkWithChats(chats), plugin: fakePlugin });
    await obs.tick();

    // Must have populated chats table even with no admin_chat, and must NOT silently enable reviewed: true
    assert.equal(cardsSent, 0);
    const before = groupsReviewSummary(db);
    assert.deepEqual(before, {
      reviewed: false,
      default_act: "always",
      total: 4,
      always: 1,
      digest: 2,
      disabled: 1,
    });
    assert.equal(db.kvGet("observer.cursor"), undefined, "must not poll before explicit review");

    // Explicit confirmation writes groups.yaml, sets observer.cursor, and preserves summary
    const after = await confirmGroupsReview(db, "when_mentioned", "device:d1");
    assert.equal(after.reviewed, true);
    assert.equal(after.default_act, "when_mentioned");
    assert.equal(after.total, 4);
    assert.equal(after.disabled, 1);
    assert.equal(after.digest, 2);
    assert.ok(Number(db.kvGet("observer.cursor")) > 0, "observer.cursor initialized to now");
    const yamlText = readFileSync(join(h.config, "groups.yaml"), "utf8");
    assert.match(yamlText, /reviewed:\s*true/);
    assert.match(yamlText, /default:\s*when_mentioned/);
  });

  it("POST /api/v1/connectors/feishu/groups/review route confirms review and GET status returns groups summary", async () => {
    const { h, db } = await ambientHome("w6-review-route", {
      "channels.yaml": "feishu:\n  mode: shadow\n",
      "groups.yaml": "reviewed: false\ndefault: always\n",
    });
    db.run(
      "INSERT INTO chats(chat_id, name, external, muted, chat_mode, seen_at) VALUES (?,?,?,?,?,?)",
      "oc_team1", "架构组", 0, 0, "group", Date.now(),
    );
    const api = createApi({
      db,
      blobs: h.blobs,
      hubSha: () => "testsha",
      itself: {
        status: { runSource: () => false, runJob: () => false },
        writes: { agentHome: h.agentHome, secretsFile: h.secrets, keysDir: h.keys },
      },
    });
    const caller = { device_id: "d1", role: "client" as const };

    const st0 = await api.dispatch({ t: "req", id: 1, method: "GET", path: "/api/v1/connectors/feishu/status" }, caller);
    assert.equal(st0.status, 200);
    const body0 = st0.body as { groups?: { reviewed: boolean; total: number; always: number } };
    assert.equal(body0.groups?.reviewed, false);
    assert.equal(body0.groups?.total, 1);
    assert.equal(body0.groups?.always, 1);

    const rev = await api.dispatch({
      t: "req", id: 2, method: "POST", path: "/api/v1/connectors/feishu/groups/review",
      client_op_id: "op-review-1",
      body: { default: "always" },
    }, caller);
    assert.equal(rev.status, 200);
    const revBody = rev.body as { ok: boolean; groups: { reviewed: boolean; default_act: string; total: number } };
    assert.equal(revBody.ok, true);
    assert.equal(revBody.groups.reviewed, true);
    assert.equal(revBody.groups.default_act, "always");
    assert.equal(revBody.groups.total, 1);
  });

  it("events_query returns fyi/seen unattached email & SDLC events + sources status, blocks others, and isolates system to work domain", async () => {
    const { h, db } = await ambientHome("w6-events-query", {
      "sources.yaml": [
        "sources:",
        "  - id: lark-email",
        "    kind: feishu-mail",
        "    every: 10m",
        "    enabled: true",
        "  - id: sdlc",
        "    kind: fetch",
        "    url: https://example.invalid/sdlc",
        "    every: 30m",
        "    enabled: true",
        "",
      ].join("\n"),
      "groups.yaml": "reviewed: false\ndefault: always\n",
    });
    registerLedgerTools();
    const now = Date.now();
    db.kvSet("source.lark-email.last", JSON.stringify({ at: now - 60_000, ok: true, n: 3 }));
    db.run(
      `INSERT INTO events(ts, source, ref, place, actor, kind, level, summary, domain, matter_id, topic, state, created_at)
       VALUES (?, 'lark-email', 'mail:1', '飞书邮箱', 'Alice', 'info', 'fyi', '周报同步：Q2 架构评审纪要', 'work', NULL, 'Q2架构', 'seen', ?)`,
      now - 3600_000, now,
    );
    db.run(
      `INSERT INTO events(ts, source, ref, place, actor, kind, level, summary, domain, matter_id, topic, state, created_at)
       VALUES (?, 'lark-email', 'mail:2', '飞书邮箱', '体检中心', 'info', 'fyi', '个人体检报告已出', 'personal', NULL, '健康', 'seen', ?)`,
      now - 1800_000, now,
    );

    // 1. Disallowed in others column
    const evTool = toolNamed("events_query")!;
    assert.ok(evTool);
    assert.equal(toolsFor("others").some((t) => t.name === "events_query"), false);
    const othersCtx: ToolCtx = {
      db, h, run_id: "r_oth", lane: "feishu:group:g1", src: "group:g1", col: "others",
      turn: { channel: "feishu", surface: "feishu:group", lane: "feishu:group:g1" }, replies: 0,
    };
    const refused = await callTool(evTool, {}, othersCtx);
    assert.match(refused, /error:/);

    // 2. Owner typed in console:main sees both work and personal fyi/seen events + sources status
    const ownerCtx: ToolCtx = {
      db, h, run_id: "r_own", lane: "console:main", src: "owner@client", col: "typed",
      turn: { channel: "client", surface: "client", lane: "console:main" }, replies: 0,
    };
    const ownOut = await callTool(evTool, { days: 7 }, ownerCtx);
    assert.match(ownOut, /Q2 架构评审纪要/);
    assert.match(ownOut, /个人体检报告已出/);
    assert.match(ownOut, /lark-email/);
    assert.match(ownOut, /飞书群观察：待用户确认开启/);

    // 3. System run only sees domain='work' (§读5.1)
    const sysCtx: ToolCtx = {
      db, h, run_id: "r_sys", lane: "console:main", src: "job@morning", col: "system",
      turn: { channel: "client", surface: "console:chat", lane: "console:main" }, replies: 0,
    };
    const sysOut = await callTool(evTool, { days: 7 }, sysCtx);
    assert.match(sysOut, /Q2 架构评审纪要/);
    assert.ok(!sysOut.includes("个人体检报告已出"), "system run must never expose personal domain events");
  });

  it("liveSourcesSection & systemPrompt inject sources, Feishu observer, and ut-kb status (absent in others)", async () => {
    const { db } = await ambientHome("w6-prompt", {
      "sources.yaml": "sources:\n  - id: lark-email\n    kind: feishu-mail\n    every: 10m\n    enabled: true\n",
      "groups.yaml": "reviewed: true\ndefault: always\n",
    });
    const now = Date.now();
    db.kvSet("source.lark-email.last", JSON.stringify({ at: now, ok: true, n: 5 }));
    db.run(
      `INSERT INTO events(ts, source, ref, place, kind, level, summary, domain, state, created_at)
       VALUES (?, 'lark-email', 'm:1', '飞书邮箱', 'info', 'fyi', '测试邮件', 'work', 'seen', ?)`,
      now - 1000, now,
    );
    db.run(
      `INSERT INTO nodes(device_id, status, status_at, extra_json) VALUES ('local', 'online', ?, ?)`,
      now, JSON.stringify({ kb: { ready: true, version: "1.0", artifacts: 42, entities: 12, claims: 19, lastIngestAt: new Date(now).toISOString(), tools: ["kb_overview", "kb_recent", "kb_search"] } }),
    );

    // Absent in others
    assert.equal(liveSourcesSection(db, "others", "feishu:group:g1"), undefined);

    // Present in typed & system with real counts and ut-kb online state
    const sec = liveSourcesSection(db, "typed", "console:main")!;
    assert.match(sec, /# 当前已接通的来源与知识库/);
    assert.match(sec, /lark-email（正常，最近 5 条）/);
    assert.match(sec, /近 7 天已入库抓取事件 1 条/);
    assert.match(sec, /飞书群观察：监听中/);
    assert.match(sec, /ut-kb 联邦知识库：在线（本机节点，42 原件 \/ 12 实体 \/ 19 主张）/);
    assert.match(sec, /先调用 events_query/);

    const fullPrompt = systemPrompt({
      files: [],
      turn: { channel: "client", surface: "client", lane: "console:main" },
      src: "owner@client",
      col: "typed",
      lane: "console:main",
      sources: sec,
    });
    assert.ok(fullPrompt.includes("# 当前已接通的来源与知识库"));
  });

  it("morningText includes 24h fyi external sources and ut-kb check guidance", async () => {
    const { db } = await ambientHome("w6-morning");
    const now = Date.now();
    db.run(
      `INSERT INTO events(ts, source, ref, place, actor, kind, level, summary, domain, matter_id, topic, state, created_at)
       VALUES (?, 'lark-email', 'm:daily', '飞书邮箱', '运营组', 'info', 'fyi', '每日运营日报：昨日转化 +8%', 'work', NULL, '日报', 'seen', ?)`,
      now - 2 * 3600_000, now,
    );
    db.run(
      `INSERT INTO nodes(device_id, status, status_at, extra_json) VALUES ('local', 'online', ?, ?)`,
      now, JSON.stringify({ kb: { ready: true, version: "1.0", artifacts: 10, entities: 3, claims: 5, lastIngestAt: new Date(now).toISOString(), tools: ["kb_overview", "kb_recent", "kb_timeline"] } }),
    );

    const text = morningText(now);
    assert.match(text, /过去 24 小时其他信息源抓取/);
    assert.match(text, /每日运营日报：昨日转化 \+8%/);
    assert.match(text, /kb_recent\(days=2\)/);
    assert.match(text, /kb_timeline\(limit=10\)/);
  });
});
