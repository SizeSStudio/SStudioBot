// Two guards, each in exactly one place (03 tools). selfGuard: who may read self/ whole (R1, §读5.1) — it lives in
// memory/self-guard.ts with the rest of R1 and is re-exported here. commandGuard: where bash and file tools may not
// go (soft boundary, §底3.8) — it looks at where, never at what is written.
import { homedir } from "node:os";

export { relToAgentHome, selfGuard } from "../memory/self-guard.ts";

export interface GuardEnv { sbotHome: string; extraDenied?: string[] }

/**
 * Refuse a command or path that reaches the hub's own state: $SBOT_HOME's db/, config/, keys/, secrets.env and
 * agent-home/ files, any process's environ, /run/sbot, and channel CLIs' credential dirs (same idea as the old
 * coreGuard). Matching is on text, so `cat $SBOT_HOME/secrets.env` and the expanded path are both caught.
 */
export function commandGuard(text: string, env: GuardEnv): string | undefined {
  const t = text.replace(/\\/g, "/");
  const home = env.sbotHome.replace(/\\/g, "/").replace(/\/$/, "");
  const userHome = homedir().replace(/\\/g, "/");
  const deny: [RegExp | string, string][] = [
    [/\$\{?(?:UT|SBOT)_HOME\}?/, "$UT_HOME / $SBOT_HOME"],
    [/\$\{?(?:UT|SBOT)_SECRETS\}?/, "$UT_SECRETS / $SBOT_SECRETS"],
    [/\$\{?(?:UT|SBOT)_[A-Z0-9_]+\}?/, "$UT_* / $SBOT_*"],
    [/secrets\.env\b/, "secrets.env"],
    [/\/proc\/[^/\s]+\/environ\b/, "/proc/*/environ"],
    [/\/run\/(?:ut|sbot)(\/|\b)/, "/run/ut or /run/sbot"],
    [/\/srv\/data\/(?:ut|sbot)-hub(\/|\b)/, "/srv/data/ut-hub or /srv/data/sbot-hub"],
    [/\.lark-cli\b|\.config\/lark|\.feishu\b/, "渠道 CLI 的凭证目录"],
  ];
  for (const sub of ["db", "config", "keys", "agent-home", "run", "blobs", "backup-staging"]) deny.push([`${home}/${sub}`, `$SBOT_HOME/${sub}`]);
  if (home) deny.push([new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?(\\s|$|["'])`), "$SBOT_HOME"]);
  for (const d of env.extraDenied ?? []) deny.push([d.replace("~", userHome), d]);
  for (const [pat, name] of deny) {
    const hit = typeof pat === "string" ? t.includes(pat) : pat.test(t);
    if (hit) return `拒绝：这条命令或路径碰到了 ${name}（主自己的数据、密钥和凭证不给工具碰，§底3.8）。换个不碰它的做法。`;
  }
  return undefined;
}
