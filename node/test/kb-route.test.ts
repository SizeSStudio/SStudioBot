// End-to-end tests for /node/v1/kb/query and Hello.kb on sbot-node (100% synthetic/fictional data).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KbCapability, KbQueryRes } from "../../protocol/node/kb.ts";
import { openKb } from "../../kb/src/index.ts";
import { cjkTokenize } from "../../kb/src/tokenize.ts";
import { FakeHub, until } from "./fakes/fake-hub.ts";
import { runNode, type Stop } from "../src/main.ts";

process.env.SBOT_LOG = "off";
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

function createSyntheticKb(root: string): string {
  const cfgPath = join(root, "kb.json");
  const dbPath = join(root, "kb.sqlite");
  const cfg = {
    dbPath,
    snapshotHtmlPath: join(root, "snapshot.html"),
    mcpLogPath: join(root, "mcp.jsonl"),
    wikiViewDir: join(root, "wiki-view"),
    sessionLookbackDays: 7,
    maxFileBytes: 1_000_000,
    excludePatterns: [],
    repoRoots: [],
    wikiMounts: [],
    agentLogSources: [],
    watchDirs: [],
  };
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

  const opened = openKb(cfgPath);
  try {
    const db = opened.db;
    const now = Date.now();
    db.prepare(
      "INSERT INTO entities(id, kind, domain, name, summary, aliases_json, meta_json, source, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
    ).run("ent:nimbus", "project", "work:acme", "Project Nimbus", "Fictional relay & queue project", JSON.stringify(["Nimbus", "Acme"]), "{}", "seed", new Date(now).toISOString());

    const addDoc = (id: string, kind: string, domain: string, entityId: string | null, title: string, body: string, sensitivity: string) => {
      db.prepare(
        `INSERT INTO artifacts(id, kind, category, domain, entity_id, mount_id, uri, title, summary, mtime, bytes, parsed_chars, headings_json, parse_status, parse_note, content_sha256, duplicate_of, last_seen_run, sensitivity)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(id, kind, "repo_doc", domain, entityId, "test", `/tmp/fictional/${id}`, title, body.slice(0, 80), now, body.length, body.length, JSON.stringify([title]), "ok", "", "", null, "run_test", sensitivity);
      const r = db.prepare(
        "INSERT INTO chunks(artifact_id, domain, entity_id, ord, heading, raw_text, est_tokens) VALUES(?,?,?,?,?,?,?)",
      ).run(id, domain, entityId, 0, title, body, 40);
      db.prepare("INSERT INTO chunks_fts(rowid, heading_tok, body_tok) VALUES(?,?,?)").run(
        r.lastInsertRowid,
        cjkTokenize(title),
        cjkTokenize(body),
      );
    };

    addDoc("art:work:nimbus", "markdown", "work:acme", "ent:nimbus", "Nimbus Relay Architecture", "Noise NK handshake and queue design for Project Nimbus", "public_work");
    addDoc("art:priv:journal", "markdown", "study:personal", null, "Personal Reflection Diary", "private_journal_token_777 quiet personal reflection", "private_self");
    addDoc("art:online:feishu:dm:oc_demo", "feishu_dm", "work:acme", "ent:nimbus", "私聊 · 测试同事", "private_dm_secret_token_999 私人安排与敏感细节", "private_self");
    db.prepare("INSERT OR REPLACE INTO meta(key, val) VALUES('last_ingest_at', ?)").run(new Date(now).toISOString());
  } finally {
    opened.close();
  }
  return cfgPath;
}

async function bootNode(kbConfigPath: string) {
  const root = mkdtempSync(join(tmpdir(), "sbn-kb-"));
  mkdirSync(join(root, "conf"), { recursive: true });
  mkdirSync(join(root, "state"), { recursive: true });
  const hub = new FakeHub();
  const sock = join(root, "hub.sock");
  await hub.listen(sock);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SBOT_NODE_STATE: join(root, "state"),
    SBOT_NODE_CONFIG: join(root, "conf"),
    SBOT_LOG: "off",
    SBOT_NODE_CWD: root,
    UNTREAD_KB_CONFIG: kbConfigPath,
    UT_KB_WATCH: "0",
  };
  const stop: Stop = { now: false };
  const done = runNode({ target: { kind: "local", path: sock }, stop, agents: [], env });
  await until(() => hub.hellos.length > 0, 10_000, "node hello");
  let closed = false;
  const end = async () => {
    if (closed) return;
    closed = true;
    stop.now = true;
    await hub.close();
    await done;
  };
  cleanups.push(end);
  return { root, hub, end };
}

test("POST /node/v1/kb/query: Hello.kb advertised, valid queries work, work_only blocks private_self & feishu_dm even if args.scope tries to widen, unknown tool returns 400", async () => {
  const kbRoot = mkdtempSync(join(tmpdir(), "sbn-kb-data-"));
  const cfgPath = createSyntheticKb(kbRoot);
  const s = await bootNode(cfgPath);

  const hello0 = s.hub.hellos[0];
  assert.ok(hello0);
  const helloKb = KbCapability.parse(hello0.kb);
  assert.equal(helloKb.ready, true);
  assert.equal(helloKb.artifacts, 3);
  assert.equal(helloKb.entities, 1);
  assert.ok(helloKb.tools.includes("kb_search"));

  // Valid work_only query hits public_work doc
  const rWork = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_search",
    args: { query: "Nimbus Relay" },
    scope: "work_only",
    client: "untread-hub",
  });
  assert.equal(rWork.status, 200);
  const workBody = KbQueryRes.parse(rWork.body);
  assert.equal(workBody.ok, true);
  assert.equal(workBody.scope, "work_only");
  assert.ok(workBody.hitCount >= 1);
  assert.match(workBody.text, /Nimbus Relay Architecture/);

  // work_only MUST block feishu_dm even when args.scope attempts to widen to "owner"
  const rDmBlocked = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_search",
    args: { query: "private_dm_secret_token_999", scope: "owner" },
    scope: "work_only",
  });
  assert.equal(rDmBlocked.status, 200);
  const dmBlocked = KbQueryRes.parse(rDmBlocked.body);
  assert.equal(dmBlocked.scope, "work_only");
  assert.equal(dmBlocked.hitCount, 0);
  assert.doesNotMatch(dmBlocked.text, /private_dm_secret_token_999/);

  // work_only MUST block study:personal private_self doc
  const rPrivBlocked = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_search",
    args: { query: "private_journal_token_777" },
    scope: "work_only",
  });
  assert.equal(rPrivBlocked.status, 200);
  assert.equal(KbQueryRes.parse(rPrivBlocked.body).hitCount, 0);

  // Same DM query under owner scope succeeds (proving data exists and work_only enforced privacy)
  const rDmOwner = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_search",
    args: { query: "private_dm_secret_token_999" },
    scope: "owner",
  });
  assert.equal(rDmOwner.status, 200);
  const dmOwner = KbQueryRes.parse(rDmOwner.body);
  assert.equal(dmOwner.scope, "owner");
  assert.ok(dmOwner.hitCount >= 1);

  // Reject unknown tool and invalid scope with 400
  const rBadTool = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_delete",
    args: {},
    scope: "owner",
  });
  assert.equal(rBadTool.status, 400);

  const rBadScope = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_overview",
    args: {},
    scope: "root",
  });
  assert.equal(rBadScope.status, 400);

  await s.end();
});

test("POST /node/v1/kb/query: unconfigured node omits Hello.kb, returns 503 on valid query, and still returns 400 on unknown tool", async () => {
  const s = await bootNode("");
  const hello0 = s.hub.hellos[0];
  assert.ok(hello0);
  assert.equal(hello0.kb, undefined);

  const r503 = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_overview",
    args: {},
    scope: "work_only",
  });
  assert.equal(r503.status, 503);

  const r400 = await s.hub.request("POST", "/node/v1/kb/query", {
    tool: "kb_drop_all",
    args: {},
    scope: "work_only",
  });
  assert.equal(r400.status, 400);

  await s.end();
});

test("KB config discovery prioritizes $UT_HOME/kb.json -> ~/.config/ut/kb.json -> $SBOT_HOME/kb.json -> ~/.config/sbot/kb.json", async () => {
  const { resolveKbConfigPath } = await import("../../kb/src/config.ts");
  const { resolveNodeKbConfig } = await import("../src/kb.ts");
  const base = mkdtempSync(join(tmpdir(), "kb-brand-paths-"));
  const utHome = join(base, "ut-home");
  const sbotHome = join(base, "sbot-home");
  const fakeHome = join(base, "home");
  const utCfg = join(fakeHome, ".config", "ut");
  const sbotCfg = join(fakeHome, ".config", "sbot");
  for (const d of [utHome, sbotHome, utCfg, sbotCfg]) mkdirSync(d, { recursive: true });
  writeFileSync(join(sbotCfg, "kb.json"), "{}");
  assert.equal(resolveKbConfigPath(undefined, { HOME: fakeHome }), join(sbotCfg, "kb.json"));
  assert.equal(resolveNodeKbConfig(undefined, { HOME: fakeHome }), join(sbotCfg, "kb.json"));

  writeFileSync(join(sbotHome, "kb.json"), "{}");
  assert.equal(resolveKbConfigPath(undefined, { HOME: fakeHome, SBOT_HOME: sbotHome }), join(sbotHome, "kb.json"));
  assert.equal(resolveNodeKbConfig(undefined, { HOME: fakeHome, SBOT_HOME: sbotHome }), join(sbotHome, "kb.json"));

  writeFileSync(join(utCfg, "kb.json"), "{}");
  assert.equal(resolveKbConfigPath(undefined, { HOME: fakeHome, SBOT_HOME: sbotHome }), join(utCfg, "kb.json"));
  assert.equal(resolveNodeKbConfig(undefined, { HOME: fakeHome, SBOT_HOME: sbotHome }), join(utCfg, "kb.json"));

  writeFileSync(join(utHome, "kb.json"), "{}");
  assert.equal(resolveKbConfigPath(undefined, { HOME: fakeHome, UT_HOME: utHome, SBOT_HOME: sbotHome }), join(utHome, "kb.json"));
  assert.equal(resolveNodeKbConfig(undefined, { HOME: fakeHome, UT_HOME: utHome, SBOT_HOME: sbotHome }), join(utHome, "kb.json"));
});
