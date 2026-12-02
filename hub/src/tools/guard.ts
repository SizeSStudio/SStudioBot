// Two guards, each in exactly one place (03 tools). selfGuard: who may read self/ whole (R1, §读5.1) — it lives in
// memory/self-guard.ts with the rest of R1 and is re-exported here. commandGuard: where bash and file tools may not
// go (soft boundary, §底3.8) — it looks at where, never at what is written.
//
// commandGuard has two layers (#94, §底3.8):
//   硬红线 (hardRedLine) — secrets.env, keys/, the admin socket / run dirs, any process's environ, channel CLI
//     credentials and secret-looking $UT_* / $SBOT_* variables. Refused for everyone, read or write, path or command.
//   状态层 — the rest of the hub's own state ($UT_HOME's config/, db/, logs, agent-home/, …, the home itself and the
//     non-secret $UT_* variables). Refused by default; a turn I typed in a private place (`ownerRead`) may READ it to
//     troubleshoot: a read path, or a command made only of read-only programs. Writes stay refused.
import { homedir } from "node:os";

export { relToAgentHome, selfGuard } from "../memory/self-guard.ts";

export interface GuardEnv {
  sbotHome: string;
  extraDenied?: string[];
  /** a turn I typed in a private place (registry: privacyCol === "typed"): the state layer may be read */
  ownerRead?: boolean;
  /** what the text is: a path read, a path written, or a command (default — judged by isReadOnlyCommand) */
  access?: "read" | "write" | "cmd";
  /** the directory a command runs in; matched like the command, never judged as a program */
  cwd?: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const norm = (s: string) => s.replace(/\\/g, "/");
const homeOf = (env: { sbotHome: string }) => norm(env.sbotHome).replace(/\/$/, "");
const textOf = (text: string, env: GuardEnv) => norm(env.cwd ? `${text}\n${env.cwd}` : text);

const refusal = (name: string) => `拒绝：这条命令或路径碰到了 ${name}（密钥和凭证谁都不给碰，§底3.8 硬红线）。换个不碰它的做法。`;

/**
 * 硬红线: never readable, writable or reachable by a command, whoever asks — owner turns, tasks, native agy tools.
 * Matching is on text (fail closed): the name in a quoted argument counts too.
 */
export function hardRedLine(text: string, env: { sbotHome: string }): string | undefined {
  const t = norm(text);
  const home = homeOf(env);
  const hard: [RegExp | string, string][] = [
    [/secrets\.env\b/, "secrets.env"],
    [/\$\{?(?:UT|SBOT)_SECRETS\}?/, "$UT_SECRETS / $SBOT_SECRETS"],
    // a variable whose name says it holds a secret; $UT_HOME and friends are the state layer below
    [/\$\{?(?:UT|SBOT)_[A-Z0-9_]*(?:TOKEN|SECRET|PASS|CRED|_KEY)[A-Z0-9_]*\}?/, "带密钥的 $UT_* / $SBOT_* 变量"],
    [/\/proc\/[^/\s]+\/environ\b/, "/proc/*/environ"],
    [/\/run\/(?:ut|sbot)(\/|\b)/, "/run/ut or /run/sbot"],
    // 仅匹配本地隐藏凭证目录路径（如 ~/.lark-cli/、~/.feishu/、~/.config/lark、/Users/x/.feishu），
    // 绝不误杀 *.feishu.cn 网址或运行本机已登录 CLI（如 lark-cli docs +fetch）
    [/(?:^|[\s"'`=:(/])(?:\.lark-cli|\.feishu|\.config\/lark(?:-[a-z0-9]+)?)(?=[/\s"'`),;|&*?]|$)/, "渠道 CLI 的凭证目录"],
    // keys/ and run/ (hub-admin.sock answers as `cli`, which may decide cards) under the home, however it is spelled
    [/\$\{?(?:UT|SBOT)_HOME\}?\/(?:keys|run)\b/, "$UT_HOME/keys 或 run/"],
    [/\/srv\/data\/(?:ut|sbot)-hub\/(?:keys|run)\b/, "hub 的 keys/ 或 run/"],
  ];
  if (home) for (const sub of ["keys", "run"]) hard.push([new RegExp(`${esc(home)}/${sub}(?:/|\\b|$)`), `$UT_HOME/${sub}`]);
  for (const [pat, name] of hard) {
    const hit = typeof pat === "string" ? t.includes(pat) : pat.test(t);
    if (hit) return refusal(name);
  }
  return undefined;
}

// Programs that only read. A segment's first word must be one of these (after VAR=x assignments); a few need a check
// on their arguments too (READONLY_ARGS). Anything else — including any write, redirect or command substitution —
// makes the command not read-only.
const READONLY = new Set([
  "cat", "ls", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "wc", "stat", "file", "du", "df", "tree",
  "jq", "yq", "sort", "uniq", "cut", "tr", "nl", "column", "diff", "cmp", "echo", "printf", "pwd", "whoami", "id", "date",
  "uname", "which", "type", "ps", "readlink", "realpath", "basename", "dirname", "md5sum", "shasum", "sha256sum", "xxd",
  "hexdump", "od", "strings", "true", "test", "journalctl", "sed", "find", "git", "sqlite3", "launchctl", "systemctl",
]);
const READONLY_ARGS: Record<string, (rest: string) => boolean> = {
  sed: (r) => !/(^|\s)(-i|--in-place)/.test(r) && !/\bw\s/.test(r),
  find: (r) => !/-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b/.test(r),
  git: (r) => /^(status|log|diff|show|branch|remote|rev-parse|ls-files|blame|describe|config\s+--get)\b/.test(r.trim()),
  sqlite3: (r) => /(^|\s)-readonly\b/.test(r),
  launchctl: (r) => /^(list|print)\b/.test(r.trim()),
  systemctl: (r) => /^(status|show|is-active|is-enabled|list-units|list-timers)\b/.test(r.trim()),
  journalctl: (r) => !/--(rotate|vacuum|flush)/.test(r),
};

/** A command made only of read-only programs: no writes, no redirects into files, no command substitution. */
export function isReadOnlyCommand(cmd: string): boolean {
  if (/`|\$\(|<\(|>\(/.test(cmd)) return false;
  // a redirect into a file writes; fd duplication (2>&1) and /dev/null don't
  const noSafe = cmd.replace(/\d*>&\d+/g, "").replace(/\d*>>?\s*\/dev\/null/g, "");
  if (/>/.test(noSafe)) return false;
  for (const seg of noSafe.split(/\|\||&&|[|;\n&]/)) {
    const words = seg.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words.shift();
    if (!words.length) continue;
    const bin = words[0]!.replace(/^.*\//, "");
    if (!READONLY.has(bin)) return false;
    const check = READONLY_ARGS[bin];
    if (check && !check(words.slice(1).join(" "))) return false;
  }
  return true;
}

/**
 * Refuse a command or path that reaches the hub's own state (same idea as the old coreGuard). Matching is on text, so
 * `cat $SBOT_HOME/config/x` and the expanded path are both caught. See the file header for the two layers.
 */
export function commandGuard(text: string, env: GuardEnv): string | undefined {
  const t = textOf(text, env);
  const hard = hardRedLine(t, env);
  if (hard) return hard;
  const home = homeOf(env);
  const userHome = homedir().replace(/\\/g, "/");
  const state: [RegExp | string, string][] = [
    [/\$\{?(?:UT|SBOT)_[A-Z0-9_]+\}?/, "$UT_* / $SBOT_*（含 $UT_HOME）"],
    [/\/srv\/data\/(?:ut|sbot)-hub(\/|\b)/, "/srv/data/ut-hub or /srv/data/sbot-hub"],
  ];
  for (const sub of ["db", "config", "agent-home", "blobs", "backup-staging"]) state.push([`${home}/${sub}`, `$SBOT_HOME/${sub}`]);
  if (home) state.push([new RegExp(`${esc(home)}(?:/|\\s|$|["'])`), "$SBOT_HOME"]);
  const hit = state.find(([pat]) => (typeof pat === "string" ? t.includes(pat) : pat.test(t)));
  for (const d of env.extraDenied ?? []) if (t.includes(d.replace("~", userHome))) return `拒绝：这条命令或路径碰到了 ${d}（§底3.8）。换个不碰它的做法。`;
  if (!hit) return undefined;
  const name = hit[1];
  const deny = `拒绝：这条命令或路径碰到了 ${name}（主自己的数据不给工具改；只读排查只在我亲手发、而且在私聊或客户端的那一轮，§底3.8）。换个不碰它的做法。`;
  if (!env.ownerRead) return deny;
  const access = env.access ?? "cmd";
  if (access === "write") return deny;
  if (access === "read") return undefined;
  if (!isReadOnlyCommand(text)) return `${deny}（这条命令不是纯只读的：只用 cat/ls/grep/tail/sqlite3 -readonly 这类，不带重定向和写操作。）`;
  // a read-only command near the home must not sweep into keys/ or secrets.env by a glob, a recursion, `..` or a cd.
  // Quoted text isn't globbed by the shell (`count(*)` in SQL), so only the glob check skips it.
  const unquoted = norm(text).replace(/'[^']*'|"[^"]*"/g, "''");
  if (/[*?]|\[[^\]]*\]/.test(unquoted)
    || /\.\.|\b(keys|run)\b|(^|[\s;&|])(cd|pushd)\s|\s(?!-readonly\b)-[a-zA-Z]*[rR][a-zA-Z]*\b|--recursive|(^|[\s;&|])(find|tree|du|rg)\s/.test(norm(text))) {
    return `拒绝：只读排查 UnTread 自己的目录时，要点名具体文件或子目录，不用通配、递归、..、cd，也不碰 keys/ run/（免得扫到密钥，§底3.8）。`;
  }
  return undefined;
}
