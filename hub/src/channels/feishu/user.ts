// User identity (03 ※, 08 P9 「范围」): polling groups as me, read receipts, mail and sending as me stay on the lark-cli
// installed on the hub's machine (not in the lockfile), as in core/. Kept behind `Lark` so tests use a fake and a later
// switch to the SDK's withUserAccessToken changes one file. lark-cli keeps its own login under its HOME; its tokens
// never pass through us.
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { home, larkCliEnv, larkHomeEnv } from "../../home.ts";
import { assertLarkAllowed } from "../../import/quiet.ts";

/** runs `lark-cli <args>` and returns stdout; rejects with a message that has no stdin and at most 400 chars of stderr */
export type Lark = (args: string[], stdin?: string, timeoutMs?: number) => Promise<string>;

export interface LarkAuthStatus {
  appId?: string;
  brand?: string;
  botReady: boolean;
  userReady: boolean;
  openId?: string;
  userName?: string;
}

const APP_ID_RE = /^cli_[A-Za-z0-9_]{4,64}$/;
const OPEN_ID_RE = /^ou_[A-Za-z0-9_]{4,64}$/;

/**
 * Append standard macOS/Linux install locations (deduplicated) so GUI-launched Electron apps
 * (Finder's minimal PATH) and Linux servers both reliably resolve `lark-cli`.
 */
export function augmentedPath(base: string | undefined = process.env.PATH, userHome: string = homedir()): string {
  const extras = [
    "/opt/ut/bin",
    "/opt/sbot/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(userHome, ".local", "bin"),
    join(userHome, ".npm-global", "bin"),
    "/usr/bin",
    "/bin",
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of [...(base ? base.split(delimiter) : []), ...extras]) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.join(delimiter);
}

export function larkCli(bin = larkCliEnv() ?? "lark-cli", homeDir?: string): Lark {
  const larkHome = homeDir ?? larkHomeEnv() ?? join(home().root, "lark");
  // a minimal env: lark-cli must not inherit anything secret from the hub's process
  const env = () => ({ PATH: augmentedPath(), HOME: larkHome, LANG: "en_US.UTF-8" });
  return (args, stdin, timeoutMs = 60_000) => new Promise((ok, bad) => {
    assertLarkAllowed(args);   // during `sbot import` only reads run (import/quiet.ts)
    mkdirSync(larkHome, { recursive: true });
    const p = execFile(bin, args, { env: env(), timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          bad(new Error(`主节点未安装 lark-cli（找不到 ${bin}），飞书邮箱与个人身份群轮询暂不可用；请在主节点安装 @larksuite/cli 并以 ut 身份完成 lark-cli auth login`));
        } else {
          bad(new Error(`lark-cli ${args.slice(0, 2).join(" ")} failed: ${String(stderr || err.message).slice(0, 400)}`));
        }
      } else ok(stdout);
    });
    if (stdin !== undefined) p.stdin!.end(stdin);
  });
}

/**
 * Parse `lark-cli auth status` JSON and extract ONLY non-sensitive identity metadata.
 * Never reads, forwards, or logs access/refresh tokens or secrets.
 */
export async function readLarkAuthStatus(lark: Lark): Promise<LarkAuthStatus> {
  try {
    const raw = await lark(["auth", "status"], undefined, 10_000);
    const j = JSON.parse(raw) as Record<string, any>;
    const bot = j?.identities?.bot as Record<string, any> | undefined;
    const u = j?.identities?.user as Record<string, any> | undefined;

    const rawAppId = j?.appId ?? j?.app_id ?? bot?.appId ?? bot?.app_id;
    const appId = typeof rawAppId === "string" && APP_ID_RE.test(rawAppId.trim()) ? rawAppId.trim() : undefined;

    const rawBrand = j?.brand;
    const brand = typeof rawBrand === "string" && rawBrand.trim() ? rawBrand.trim().slice(0, 32) : undefined;

    const botReady = bot?.status === "ready" || bot?.available === true;
    const userReady = u?.status === "ready"
      || (u?.status === "needs_refresh" && (!u.refreshExpiresAt || Date.parse(String(u.refreshExpiresAt)) > Date.now()));

    const rawOpenId = u?.openId ?? u?.open_id;
    const openId = typeof rawOpenId === "string" && OPEN_ID_RE.test(rawOpenId.trim()) ? rawOpenId.trim() : undefined;

    const rawUserName = u?.userName ?? u?.user_name ?? u?.name;
    const userName = typeof rawUserName === "string" && rawUserName.trim() ? rawUserName.trim().slice(0, 100) : undefined;

    return {
      ...(appId ? { appId } : {}),
      ...(brand ? { brand } : {}),
      botReady,
      userReady,
      ...(openId ? { openId } : {}),
      ...(userName ? { userName } : {}),
    };
  } catch {
    return { botReady: false, userReady: false };
  }
}

/** needs_refresh still counts: the next user call refreshes it (core/: treating it as not ready meant nothing ever refreshed) */
export async function userIdentityReady(lark: Lark): Promise<boolean> {
  return (await readLarkAuthStatus(lark)).userReady;
}

/** send markdown as me; only called for an outbox row that carries an approval (approval cards, 底线) */
export async function sendAsUser(lark: Lark, t: { chat_id?: string; msg_id?: string; in_thread?: boolean }, text: string, idem: string): Promise<string | null> {
  const args = t.msg_id
    ? ["im", "+messages-reply", "--message-id", t.msg_id, "--as", "user", "--markdown", "-", "--idempotency-key", idem, "--json", ...(t.in_thread ? ["--reply-in-thread"] : [])]
    : ["im", "+messages-send", "--chat-id", String(t.chat_id), "--as", "user", "--markdown", "-", "--idempotency-key", idem, "--json"];
  const out = await lark(args, text);
  try { const j = JSON.parse(out); return j.message_id ?? j.data?.message_id ?? j.data?.id ?? null; } catch { return null; }
}
