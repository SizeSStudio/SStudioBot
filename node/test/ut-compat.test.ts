// Wave 1A-2 dual-compat tests for node/ (UT_* ?? SBOT_* env vars, worktree cleanup, childEnv scrubbing).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { configDir, stateDir } from "../src/config.ts";
import { defaultCwd, sockPath, targetOf } from "../src/main.ts";
import { keyStore } from "../src/keys.ts";
import { removeWorktree } from "../src/git.ts";
import { childEnv } from "../src/sessions.ts";

test("node config/main/keys prefer UT_* and fall back to SBOT_*", () => {
  const dir = mkdtempSync(join(tmpdir(), "ut-node-compat-"));
  assert.equal(configDir({ UT_NODE_CONFIG: join(dir, "ut-cfg"), SBOT_NODE_CONFIG: join(dir, "sbot-cfg") }), resolve(join(dir, "ut-cfg")));
  assert.equal(configDir({ SBOT_NODE_CONFIG: join(dir, "sbot-cfg") }), resolve(join(dir, "sbot-cfg")));
  assert.equal(stateDir({ UT_NODE_STATE: join(dir, "ut-st"), SBOT_NODE_STATE: join(dir, "sbot-st") }), resolve(join(dir, "ut-st")));
  assert.equal(stateDir({ SBOT_NODE_STATE: join(dir, "sbot-st") }), resolve(join(dir, "sbot-st")));

  assert.equal(sockPath({ UT_NODE_SOCK: "/tmp/ut.sock", SBOT_NODE_SOCK: "/tmp/sbot.sock" }), "/tmp/ut.sock");
  assert.equal(sockPath({ SBOT_NODE_SOCK: "/tmp/sbot.sock" }), "/tmp/sbot.sock");
  assert.equal(sockPath({ UT_HOME: dir }), join(resolve(dir), "node", "hub.sock"));
  assert.equal(sockPath({ SBOT_HOME: dir }), join(resolve(dir), "node", "hub.sock"));

  assert.deepEqual(targetOf({ UT_NODE_SOCK: "/tmp/ut.sock" }), { kind: "local", path: "/tmp/ut.sock" });
  assert.deepEqual(targetOf({ UT_HOME: dir }), { kind: "local", path: join(resolve(dir), "node", "hub.sock") });
  assert.equal(defaultCwd({ UT_NODE_CWD: dir, SBOT_NODE_CWD: "/ignored" }), resolve(dir));
  assert.equal(defaultCwd({ SBOT_NODE_CWD: dir }), resolve(dir));

  assert.equal(keyStore(dir, { UT_NODE_KEYSTORE: "file" }).where, join(dir, "device.key"));
  assert.equal(keyStore(dir, { SBOT_NODE_KEYSTORE: "file" }).where, join(dir, "device.key"));
});

test("childEnv scrubs both UT_* and SBOT_* variables", () => {
  const clean = childEnv({ PATH: "/usr/bin", UT_HOME: "/x", UT_NODE_MCP_KEY: "k", SBOT_HOME: "/y", NORMAL_VAR: "ok" });
  assert.equal(clean.UT_HOME, undefined);
  assert.equal(clean.UT_NODE_MCP_KEY, undefined);
  assert.equal(clean.SBOT_HOME, undefined);
  assert.equal(clean.NORMAL_VAR, "ok");
});

test("removeWorktree recognizes both .ut-wt/<task> and .sbot-wt/<task>", async () => {
  const base = mkdtempSync(join(tmpdir(), "ut-wt-compat-"));
  assert.deepEqual(await removeWorktree(join(base, ".ut-wt", "t123")), { removed: true });
  assert.deepEqual(await removeWorktree(join(base, ".sbot-wt", "t123")), { removed: true });
  const bad = await removeWorktree(join(base, "other", "t123"));
  assert.equal(bad.removed, false);
});
