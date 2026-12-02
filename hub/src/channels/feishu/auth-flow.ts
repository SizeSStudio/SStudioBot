// Feishu QR onboarding & lark-cli user-identity auth flow (Wave 2A).
//
// Security invariants:
//   - Spawns lark-cli with a minimal sanitized env (PATH, HOME=larkHome, LANG) — never inherits hub secrets.
//   - Captured app_secret stays strictly in short-TTL RAM (10 min max), is NEVER logged, NEVER returned by
//     GET /api/v1/connectors/feishu/qr/:id, and is wiped immediately on apply, expiry, or error.
//   - Applying open_id to people.yaml or switching channels.yaml shadow -> live goes through saveConfigText()
//     with explicit user-confirmed WidenAck (`ack` from request body only); 409 need_ack happens BEFORE writing secrets.
//   - Secrets are persisted exclusively through writeSecret(), triggering Feishu hot-reload automatically.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import type {
  FeishuConnectorStatusRes,
  FeishuQrApplyRes,
  FeishuQrMode,
  FeishuQrPollRes,
  FeishuQrStartRes,
  FeishuSyncLarkRes,
} from "../../../../protocol/api/itself.ts";
import { channelsConf, parseText } from "../../config/load.ts";
import { widening } from "../../config/widening.ts";
import { ConfigError, NeedAck, readConfigFile, saveConfigText } from "../../config/write.ts";
import type { Db } from "../../db/db.ts";
import { home, larkCliEnv, larkHomeEnv } from "../../home.ts";
import { log } from "../../log.ts";
import { secret } from "../../secrets.ts";
import { SecretRefused, writeSecret } from "../../secrets-edit.ts";
import { redact } from "../../tools/redact.ts";
import { channel } from "../registry.ts";
import { groupsReviewSummary } from "./observer.ts";
import { FeishuChannel, feishuConfigured } from "./plugin.ts";
import { augmentedPath, larkCli, readLarkAuthStatus, type Lark } from "./user.ts";

const FLOW_TTL_MS = 10 * 60_000;
const START_URL_TIMEOUT_MS = 10_000;
const MAX_FLOWS = 8;
const MAX_OUTPUT_CHARS = 32_768;

const FEISHU_URL_RE = /https:\/\/(?:[a-z0-9-]+\.)?(?:feishu\.cn|larksuite\.com|larkoffice\.com|feishu\.net)\/[^\s"'<>)\]}]+/i;
const JSON_URL_RE = /"(?:verification_uri_complete|verification_url|auth_url|url)"\s*:\s*"(https:\/\/[^"]+)"/i;
const APP_ID_RE = /\b(cli_[A-Za-z0-9_]{8,64})\b/;
const OPEN_ID_RE = /\b(ou_[A-Za-z0-9_]{8,64})\b/;
const APP_SECRET_RE = /(?:app_secret|FEISHU_APP_SECRET)["'\s:=]+([A-Za-z0-9_-]{16,128})/i;

/** Mask an app id so GET polling never reveals the full identifier (e.g. cli_xxxx...yyyy -> cli_****yyyy). */
export function maskAppId(id: string | null | undefined): string | null {
  if (!id) return null;
  const clean = id.trim();
  if (clean.length <= 8) return "****";
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}

/** Extract a Feishu/Lark verification or OAuth URL from lark-cli stdout/stderr text. */
export function extractQrUrl(text: string): string | null {
  const j = JSON_URL_RE.exec(text);
  if (j?.[1]) return j[1].replace(/\\u0026/g, "&");
  const m = FEISHU_URL_RE.exec(text);
  return m?.[0] ? m[0].replace(/[.,;!?]+$/, "") : null;
}

/** Parse optional app_id, app_secret, and open_id from lark-cli output (best-effort across CLI output formats). */
export function extractAuthDetails(text: string): { appId?: string; appSecret?: string; openId?: string } {
  const out: { appId?: string; appSecret?: string; openId?: string } = {};
  const appId = APP_ID_RE.exec(text)?.[1];
  if (appId) out.appId = appId;
  const openId = OPEN_ID_RE.exec(text)?.[1];
  if (openId) out.openId = openId;
  const appSecret = APP_SECRET_RE.exec(text)?.[1];
  if (appSecret) out.appSecret = appSecret;
  return out;
}

export interface SpawnedFlow {
  stdout: { on(ev: "data", fn: (chunk: Buffer | string) => void): unknown } | null;
  stderr: { on(ev: "data", fn: (chunk: Buffer | string) => void): unknown } | null;
  once(ev: "exit", fn: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(ev: "error", fn: (err: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}

export interface AuthFlowDeps {
  bin?: () => string;
  larkHome?: () => string;
  lark?: () => Lark;
  checkInstalled?: (bin: string) => Promise<boolean>;
  spawnFlow?: (bin: string, args: string[], env: NodeJS.ProcessEnv) => SpawnedFlow;
  now?: () => number;
  urlTimeoutMs?: number;
  flowTtlMs?: number;
  reusedHostHome?: () => boolean;
}

interface FlowState {
  id: string;
  mode: FeishuQrMode;
  url: string;
  createdAt: number;
  expiresAt: number;
  status: "pending" | "ready" | "applied" | "expired" | "error";
  appId?: string;
  /** Held strictly in short-TTL RAM; never logged or returned by poll(). */
  appSecret?: string;
  openId?: string;
  error?: string;
  child?: SpawnedFlow;
}

export type ApplyOutcome =
  | { status: 200; body: FeishuQrApplyRes }
  | { status: number; body: { error: string; need_ack?: string[] } };

export type SyncLarkOutcome =
  | { status: 200; body: FeishuSyncLarkRes }
  | { status: number; body: { error: string; need_ack?: string[] } };

async function defaultCheckInstalled(bin: string): Promise<boolean> {
  if (bin.includes("/") && !existsSync(bin)) return false;
  return new Promise((ok) => {
    execFile(bin, ["--version"], { env: { PATH: augmentedPath(), LANG: "en_US.UTF-8" }, timeout: 5_000 }, (err) => {
      ok(!err || (err as NodeJS.ErrnoException).code !== "ENOENT");
    });
  });
}

function defaultSpawnFlow(bin: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
}

function safeBin(deps: AuthFlowDeps): string {
  return deps.bin ? deps.bin() : (larkCliEnv() ?? "lark-cli");
}

function safeLarkHome(deps: AuthFlowDeps): string {
  if (deps.larkHome) return deps.larkHome();
  const envHome = larkHomeEnv();
  if (envHome) return envHome;
  try { return join(home().root, "lark"); } catch { return join("/tmp", "ut-lark"); }
}

function safeLark(deps: AuthFlowDeps): Lark {
  if (deps.lark) return deps.lark();
  const ch = channel("feishu");
  if (ch instanceof FeishuChannel) return ch.lark;
  return larkCli(safeBin(deps));
}

function minimalLarkEnv(larkHome: string): NodeJS.ProcessEnv {
  return { PATH: augmentedPath(), HOME: larkHome, LANG: "en_US.UTF-8" };
}

function wipeSecrets(f: FlowState) {
  f.appSecret = undefined;
}

function stopChild(f: FlowState) {
  if (!f.child) return;
  try { f.child.kill("SIGTERM"); } catch { /* already exited */ }
  f.child = undefined;
}

export class FeishuAuthFlowManager {
  #deps: AuthFlowDeps;
  #flows = new Map<string, FlowState>();

  constructor(deps: AuthFlowDeps = {}) {
    this.#deps = deps;
  }

  #now(): number { return this.#deps.now ? this.#deps.now() : Date.now(); }

  #prune() {
    const t = this.#now();
    for (const [id, f] of this.#flows) {
      if (f.status === "pending" && t >= f.expiresAt) {
        f.status = "expired";
        f.error = "二维码已过期，请重新生成";
        wipeSecrets(f);
        stopChild(f);
      }
      // Drop finished/expired flows after an extra grace window so memory stays bounded
      if (t >= f.expiresAt + FLOW_TTL_MS) {
        wipeSecrets(f);
        stopChild(f);
        this.#flows.delete(id);
      }
    }
  }

  closeAll() {
    for (const f of this.#flows.values()) {
      wipeSecrets(f);
      stopChild(f);
    }
    this.#flows.clear();
  }

  async status(): Promise<FeishuConnectorStatusRes> {
    const appConfigured = Boolean(secret("FEISHU_APP_ID") && secret("FEISHU_APP_SECRET"));
    const configured = feishuConfigured();
    const mode: "live" | "shadow" | "off" = !configured ? "off" : channelsConf().feishu.mode;
    const ch = channel("feishu");
    const botConnected = ch instanceof FeishuChannel && ch.state() === "open";
    const bin = safeBin(this.#deps);
    const check = this.#deps.checkInstalled ?? defaultCheckInstalled;
    const larkInstalled = await check(bin);
    const larkAuth = larkInstalled ? await readLarkAuthStatus(safeLark(this.#deps)) : { botReady: false, userReady: false };
    const larkReady = larkAuth.userReady;
    const reusedHostHome = this.#deps.reusedHostHome
      ? this.#deps.reusedHostHome()
      : process.env.UT_LARK_REUSED_HOST === "1";

    let larkHint: string | null = null;
    if (!larkInstalled) {
      larkHint = `主节点未安装 lark-cli（找不到 ${bin}），请在主节点安装 @larksuite/cli 后再扫码授权。`;
    } else if (larkReady && !appConfigured) {
      larkHint = "已检测到本机 lark-cli 登录（个人身份与邮箱/只读群已就绪）。点「一键同步本机飞书身份」即可自动同步 App ID 与个人身份；如需启用机器人长连接实时收消息，仅需在手动凭据中补充 App Secret，无需重扫创建新应用。";
    } else if (!larkReady) {
      larkHint = "主节点已安装 lark-cli，点击「生成扫码授权二维码」即可用手机飞书完成登录授权。";
    }

    return {
      app_configured: appConfigured,
      bot_connected: botConnected,
      mode,
      lark_cli_installed: larkInstalled,
      lark_user_ready: larkReady,
      lark_hint: larkHint,
      lark_bot_ready: larkAuth.botReady,
      lark_app_id_masked: maskAppId(larkAuth.appId),
      lark_open_id: larkAuth.openId ?? null,
      lark_user_name: larkAuth.userName ?? null,
      lark_reused_host_home: reusedHostHome,
      groups: groupsReviewSummary(),
    };
  }

  /**
   * Sync existing host/local `lark-cli` login metadata (`openId` -> people.yaml, `appId` -> FEISHU_APP_ID)
   * with full WidenAck enforcement. Never touches or fabricates FEISHU_APP_SECRET.
   */
  async syncLark(
    o: { db: Db; secretsFile: string; keysDir: string; actor: string; ack?: readonly string[] },
  ): Promise<SyncLarkOutcome> {
    const bin = safeBin(this.#deps);
    const check = this.#deps.checkInstalled ?? defaultCheckInstalled;
    if (!(await check(bin))) {
      return {
        status: 503,
        body: { error: `主节点未安装 lark-cli（找不到 ${bin}），请先安装 @larksuite/cli` },
      };
    }

    const auth = await readLarkAuthStatus(safeLark(this.#deps));
    if (!auth.userReady && !auth.appId && !auth.openId) {
      return {
        status: 409,
        body: { error: "未检测到已登录的 lark-cli 会话，请先在终端或通过扫码完成 lark-cli auth login" },
      };
    }

    const ack = o.ack ?? [];
    let peopleEdit: { hash: string; text: string } | undefined;
    const neededAck: string[] = [];

    if (auth.openId) {
      const cur = readConfigFile("people.yaml");
      const doc = parseDocument(cur.text || "owner:\n  name: 用户\n  ids: {}\n");
      const currentOwnerFeishu = doc.getIn(["owner", "ids", "feishu"]);
      if (currentOwnerFeishu !== auth.openId) {
        if (!doc.has("owner")) doc.set("owner", doc.createNode({ name: "用户", ids: { feishu: auth.openId } }));
        else doc.setIn(["owner", "ids", "feishu"], auth.openId);
        const nextText = doc.toString();
        const before = cur.exists ? parseText("people.yaml", cur.text) : {};
        const after = parseText("people.yaml", nextText);
        for (const w of widening("people.yaml", before, after)) {
          if (!ack.includes(w) && !neededAck.includes(w)) neededAck.push(w);
        }
        peopleEdit = { hash: cur.hash, text: nextText };
      }
    }

    if (neededAck.length > 0) {
      return { status: 409, body: { error: "这次改动放宽了限制，要先确认。", need_ack: neededAck } };
    }

    let openIdSynced = false;
    let appIdSynced = false;
    try {
      if (peopleEdit) {
        await saveConfigText(o.db, "people.yaml", peopleEdit.text, peopleEdit.hash, {
          source: "console",
          actor: o.actor,
          what: "feishu lark-cli sync",
          ack,
        });
        openIdSynced = true;
      }

      if (auth.appId && !secret("FEISHU_APP_ID")) {
        const r = writeSecret(o.db, {
          file: o.secretsFile,
          keysDir: o.keysDir,
          name: "FEISHU_APP_ID",
          value: auth.appId,
          actor: o.actor,
        });
        r.after();
        appIdSynced = true;
      }
    } catch (e) {
      if (e instanceof NeedAck) return { status: 409, body: { error: e.message, need_ack: e.need } };
      if (e instanceof ConfigError || e instanceof SecretRefused) return { status: e.status, body: { error: e.message } };
      throw e;
    }

    return {
      status: 200,
      body: {
        ok: true,
        app_id_synced: appIdSynced,
        app_id_masked: maskAppId(auth.appId ?? secret("FEISHU_APP_ID")),
        open_id_synced: openIdSynced,
        open_id: auth.openId ?? null,
        needs_app_secret: !secret("FEISHU_APP_SECRET"),
      },
    };
  }

  async startQr(requestedMode?: FeishuQrMode): Promise<{ ok: true; res: FeishuQrStartRes } | { ok: false; status: number; error: string }> {
    this.#prune();
    const appConfigured = Boolean(secret("FEISHU_APP_ID") && secret("FEISHU_APP_SECRET"));
    const mode: FeishuQrMode = requestedMode ?? (appConfigured ? "lark-login" : "app-register");
    const bin = safeBin(this.#deps);
    const check = this.#deps.checkInstalled ?? defaultCheckInstalled;
    if (!(await check(bin))) {
      return {
        ok: false,
        status: 503,
        error: `主节点未安装 lark-cli（找不到 ${bin}），请先在主节点安装 @larksuite/cli`,
      };
    }

    // Evict oldest flow if we are at capacity
    if (this.#flows.size >= MAX_FLOWS) {
      const oldest = [...this.#flows.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) {
        wipeSecrets(oldest);
        stopChild(oldest);
        this.#flows.delete(oldest.id);
      }
    }

    const larkHome = safeLarkHome(this.#deps);
    mkdirSync(larkHome, { recursive: true });
    const args = mode === "app-register" ? ["config", "init", "--new"] : ["auth", "login", "--recommend"];
    const spawnFn = this.#deps.spawnFlow ?? defaultSpawnFlow;
    const child = spawnFn(bin, args, minimalLarkEnv(larkHome));

    const id = `fqr_${randomBytes(10).toString("base64url")}`;
    const createdAt = this.#now();
    const expiresAt = createdAt + (this.#deps.flowTtlMs ?? FLOW_TTL_MS);
    let combined = "";

    const flow: FlowState = { id, mode, url: "", createdAt, expiresAt, status: "pending", child };
    const append = (chunk: Buffer | string) => {
      const s = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (combined.length < MAX_OUTPUT_CHARS) combined += s.slice(0, MAX_OUTPUT_CHARS - combined.length);
      const parsed = extractAuthDetails(combined);
      if (parsed.appId) flow.appId = parsed.appId;
      if (parsed.appSecret) flow.appSecret = parsed.appSecret;
      if (parsed.openId) flow.openId = parsed.openId;
    };

    const urlResult = await new Promise<{ ok: true; url: string } | { ok: false; status: number; error: string }>((resolve) => {
      let settled = false;
      const done = (r: { ok: true; url: string } | { ok: false; status: number; error: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(r);
      };

      const timer = setTimeout(() => {
        stopChild(flow);
        wipeSecrets(flow);
        done({ ok: false, status: 504, error: "等待 lark-cli 输出扫码链接超时，请检查主节点网络与 lark-cli 版本" });
      }, this.#deps.urlTimeoutMs ?? START_URL_TIMEOUT_MS);
      timer.unref?.();

      const onData = (chunk: Buffer | string) => {
        append(chunk);
        if (!settled) {
          const url = extractQrUrl(combined);
          if (url) done({ ok: true, url });
        }
      };

      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      child.once("error", (err) => {
        const code = (err as NodeJS.ErrnoException).code;
        flow.status = "error";
        flow.child = undefined;
        wipeSecrets(flow);
        const msg = code === "ENOENT"
          ? `主节点未安装 lark-cli（找不到 ${bin}），请先在主节点安装 @larksuite/cli`
          : redact(`启动 lark-cli 失败：${err.message}`).slice(0, 240);
        flow.error = msg;
        done({ ok: false, status: code === "ENOENT" ? 503 : 500, error: msg });
      });
      child.once("exit", (code) => {
        flow.child = undefined;
        if (!settled) {
          const url = extractQrUrl(combined);
          if (url) {
            done({ ok: true, url });
          } else {
            flow.status = "error";
            wipeSecrets(flow);
            const msg = redact(`lark-cli 退出（${code ?? "signal"}），未获取到扫码授权链接`).slice(0, 240);
            flow.error = msg;
            done({ ok: false, status: 502, error: msg });
            return;
          }
        }
        if (flow.status !== "pending") return;
        if (code === 0) {
          flow.status = "ready";
          // Best-effort read open_id from `lark-cli auth status` if CLI didn't print it directly
          if (!flow.openId) {
            void safeLark(this.#deps)(["auth", "status"], undefined, 10_000)
              .then((out) => {
                try {
                  const j = JSON.parse(out) as { identities?: { user?: { openId?: string; open_id?: string } } };
                  const oid = j.identities?.user?.openId ?? j.identities?.user?.open_id;
                  if (typeof oid === "string" && /^ou_[A-Za-z0-9_]+$/.test(oid)) flow.openId = oid;
                } catch { /* ignore non-json status */ }
              })
              .catch(() => {});
          }
        } else {
          flow.status = "error";
          wipeSecrets(flow);
          flow.error = redact(`扫码授权未完成（退出码 ${code ?? "signal"}）`).slice(0, 240);
        }
      });
    });

    if (!urlResult.ok) return urlResult;
    flow.url = urlResult.url;
    this.#flows.set(id, flow);
    log("feishu", "qr auth flow started", { flow: id, mode });
    return { ok: true, res: { flow_id: id, url: flow.url, expires_at: expiresAt, mode } };
  }

  pollQr(flowId: string): FeishuQrPollRes | null {
    this.#prune();
    const f = this.#flows.get(flowId);
    if (!f) return null;
    // STRICT: NEVER expose f.appSecret or raw f.appId here!
    return {
      status: f.status,
      app_id_masked: maskAppId(f.appId),
      open_id: f.openId ?? null,
      error: f.error ?? null,
    };
  }

  async applyQr(
    flowId: string,
    o: { db: Db; secretsFile: string; keysDir: string; actor: string; ack?: readonly string[] },
  ): Promise<ApplyOutcome> {
    this.#prune();
    const f = this.#flows.get(flowId);
    if (!f) return { status: 404, body: { error: "没有这个扫码流程（可能已过期或服务已重启）" } };
    if (f.status === "expired") return { status: 410, body: { error: "二维码已过期，请重新生成" } };
    if (f.status === "pending") return { status: 409, body: { error: "尚未在手机飞书确认授权，请完成扫码后再应用" } };
    if (f.status === "error") return { status: 409, body: { error: f.error ?? "扫码授权失败，请重新发起" } };
    if (f.status === "applied") return { status: 200, body: { ok: true, applied: [], mode: f.mode } };

    const ack = o.ack ?? [];

    // 1. Prepare optional people.yaml & channels.yaml edits and pre-check ALL widenings before mutating anything.
    let peopleEdit: { hash: string; text: string } | undefined;
    let channelsEdit: { hash: string; text: string } | undefined;
    const neededAck: string[] = [];

    if (f.openId) {
      const cur = readConfigFile("people.yaml");
      const doc = parseDocument(cur.text || "owner:\n  name: 用户\n  ids: {}\n");
      const currentOwnerFeishu = doc.getIn(["owner", "ids", "feishu"]);
      if (currentOwnerFeishu !== f.openId) {
        if (!doc.has("owner")) doc.set("owner", doc.createNode({ name: "用户", ids: { feishu: f.openId } }));
        else doc.setIn(["owner", "ids", "feishu"], f.openId);
        const nextText = doc.toString();
        const before = cur.exists ? parseText("people.yaml", cur.text) : {};
        const after = parseText("people.yaml", nextText);
        for (const w of widening("people.yaml", before, after)) {
          if (!ack.includes(w) && !neededAck.includes(w)) neededAck.push(w);
        }
        peopleEdit = { hash: cur.hash, text: nextText };
      }
    }

    if (f.mode === "app-register" && f.appId && f.appSecret) {
      const cur = readConfigFile("channels.yaml");
      const doc = parseDocument(cur.text || "feishu:\n  mode: live\n");
      const curMode = doc.getIn(["feishu", "mode"]);
      if (!doc.has("feishu") || curMode === "shadow") {
        doc.setIn(["feishu", "mode"], "live");
        const nextText = doc.toString();
        const before = cur.exists ? parseText("channels.yaml", cur.text) : {};
        const after = parseText("channels.yaml", nextText);
        for (const w of widening("channels.yaml", before, after)) {
          if (!ack.includes(w) && !neededAck.includes(w)) neededAck.push(w);
        }
        channelsEdit = { hash: cur.hash, text: nextText };
      }
    }

    if (neededAck.length > 0) {
      return { status: 409, body: { error: "这次改动放宽了限制，要先确认。", need_ack: neededAck } };
    }

    // 2. Apply confirmed writes: people.yaml -> secrets.env (triggers hot-reload) -> channels.yaml (triggers hot-reload).
    const applied: string[] = [];
    try {
      if (peopleEdit) {
        await saveConfigText(o.db, "people.yaml", peopleEdit.text, peopleEdit.hash, {
          source: "console",
          actor: o.actor,
          what: "feishu qr owner id",
          ack,
        });
        applied.push("people.yaml");
      }

      if (f.appId && f.appSecret) {
        const r1 = writeSecret(o.db, { file: o.secretsFile, keysDir: o.keysDir, name: "FEISHU_APP_ID", value: f.appId, actor: o.actor });
        const r2 = writeSecret(o.db, { file: o.secretsFile, keysDir: o.keysDir, name: "FEISHU_APP_SECRET", value: f.appSecret, actor: o.actor });
        r1.after();
        r2.after();
        applied.push("FEISHU_APP_ID", "FEISHU_APP_SECRET");
      }

      if (channelsEdit) {
        await saveConfigText(o.db, "channels.yaml", channelsEdit.text, channelsEdit.hash, {
          source: "console",
          actor: o.actor,
          what: "feishu qr live",
          ack,
        });
        applied.push("channels.yaml");
      }

      if (f.mode === "lark-login") {
        applied.push("lark-cli");
      }
    } catch (e) {
      if (e instanceof NeedAck) return { status: 409, body: { error: e.message, need_ack: e.need } };
      if (e instanceof ConfigError || e instanceof SecretRefused) return { status: e.status, body: { error: e.message } };
      throw e;
    }

    wipeSecrets(f);
    f.status = "applied";
    return { status: 200, body: { ok: true, applied, mode: f.mode } };
  }
}

export const feishuAuthFlows = new FeishuAuthFlowManager();
