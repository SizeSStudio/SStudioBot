import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { ambientHome } from "./helpers.ts";
import {
  extractAuthDetails,
  extractQrUrl,
  FeishuAuthFlowManager,
  maskAppId,
  type SpawnedFlow,
} from "../src/channels/feishu/auth-flow.ts";
import { augmentedPath, readLarkAuthStatus } from "../src/channels/feishu/user.ts";
import { secret } from "../src/secrets.ts";

class FakeFlowChild extends EventEmitter implements SpawnedFlow {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  kill(): boolean {
    this.killed = true;
    return true;
  }
}

describe("feishu auth-flow (QR onboarding & lark-cli auth)", () => {
  it("extracts verification URLs, auth details, and masks app_id safely", () => {
    assert.equal(
      extractQrUrl('{"verification_uri_complete":"https://accounts.feishu.cn/oauth?code=abc\\u0026x=1"}'),
      "https://accounts.feishu.cn/oauth?code=abc&x=1",
    );
    assert.equal(
      extractQrUrl("请打开 https://open.larksuite.com/app/cli_auth/qr?token=xyz123 完成授权。"),
      "https://open.larksuite.com/app/cli_auth/qr?token=xyz123",
    );
    assert.equal(extractQrUrl("no url here"), null);

    const details = extractAuthDetails("app_id=cli_fakeapp001234 app_secret=super-secret-value-9999 open_id=ou_fakeowner001122");
    assert.deepEqual(details, {
      appId: "cli_fakeapp001234",
      appSecret: "super-secret-value-9999",
      openId: "ou_fakeowner001122",
    });

    assert.equal(maskAppId("cli_fakeapp001234"), "cli_****1234");
    assert.equal(maskAppId("short"), "****");
    assert.equal(maskAppId(null), null);
  });

  it("reports missing lark-cli cleanly in status() and refuses startQr()", async () => {
    await ambientHome("feishu-qr-missing", { "channels.yaml": "feishu:\n  mode: shadow\n" });
    const mgr = new FeishuAuthFlowManager({
      bin: () => "/nonexistent/lark-cli",
      checkInstalled: async () => false,
    });
    const st = await mgr.status();
    assert.equal(st.lark_cli_installed, false);
    assert.equal(st.lark_user_ready, false);
    assert.equal(st.mode, "shadow");
    assert.match(st.lark_hint ?? "", /未安装 lark-cli/);

    const started = await mgr.startQr("lark-login");
    assert.equal(started.ok, false);
    if (!started.ok) assert.equal(started.status, 503);
  });

  it("runs app-register QR flow, hides secrets on GET poll, enforces WidenAck before writing secrets, then applies", async () => {
    const { h, db } = await ambientHome("feishu-qr-apply", {
      "channels.yaml": "feishu:\n  mode: shadow\n",
      "people.yaml": "owner:\n  name: 测试\n  ids: {}\n",
    });
    let child!: FakeFlowChild;
    const mgr = new FeishuAuthFlowManager({
      bin: () => "/fake/lark-cli",
      larkHome: () => `${h.root}/lark`,
      checkInstalled: async () => true,
      lark: () => async () => JSON.stringify({ identities: { user: { status: "ready", openId: "ou_fakeowner9999" } } }),
      spawnFlow: () => {
        child = new FakeFlowChild();
        queueMicrotask(() => {
          child.stdout.emit("data", "Scan: https://open.feishu.cn/connect/qr?state=fake123\n");
        });
        return child;
      },
    });

    const started = await mgr.startQr("app-register");
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(started.res.mode, "app-register");
    assert.equal(started.res.url, "https://open.feishu.cn/connect/qr?state=fake123");

    // While pending, apply is refused
    const pendingPoll = mgr.pollQr(started.res.flow_id)!;
    assert.equal(pendingPoll.status, "pending");
    const early = await mgr.applyQr(started.res.flow_id, { db, secretsFile: h.secrets, keysDir: h.keys, actor: "device:d1" });
    assert.equal(early.status, 409);

    // Emit completion credentials + exit 0
    const secretVal = "fake-captured-secret-abcdef123456";
    child.stdout.emit("data", `app_id=cli_fakeapp987654 app_secret=${secretVal} open_id=ou_fakeowner9999\n`);
    child.emit("exit", 0, null);

    const readyPoll = mgr.pollQr(started.res.flow_id)!;
    assert.equal(readyPoll.status, "ready");
    assert.equal(readyPoll.app_id_masked, "cli_****7654");
    assert.equal(readyPoll.open_id, "ou_fakeowner9999");
    assert.ok(!JSON.stringify(readyPoll).includes(secretVal), "poll must NEVER expose app_secret");
    assert.ok(!JSON.stringify(readyPoll).includes("cli_fakeapp987654"), "poll must NEVER expose raw app_id");

    // First apply without ack -> 409 need_ack, and NOTHING written to secrets.env yet!
    const needAck = await mgr.applyQr(started.res.flow_id, { db, secretsFile: h.secrets, keysDir: h.keys, actor: "device:d1" });
    assert.equal(needAck.status, 409);
    const ackList = (needAck.body as { need_ack?: string[] }).need_ack ?? [];
    assert.equal(ackList.length, 2, `expected people + channels widenings, got: ${JSON.stringify(ackList)}`);
    assert.equal(secret("FEISHU_APP_SECRET"), undefined, "secret must not be written before ack");

    // Confirmed apply with ack -> writes people.yaml, secrets.env, channels.yaml
    const ok = await mgr.applyQr(started.res.flow_id, {
      db,
      secretsFile: h.secrets,
      keysDir: h.keys,
      actor: "device:d1",
      ack: ackList,
    });
    assert.equal(ok.status, 200);
    assert.equal(secret("FEISHU_APP_ID"), "cli_fakeapp987654");
    assert.equal(secret("FEISHU_APP_SECRET"), secretVal);
    assert.match(readFileSync(`${h.config}/people.yaml`, "utf8"), /ou_fakeowner9999/);
    assert.match(readFileSync(`${h.config}/channels.yaml`, "utf8"), /mode: live/);

    const appliedPoll = mgr.pollQr(started.res.flow_id)!;
    assert.equal(appliedPoll.status, "applied");
    mgr.closeAll();
  });

  it("marks expired flows as 410 and wipes any buffered secrets", async () => {
    const { h, db } = await ambientHome("feishu-qr-expire", { "channels.yaml": "feishu:\n  mode: shadow\n" });
    let now = 1_000_000;
    let child!: FakeFlowChild;
    const mgr = new FeishuAuthFlowManager({
      bin: () => "/fake/lark-cli",
      larkHome: () => `${h.root}/lark`,
      checkInstalled: async () => true,
      now: () => now,
      flowTtlMs: 5_000,
      spawnFlow: () => {
        child = new FakeFlowChild();
        queueMicrotask(() => child.stdout.emit("data", "https://open.feishu.cn/qr/test\n"));
        return child;
      },
    });
    const started = await mgr.startQr("lark-login");
    assert.equal(started.ok, true);
    if (!started.ok) return;

    now += 10_000;
    const polled = mgr.pollQr(started.res.flow_id)!;
    assert.equal(polled.status, "expired");
    assert.equal(child.killed, true);
    const applied = await mgr.applyQr(started.res.flow_id, { db, secretsFile: h.secrets, keysDir: h.keys, actor: "device:d1" });
    assert.equal(applied.status, 410);
  });

  it("augmentedPath deduplicates and appends standard macOS/Linux bin directories", () => {
    const p = augmentedPath("/usr/local/bin:/usr/bin", "/Users/fakeuser");
    const parts = p.split(":");
    assert.equal(parts[0], "/usr/local/bin");
    assert.equal(parts[1], "/usr/bin");
    for (const expected of [
      "/opt/ut/bin",
      "/opt/sbot/bin",
      "/opt/homebrew/bin",
      "/Users/fakeuser/.local/bin",
      "/Users/fakeuser/.npm-global/bin",
      "/bin",
    ]) {
      assert.ok(parts.includes(expected), `expected ${expected} in ${p}`);
    }
    assert.equal(new Set(parts).size, parts.length, "augmentedPath must deduplicate entries");
  });

  it("readLarkAuthStatus extracts non-sensitive metadata and ignores tokens/secrets", async () => {
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const status = await readLarkAuthStatus(async () => JSON.stringify({
      appId: "cli_fakehost4321",
      brand: "feishu",
      accessToken: "must-never-leak-token",
      identities: {
        bot: { status: "ready", available: true },
        user: {
          status: "needs_refresh",
          refreshExpiresAt: futureIso,
          openId: "ou_fakehost001",
          userName: "测试用户",
          tokenStatus: "secret-should-ignore",
        },
      },
    }));
    assert.deepEqual(status, {
      appId: "cli_fakehost4321",
      brand: "feishu",
      botReady: true,
      userReady: true,
      openId: "ou_fakehost001",
      userName: "测试用户",
    });
    assert.ok(!JSON.stringify(status).includes("must-never-leak-token"));

    const broken = await readLarkAuthStatus(async () => "not-json");
    assert.deepEqual(broken, { botReady: false, userReady: false });
  });

  it("status() exposes host lark-cli login metadata & reuse hint, and syncLark enforces WidenAck without leaking secrets", async () => {
    const { h, db } = await ambientHome("feishu-sync-lark", {
      "channels.yaml": "feishu:\n  mode: shadow\n",
      "people.yaml": "owner:\n  name: 用户\n  ids: {}\n",
    });
    const fakeStatusJson = JSON.stringify({
      appId: "cli_fakehost4321",
      brand: "feishu",
      identities: {
        bot: { status: "ready", available: true },
        user: { status: "ready", openId: "ou_fakehost001", userName: "测试用户" },
      },
    });
    const mgr = new FeishuAuthFlowManager({
      bin: () => "/fake/lark-cli",
      checkInstalled: async () => true,
      reusedHostHome: () => true,
      lark: () => async () => fakeStatusJson,
    });

    const st = await mgr.status();
    assert.equal(st.app_configured, false);
    assert.equal(st.lark_cli_installed, true);
    assert.equal(st.lark_user_ready, true);
    assert.equal(st.lark_bot_ready, true);
    assert.equal(st.lark_app_id_masked, "cli_****4321");
    assert.equal(st.lark_open_id, "ou_fakehost001");
    assert.equal(st.lark_user_name, "测试用户");
    assert.equal(st.lark_reused_host_home, true);
    assert.match(st.lark_hint ?? "", /一键同步本机飞书身份/);
    assert.match(st.lark_hint ?? "", /App Secret/);
    assert.ok(!JSON.stringify(st).includes("cli_fakehost4321"), "status must NEVER expose raw appId");

    // 1. First sync without ack -> 409 need_ack; nothing written yet
    const r409 = await mgr.syncLark({ db, secretsFile: h.secrets, keysDir: h.keys, actor: "device:d1" });
    assert.equal(r409.status, 409);
    const ack = (r409.body as { need_ack?: string[] }).need_ack ?? [];
    assert.equal(ack.length, 1);
    assert.equal(secret("FEISHU_APP_ID"), undefined, "must not write FEISHU_APP_ID before WidenAck");
    assert.equal(secret("FEISHU_APP_SECRET"), undefined);

    // 2. Confirmed sync with ack -> updates people.yaml + FEISHU_APP_ID, never fabricates FEISHU_APP_SECRET
    const r200 = await mgr.syncLark({ db, secretsFile: h.secrets, keysDir: h.keys, actor: "device:d1", ack });
    assert.equal(r200.status, 200);
    assert.deepEqual(r200.body, {
      ok: true,
      app_id_synced: true,
      app_id_masked: "cli_****4321",
      open_id_synced: true,
      open_id: "ou_fakehost001",
      needs_app_secret: true,
    });
    assert.ok(!JSON.stringify(r200.body).includes("cli_fakehost4321"), "sync response must NEVER expose raw appId");
    assert.equal(secret("FEISHU_APP_ID"), "cli_fakehost4321");
    assert.equal(secret("FEISHU_APP_SECRET"), undefined, "syncLark must never touch or fabricate FEISHU_APP_SECRET");
    assert.match(readFileSync(`${h.config}/people.yaml`, "utf8"), /ou_fakehost001/);

    // 3. Idempotent second sync (no ack needed because nothing widens anymore)
    const rAgain = await mgr.syncLark({ db, secretsFile: h.secrets, keysDir: h.keys, actor: "device:d1" });
    assert.equal(rAgain.status, 200);
    assert.deepEqual(rAgain.body, {
      ok: true,
      app_id_synced: false,
      app_id_masked: "cli_****4321",
      open_id_synced: false,
      open_id: "ou_fakehost001",
      needs_app_secret: true,
    });
  });
});
