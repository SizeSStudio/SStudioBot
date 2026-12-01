// Wave 1A-2 dual-compat tests: UT_* / SBOT_* env vars, ut.db/sbot.db, proxy aliases, guard, backup, node-link, sources, lens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import { home, larkCliEnv, larkHomeEnv, nodeGroupEnv, portEnv, tzOf, type Home } from "../src/home.ts";
import { commandGuard } from "../src/tools/guard.ts";
import { issueToken, proxyPort, startProxy } from "../src/proxy.ts";
import { BACKUP_RE, openBackup, prune, restore, runBackup } from "../src/backup.ts";
import { nodeSocketPath } from "../src/node-link.ts";
import { pluginsDir } from "../src/sources/command.ts";
import { pluginDir } from "../src/lens/chart.ts";
import { openDb } from "../src/db/db.ts";
import { ensureRepo } from "../src/memory/repo.ts";
import { tempHome } from "./helpers.ts";
import { w1dHome } from "./w1d-helpers.ts";
import { fakeLlm, fakeModelsYaml } from "./fake-llm.ts";

test("home() and env helpers prefer UT_* and fall back to SBOT_*; db defaults to ut.db and falls back to existing sbot.db", () => {
  const dir = mkdtempSync(join(tmpdir(), "ut-compat-home-"));
  // Fresh home defaults to db/ut.db
  const hFresh = home(undefined, { UT_HOME: dir, SBOT_HOME: "/ignored", UT_SECRETS: join(dir, "new.env"), SBOT_SECRETS: join(dir, "old.env") });
  assert.equal(hFresh.root, dir);
  assert.equal(hFresh.db, join(dir, "db", "ut.db"));
  assert.equal(hFresh.secrets, join(dir, "new.env"));

  // Existing legacy db/sbot.db is preserved automatically until migrated
  mkdirSync(join(dir, "db"), { recursive: true });
  writeFileSync(join(dir, "db", "sbot.db"), "");
  const hLegacy = home(undefined, { SBOT_HOME: dir, SBOT_SECRETS: join(dir, "old.env") });
  assert.equal(hLegacy.root, dir);
  assert.equal(hLegacy.db, join(dir, "db", "sbot.db"));
  assert.equal(hLegacy.secrets, join(dir, "old.env"));

  // When ut.db exists alongside sbot.db, ut.db takes precedence
  writeFileSync(join(dir, "db", "ut.db"), "");
  assert.equal(home(dir).db, join(dir, "db", "ut.db"));

  assert.equal(tzOf({ UT_TZ: "UTC", SBOT_TZ: "Asia/Tokyo" }), "UTC");
  assert.equal(tzOf({ SBOT_TZ: "Asia/Tokyo" }), "Asia/Tokyo");
  assert.equal(larkCliEnv({ UT_LARK_CLI: "/opt/ut/bin/lark-cli", SBOT_LARK_CLI: "/opt/sbot/bin/lark-cli" }), "/opt/ut/bin/lark-cli");
  assert.equal(larkCliEnv({ SBOT_LARK_CLI: "/opt/sbot/bin/lark-cli" }), "/opt/sbot/bin/lark-cli");
  assert.equal(larkHomeEnv({ UT_LARK_HOME: "/a", SBOT_LARK_HOME: "/b" }), "/a");
  assert.equal(larkHomeEnv({ SBOT_LARK_HOME: "/b" }), "/b");
  assert.equal(portEnv({ UT_PORT: "7899", SBOT_PORT: "7811" }), "7899");
  assert.equal(portEnv({ SBOT_PORT: "7811" }), "7811");
  assert.equal(nodeGroupEnv({ UT_NODE_GROUP: "ut-h", SBOT_NODE_GROUP: "sbot-h" }), "ut-h");
  assert.equal(nodeGroupEnv({ SBOT_NODE_GROUP: "sbot-h" }), "sbot-h");
  assert.equal(nodeSocketPath("/tmp/n", { UT_NODE_SOCK: "/tmp/ut.sock", SBOT_NODE_SOCK: "/tmp/sbot.sock" }), "/tmp/ut.sock");
  assert.equal(nodeSocketPath("/tmp/n", { SBOT_NODE_SOCK: "/tmp/sbot.sock" }), "/tmp/sbot.sock");
  assert.equal(pluginsDir({ UT_PLUGINS: "/opt/ut/plugins", SBOT_PLUGINS: "/opt/sbot/plugins" }), "/opt/ut/plugins");
  assert.equal(pluginsDir({ SBOT_PLUGINS: "/opt/sbot/plugins" }), "/opt/sbot/plugins");
  assert.equal(pluginDir({ UT_LENS_PLUGIN: "/opt/ut/plugins/ut-lens", SBOT_LENS_PLUGIN: "/opt/sbot/plugins/sbot-lens" }), "/opt/ut/plugins/ut-lens");
  assert.equal(pluginDir({ SBOT_LENS_PLUGIN: "/opt/sbot/plugins/sbot-lens" }), "/opt/sbot/plugins/sbot-lens");
  assert.equal(proxyPort({ UT_PORT: "7901", SBOT_PORT: "7811" }), 7901);
  assert.equal(proxyPort({ SBOT_PROXY_PORT: "7902", SBOT_PORT: "7811" }), 7902);
});

test("commandGuard blocks both UT_* and SBOT_* paths and variables", () => {
  const env = { sbotHome: "/home/fake/ut" };
  for (const c of [
    "cat $UT_HOME/db/ut.db",
    "cat $SBOT_HOME/db/sbot.db",
    "echo ${UT_SECRETS}",
    "echo $SBOT_SECRETS",
    "ls /run/ut",
    "ls /run/sbot",
    "cat /srv/data/ut-hub/secrets.env",
    "ls /srv/data/sbot-hub/keys",
  ]) {
    assert.ok(commandGuard(c, env), `expected blocked: ${c}`);
  }
  assert.equal(commandGuard("git status", env), undefined);
});

test("proxy accepts both ut-<tier> and sbot-<tier> model aliases", async () => {
  const llm = await fakeLlm();
  const h = await w1dHome("ut-proxy", { models: fakeModelsYaml(llm.port) });
  const db = openDb(h.db);
  db.run(
    "INSERT INTO runs(id, lane, session_key, role, tier, status, device_id, started) VALUES ('r_ut', 'client:main', 'client:main', 'main', 'chat', 'running', NULL, ?)",
    Date.now(),
  );
  const tok = issueToken(db, { run_id: "r_ut", tier: "chat", requester: "main" });
  const srv = await startProxy(db, h.blobs, 0);
  const pPort = (srv.address() as { port: number }).port;

  try {
    const ask = (model: string) =>
      fetch(`http://127.0.0.1:${pPort}/llm/v1/messages`, {
        method: "POST",
        headers: { "x-api-key": tok, "content-type": "application/json", "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 32, stream: true, messages: [{ role: "user", content: "hi" }] }),
      });
    const r1 = await ask("ut-chat"); assert.equal(r1.status, 200); await r1.text();
    const r2 = await ask("sbot-chat"); assert.equal(r2.status, 200); await r2.text();
    const r3 = await ask("ut-light"); assert.equal(r3.status, 200); await r3.text();
    const r4 = await ask("ut-expert"); assert.equal(r4.status, 403); await r4.text();
    assert.deepEqual(llm.seen.map((x) => x.body.model), ["claude-fake-chat", "claude-fake-chat", "claude-fake-light"]);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
    srv.closeAllConnections();
    await llm.close();
    db.close();
  }
});

test("backup accepts both ut- and sbot- archives and ut.db / sbot.db snapshots", async () => {
  assert.ok(BACKUP_RE.test("ut-2026-12-01.tar.age"));
  assert.ok(BACKUP_RE.test("sbot-2026-12-01.tar.age"));

  const h = tempHome("ut-bk");
  const utHome: Home = { ...h, db: join(h.root, "db", "ut.db") };
  const db = openDb(utHome.db);
  db.kvSet("k", "ut-marker");
  await ensureRepo(utHome.config);
  await ensureRepo(utHome.agentHome);
  const identity = await generateX25519Identity();
  const recipient = await identityToRecipient(identity);
  const idFile = join(utHome.root, "..", "ut-bk-id.txt");
  writeFileSync(idFile, `${identity}\n`);

  const r = await runBackup(db, utHome, { recipient, to_nodes: [] }, Date.UTC(2026, 11, 1, 12));
  db.close();
  assert.ok(r.file);
  const opened = await openBackup(r.file!, [identity]);
  assert.ok(opened.entries.has("ut.db"));

  // Restore ut.db backup into a legacy sbot.db target home cleanly
  const target = tempHome("ut-bk-restore");
  const res = await restore(r.file!, idFile, target, { force: true });
  assert.equal(res.day, "2026-12-01");
  const db2 = openDb(target.db);
  assert.equal(db2.kvGet("k"), "ut-marker");
  db2.close();

  // Prune handles mixed ut- and sbot- archive filenames
  mkdirSync(target.staging, { recursive: true });
  for (let i = 0; i < 20; i++) {
    const d = new Date(Date.UTC(2026, 10, 28) - i * 86_400_000).toISOString().slice(0, 10);
    const prefix = i % 2 === 0 ? "ut" : "sbot";
    writeFileSync(join(target.staging, `${prefix}-${d}.tar.age`), "x");
  }
  const gone = prune(target.staging);
  assert.ok(gone.length > 0);
  assert.ok(!existsSync(join(target.staging, gone[0]!)));
});
