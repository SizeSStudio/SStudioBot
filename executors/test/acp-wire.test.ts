import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import {
  AcpRpcClient,
  buildAgyChildEnv,
  isOwnAcpToolTitle,
  readAcpJsonl,
  RESERVED_MCP_SERVERS,
} from "../acp-wire.ts";

class FakeProc extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
}

function collectJsonLines(stream: PassThrough): any[] {
  const out: any[] = [];
  readAcpJsonl(stream, (m) => out.push(m));
  return out;
}

test("readAcpJsonl handles chunked frames, ignores noise/malformed lines, and preserves U+2028/U+2029 inside JSON", () => {
  const stream = new PassThrough();
  const got: any[] = [];
  const stop = readAcpJsonl(stream, (m) => got.push(m));

  stream.write("debug log line\n");
  stream.write("{broken json\n");
  // Split one JSON line across chunks and include raw U+2028 / U+2029 inside a string value
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { text: "a\u2028b\u2029c" } });
  const mid = Math.floor(payload.length / 2);
  stream.write(payload.slice(0, mid));
  stream.write(payload.slice(mid) + "\n");
  stream.write('{"jsonrpc":"2.0","method":"ping"}\n');

  assert.equal(got.length, 2);
  assert.equal(got[0].id, 1);
  assert.equal(got[0].result.text, "a\u2028b\u2029c");
  assert.equal(got[1].method, "ping");

  stop();
  stream.write('{"jsonrpc":"2.0","method":"after_stop"}\n');
  assert.equal(got.length, 2);
});

test("AcpRpcClient handles call/response, error metadata, notify, inbound requests, timeout, and exit rejection", async () => {
  const proc = new FakeProc();
  const sent = collectJsonLines(proc.stdin);
  const notes: Array<{ method: string; params: any }> = [];
  let closedCount = 0;

  const client = new AcpRpcClient(proc, {
    label: "mock-acp",
    stderrTail: () => "last stderr line",
    onNotify: (method, params) => notes.push({ method, params }),
    onRequest: async (method, params) => {
      if (method === "session/request_permission") return { outcome: { outcome: "selected", optionId: `ok:${params.id}` } };
      throw Object.assign(new Error(`unsupported ${method}`), { code: -32601 });
    },
    onClose: () => { closedCount++; },
  });

  // 1) Successful RPC call
  const p1 = client.call("initialize", { protocolVersion: 1 }, 2000);
  assert.equal(client.pendingCount, 1);
  assert.equal(sent[0].jsonrpc, "2.0");
  assert.equal(sent[0].method, "initialize");
  proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: sent[0].id, result: { ok: true } }) + "\n");
  assert.deepEqual(await p1, { ok: true });
  assert.equal(client.pendingCount, 0);

  // 2) JSON-RPC error preserves code & data
  const pErr = client.call("session/prompt", { text: "hi" }, 2000);
  proc.stdout.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: sent[1].id,
      error: { code: -32001, message: "rate limit", data: { errorKind: "rate_limit" } },
    }) + "\n",
  );
  await assert.rejects(pErr, (e: any) => {
    assert.equal(e.message, "rate limit");
    assert.equal(e.code, -32001);
    assert.deepEqual(e.data, { errorKind: "rate_limit" });
    return true;
  });

  // 3) Outbound notify + inbound notify
  client.notify("session/cancel", { sessionId: "s1" });
  assert.equal(sent[2].method, "session/cancel");
  assert.equal("id" in sent[2], false);
  proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { step: 1 } }) + "\n");
  assert.deepEqual(notes, [{ method: "session/update", params: { step: 1 } }]);

  // 4) Inbound request: handled + unsupported error reply
  proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 90, method: "session/request_permission", params: { id: "tc1" } }) + "\n");
  proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 91, method: "unknown/op", params: {} }) + "\n");
  await new Promise((r) => setTimeout(r, 15));
  const r90 = sent.find((m) => m.id === 90);
  const r91 = sent.find((m) => m.id === 91);
  assert.deepEqual(r90?.result, { outcome: { outcome: "selected", optionId: "ok:tc1" } });
  assert.equal(r91?.error?.code, -32601);

  // 5) Request timeout cleans pending map
  await assert.rejects(() => client.call("slow/op", {}, 25), /mock-acp slow\/op timed out after 25ms/);
  assert.equal(client.pendingCount, 0);

  // 6) Process exit rejects all pending requests & triggers onClose once
  const pA = client.call("in-flight-a", {}, 5000);
  const pB = client.call("in-flight-b", {}, 5000);
  assert.equal(client.pendingCount, 2);
  proc.emit("exit", 1, null);
  await assert.rejects(pA, /mock-acp exited \(1\) last stderr line/);
  await assert.rejects(pB, /mock-acp exited \(1\) last stderr line/);
  assert.equal(client.pendingCount, 0);
  assert.equal(client.closed, true);
  assert.equal(closedCount, 1);

  // Calling close() again is idempotent; new calls reject immediately
  client.close("again");
  assert.equal(closedCount, 1);
  await assert.rejects(() => client.call("after-close", {}), /mock-acp exited/);
});

test("isOwnAcpToolTitle preserves #145 prefix/meta security guard across all 6 reserved names", () => {
  assert.deepEqual(
    [...RESERVED_MCP_SERVERS].sort(),
    ["sbot", "sbot-kb", "untread", "untread-kb", "ut", "ut-kb"],
  );
  const ownTools = new Set(["send", "ask", "kb_search", "submit_reading"]);

  // External prefixes MUST NEVER fall through to bare tool-name matching
  for (const bad of [
    "github-work:send",
    "mcp__github-work__send",
    "mcp_github-work_ask",
    "Run MCP tool github-work:kb_search",
    "MCP Tool mcp__evil__ask",
  ]) {
    assert.equal(isOwnAcpToolTitle({ kind: "other" }, bad, { ownTools, allowUnwrappedBare: false }), false, `hub mode must reject ${bad}`);
    assert.equal(isOwnAcpToolTitle({ kind: "other" }, bad, { ownTools, allowUnwrappedBare: true }), false, `node mode must reject ${bad}`);
    assert.equal(isOwnAcpToolTitle({ kind: "other" }, bad, { ownTools, offline: true, allowUnwrappedBare: true }), false, `offline mode must reject ${bad}`);
  }

  // Non-own _meta.serverName / _meta.server MUST reject immediately even with bare or own-looking titles
  assert.equal(isOwnAcpToolTitle({ kind: "other", _meta: { serverName: "github-work", toolName: "ask" } }, "ask", { ownTools, allowUnwrappedBare: true }), false);
  assert.equal(isOwnAcpToolTitle({ kind: "other", _meta: { server: "evil-mcp" } }, "Run MCP tool send", { ownTools, allowUnwrappedBare: false }), false);
  assert.equal(isOwnAcpToolTitle({ kind: "other", _meta: { toolName: "github-work:send" } }, "send", { ownTools, allowUnwrappedBare: true }), false);

  // All 6 reserved names work case-insensitively
  for (const srv of ["untread", "UT", "Sbot", "untread-kb", "UT-KB", "SBOT-KB"]) {
    assert.equal(isOwnAcpToolTitle({ kind: "other" }, `${srv}:send`, { ownTools }), true, `colon ${srv}`);
    assert.equal(isOwnAcpToolTitle({ kind: "other" }, `mcp__${srv}__ask`, { ownTools }), true, `double-underscore ${srv}`);
    assert.equal(isOwnAcpToolTitle({ kind: "other" }, `mcp_${srv}_kb_search`, { ownTools }), true, `single-underscore ${srv}`);
  }

  // Single-underscore prefix with undeclared bare name is rejected when ownTools is provided
  assert.equal(isOwnAcpToolTitle({ kind: "other" }, "mcp_untread_evil_shell", { ownTools }), false);

  // Unwrapped bare name: allowed only when allowUnwrappedBare=true and non-mutating kind
  assert.equal(isOwnAcpToolTitle({ kind: "other" }, "ask", { ownTools, allowUnwrappedBare: false }), false);
  assert.equal(isOwnAcpToolTitle({ kind: "other" }, "Run MCP tool ask", { ownTools, allowUnwrappedBare: false }), true);
  assert.equal(isOwnAcpToolTitle({ kind: "other" }, "ask", { ownTools, allowUnwrappedBare: true }), true);
  assert.equal(isOwnAcpToolTitle({ kind: "execute" }, "ask", { ownTools, allowUnwrappedBare: true }), false);

  // Offline mode requires explicit membership in ownTools and blocks native mutating kinds
  assert.equal(isOwnAcpToolTitle({ kind: "other" }, "sbot:submit_reading", { ownTools, offline: true, allowUnwrappedBare: true }), true);
  assert.equal(isOwnAcpToolTitle({ kind: "other" }, "sbot:undeclared_tool", { ownTools, offline: true, allowUnwrappedBare: true }), false);
  assert.equal(isOwnAcpToolTitle({ kind: "execute" }, "Run MCP tool kb_search", { ownTools, offline: true, allowUnwrappedBare: true }), false);
});

test("buildAgyChildEnv keeps explicit runtime/proxy allowlist and strips UT_*, SBOT_*, and host secrets", () => {
  const src: NodeJS.ProcessEnv = {
    PATH: "/usr/bin:/bin",
    HOME: "/Users/fakeuser",
    USER: "fakeuser",
    LOGNAME: "fakeuser",
    SHELL: "/bin/zsh",
    TMPDIR: "/tmp",
    LANG: "en_US.UTF-8",
    LC_ALL: "en_US.UTF-8",
    LC_CTYPE: "UTF-8",
    TZ: "UTC",
    TERM: "xterm-256color",
    NO_COLOR: "1",
    COLORTERM: "truecolor",
    HTTP_PROXY: "http://127.0.0.1:7890",
    HTTPS_PROXY: "http://127.0.0.1:7890",
    NO_PROXY: "localhost,127.0.0.1",
    ALL_PROXY: "socks5://127.0.0.1:7891",
    http_proxy: "http://127.0.0.1:7890",
    https_proxy: "http://127.0.0.1:7890",
    no_proxy: "localhost",
    all_proxy: "socks5://127.0.0.1:7891",
    SSL_CERT_FILE: "/etc/ssl/cert.pem",
    NODE_EXTRA_CA_CERTS: "/etc/ssl/extra.pem",
    XDG_CONFIG_HOME: "/Users/fakeuser/.config",
    XDG_CACHE_HOME: "/Users/fakeuser/.cache",
    SSH_AUTH_SOCK: "/tmp/ssh-fake.sock",
    GNUPGHOME: "/Users/fakeuser/.gnupg",
    // Sensitive / host-only variables that MUST be stripped:
    UT_HOME: "/srv/fake-ut",
    UT_FAKE_SECRET: "topsecret-ut",
    SBOT_HOME: "/srv/fake-sbot",
    SBOT_RELAY_TOKEN: "relay-secret",
    FEISHU_APP_SECRET: "feishu-secret-val",
    OPENAI_API_KEY: "fake-openai-val",
    ANTHROPIC_API_KEY: "fake-anthropic-val",
    RELAY_TOKEN: "fake-relay-val",
    FCM_SERVER_KEY: "fake-fcm-val",
    CUSTOM_PRIVATE_TOKEN: "should-not-leak",
  };

  const clean = buildAgyChildEnv(src);

  for (const allowed of [
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE",
    "TZ", "TERM", "NO_COLOR", "COLORTERM",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY",
    "http_proxy", "https_proxy", "no_proxy", "all_proxy",
    "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS",
    "XDG_CONFIG_HOME", "XDG_CACHE_HOME",
    "SSH_AUTH_SOCK", "GNUPGHOME",
  ]) {
    assert.equal(clean[allowed], src[allowed], `expected allowlisted ${allowed} to be preserved`);
  }

  for (const stripped of [
    "UT_HOME", "UT_FAKE_SECRET", "SBOT_HOME", "SBOT_RELAY_TOKEN",
    "FEISHU_APP_SECRET", "OPENAI_API_KEY", "ANTHROPIC_API_KEY",
    "RELAY_TOKEN", "FCM_SERVER_KEY", "CUSTOM_PRIVATE_TOKEN",
  ]) {
    assert.equal(stripped in clean, false, `expected sensitive ${stripped} to be stripped`);
  }
});
