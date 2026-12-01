// How a native Antigravity permission request (ACP `session/request_permission`) is answered (#94, §底3.8).
// 能力优先、分级受控: on a turn I typed, ordinary native work (read, search, edit inside the lane workspace, commands in
// the sandbox, MCP that only reads) runs; risky work asks me on a glance card; the hard red line is refused outright.
// Others' conversations and system turns (timers, approvals, tasks, events) never get native tools — only UnTread's own.
import { isAbsolute, resolve } from "node:path";
import { privacyCol, type Col } from "../turn.ts";
import { commandGuard, hardRedLine } from "../tools/guard.ts";

export type PermissionMode = "controlled" | "strict";
export type Verdict =
  | { act: "allow"; why: string }
  | { act: "ask"; why: string; cls: string }   // cls: what 「本会话允许」 remembers
  | { act: "deny"; why: string };

export interface NativeRequest { title: string; kind: string; rawInput?: unknown; locations?: { path?: string }[] }
export interface PermissionEnv {
  col: Col; lane: string; mode: PermissionMode; workspaceDir: string; sbotHome: string;
  /** the title names one of UnTread's own tools (bridged MCP): the hub's own guards and gates apply there */
  ownTool: boolean;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const commandOf = (r: NativeRequest): string => {
  const ri = (r.rawInput ?? {}) as Record<string, unknown>;
  const c = ri.command ?? ri.cmd ?? ri.CommandLine ?? ri.commandLine;
  return Array.isArray(c) ? c.map(String).join(" ") : str(c) || r.title.replace(/^(?:run|execute)\s*:?\s*/i, "");
};
const pathsOf = (r: NativeRequest, ws: string): string[] => {
  const ri = (r.rawInput ?? {}) as Record<string, unknown>;
  const raw = [...(r.locations ?? []).map((l) => str(l?.path)), str(ri.path), str(ri.file_path), str(ri.filePath),
    str(ri.TargetFile), str(ri.AbsolutePath), str(ri.destination), str(ri.target)].filter(Boolean);
  return [...new Set(raw.map((p) => (isAbsolute(p) ? p : resolve(ws, p))))];
};
const inside = (p: string, ws: string) => p === ws || p.startsWith(ws.replace(/\/$/, "") + "/");

// Commands that delete, escalate, publish or reach past the machine: one card each (本会话允许 remembers the class)
const DANGER: [RegExp, string][] = [
  [/(^|[\s;&|(])sudo\b|\bdoas\b/, "sudo"],
  [/(^|[\s;&|(])(rm|rmdir|unlink|shred|truncate)\s/, "删除"],
  [/\bfind\b[^|;&]*\s-delete\b/, "删除"],
  [/\bgit\s+(push|clean|reset\s+--hard|checkout\s+--\s|branch\s+-D|filter-branch|rebase)\b/, "git 改历史或推送"],
  [/\b(gh|glab)\s+(pr\s+merge|release|repo\s+(delete|create)|api)\b/, "代码托管写操作"],
  [/\b(npm|pnpm|yarn|cargo|twine|gem)\s+publish\b/, "发布"],
  [/\b(chmod|chown|chgrp)\s+(-R|--recursive)\b|\bchown\b/, "改权限"],
  [/\b(mkfs|dd\s+if=|diskutil|fdisk|parted)\b/, "磁盘"],
  [/\b(kill|pkill|killall|reboot|shutdown|halt)\b/, "进程或关机"],
  [/\blaunchctl\s+(?!list|print)\w+|\bsystemctl\s+(?!status|show|is-active|is-enabled|list-units|list-timers)\w+/, "系统服务"],
  [/\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/, "下载即执行"],
  [/\b(curl|wget|http|scp|rsync|ssh|sftp|nc)\b[^|;&]*\s(-X\s*(POST|PUT|DELETE|PATCH)|--data|-d\s|-T\s|--upload|-F\s)|\b(scp|rsync|sftp)\s/, "往外传"],
  [/\b(brew|apt|apt-get|yum|dnf|port)\s+(install|uninstall|remove|upgrade)\b|\bpip3?\s+install\b(?![^|;&]*--target)/, "装卸软件"],
];
// MCP tools from my own customizations: a name that writes outward asks; reading ones run
const MCP_WRITE = /(^|[_\-.:\s])(send|post|reply|comment|create|update|delete|remove|write|edit|patch|put|insert|upload|publish|push|merge|move|archive|invite|transfer|pay|share|set|approve|close|book|schedule)/i;
const MCP_TITLE = /^(?:run\s+)?mcp\s+tool\s+([\w:.-]+)|^mcp_([\w.-]+)/i;

/** Outside the workspace: an absolute or home path written to by a redirect, tee, cp/mv/ln/install destination. */
function writesOutside(cmd: string, ws: string): boolean {
  const targets: string[] = [];
  for (const m of cmd.matchAll(/(?:^|[^&\d])>>?\s*("?)([^\s;&|"]+)\1/g)) targets.push(m[2]!);
  for (const m of cmd.matchAll(/\btee\s+(?:-a\s+)?([^\s;&|]+)/g)) targets.push(m[1]!);
  for (const m of cmd.matchAll(/\b(?:cp|mv|ln|install)\s+(?:-\w+\s+)*[^;&|]*?\s([^\s;&|]+)\s*(?:$|[;&|])/g)) targets.push(m[1]!);
  return targets.some((t) => t !== "/dev/null" && !/^\/dev\/(stdout|stderr|fd\/)/.test(t)
    && (t.startsWith("~") || t.includes("..") || (isAbsolute(t) && !inside(t, ws) && !inside(t, "/tmp") && !inside(t, "/private/tmp"))));
}

/**
 * The guards UnTread's own tools pass (tools/guard.ts), applied to what a native request names. The lane workspace
 * lives under the home (pi/agy-lanes/…), so it is masked before the state layer looks; the hard red line sees it all.
 */
function guardNative(r: NativeRequest, env: PermissionEnv, paths: string[]): string | undefined {
  const all = [r.title, JSON.stringify(r.rawInput ?? ""), ...paths].join("\n");
  const hard = hardRedLine(all, { sbotHome: env.sbotHome });
  if (hard) return hard;
  const mask = (s: string) => s.split(env.workspaceDir).join("<workspace>");
  const ownerRead = privacyCol(env.col, env.lane) === "typed";
  const g = { sbotHome: env.sbotHome, ownerRead };
  const reading = ["read", "search", "fetch", "think"].includes(r.kind);
  if (r.kind === "execute") return commandGuard(mask(commandOf(r)), { ...g, access: "cmd" });
  for (const p of paths) {
    const why = commandGuard(mask(p), { ...g, access: reading ? "read" : "write" });
    if (why) return why;
  }
  return commandGuard(mask(r.title), { ...g, access: reading ? "read" : "write" });
}

export function classifyNative(r: NativeRequest, env: PermissionEnv): Verdict {
  const owner = env.col === "typed";
  // UnTread's own tools: callTool's column, guards and L2 gate decide (send → card, always)
  if (env.ownTool) return { act: "allow", why: "UnTread 工具" };
  // red line 3/4: others' conversations and system turns get no native tools at all
  if (!owner) return { act: "deny", why: "只有我亲手发的一轮能用原生工具" };
  const ws = env.workspaceDir;
  const paths = pathsOf(r, ws);
  const guard = guardNative(r, env, paths);
  if (guard) return { act: "deny", why: guard };
  const kind = r.kind;
  const mcp = MCP_TITLE.exec(r.title.trim());
  const mcpName = mcp ? (mcp[1] ?? mcp[2] ?? "") : "";
  const reading = kind === "read" || kind === "search" || kind === "fetch" || kind === "think";
  if (env.mode === "strict") {
    // the pre-#94 rule: read-only native inspection and the kb MCP, nothing else
    return reading || /^kb_|^untread-kb/i.test(mcpName) ? { act: "allow", why: "只读" } : { act: "deny", why: "严格模式只放行只读原生工具" };
  }
  const full = `${r.title}\n${JSON.stringify(r.rawInput ?? "")}`;
  if (/bypass[\s_-]*sandbox/i.test(full)) return { act: "ask", why: "要越出沙箱运行", cls: "bypass_sandbox" };
  if (reading) return { act: "allow", why: "只读" };
  if (kind === "delete") return { act: "ask", why: "删除文件", cls: "delete" };
  if (kind === "execute") {
    const cmd = commandOf(r);
    const hit = DANGER.find(([re]) => re.test(cmd));
    if (hit) return { act: "ask", why: `危险命令（${hit[1]}）`, cls: `exec:${hit[1]}` };
    if (writesOutside(cmd, ws)) return { act: "ask", why: "命令写到工作区外", cls: "exec:outside" };
    return { act: "allow", why: "沙箱内命令" };
  }
  if (kind === "edit" || kind === "move") {
    if (!paths.length) return { act: "ask", why: "改文件但没说改哪", cls: "edit:unknown" };
    const out = paths.filter((p) => !inside(p, ws));
    return out.length ? { act: "ask", why: `写到工作区外（${out[0]}）`, cls: "edit:outside" } : { act: "allow", why: "工作区内改动" };
  }
  if (mcpName) {
    return MCP_WRITE.test(mcpName.replace(/^[\w-]+?__/, "")) ? { act: "ask", why: `MCP 往外写（${mcpName}）`, cls: `mcp:${mcpName}` } : { act: "allow", why: "MCP 只读" };
  }
  // switch_mode (could leave the agent's permission mode) and anything unknown: ask
  return { act: "ask", why: `没见过的操作（${kind || "unknown"}）`, cls: `other:${kind || "unknown"}` };
}

/** The glance card's three choices (#94). allow_always is never forwarded to agy: 本会话允许 lives in the runner. */
export const NATIVE_OPTIONS = [
  { id: "allow_once", label: "允许本次", kind: "allow_once" },
  { id: "allow_session", label: "本会话允许", kind: "allow_always" },
  { id: "reject", label: "拒绝", kind: "reject_once" },
];
