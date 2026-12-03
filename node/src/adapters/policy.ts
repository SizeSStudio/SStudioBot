// A worker session's permission policy (#94 C, §办3.3). Two of them:
//   strict          — every request the agent makes comes to me as a card (the behaviour before #94)
//   workspace-auto  — work inside the task's directory runs on its own: reads, edits under cwd, ordinary commands,
//                     MCP tools that only read. Deleting, sudo, git push / history rewrites, publishing, sending things
//                     off the machine, writing outside cwd and anything unknown still come to me.
// Every card offers 允许本次 / 本任务允许同类 / 拒绝. 本任务允许同类 is remembered by this session only (one task
// attempt): it never reaches the agent as its own "always" rule, which would outlive the task.
import { isAbsolute, resolve } from "node:path";
import { isReject, type Answer, type Channel, type PermissionOption } from "./types.ts";

export type WorkerPermission = "strict" | "workspace-auto";
export const WORKER_PERMISSIONS: readonly WorkerPermission[] = ["strict", "workspace-auto"];

/** What the agent wants, in the shape every adapter can fill in. */
export interface WorkerAsk {
  tool: "read" | "edit" | "command" | "mcp" | "other";
  command?: string;
  paths?: string[];
  /** an MCP tool's or the agent's own tool's name */
  name?: string;
}

export const TASK_OPTIONS: PermissionOption[] = [
  { id: "allow_once", label: "允许本次", kind: "allow_once" },
  { id: "allow_task", label: "本任务允许同类", kind: "allow_task" },
  { id: "reject_once", label: "拒绝", kind: "reject_once" },
];

const DANGER: [RegExp, string][] = [
  [/(^|[\s;&|(])(sudo|doas|su)\s/, "sudo"],
  [/(^|[\s;&|(])(rm|rmdir|unlink|shred|truncate)\s|\bfind\b[^|;&]*\s-delete\b/, "删除"],
  [/\bgit\s+(push|clean|reset\s+--hard|branch\s+-D|filter-branch|rebase|tag\s+-d)\b/, "git 推送或改历史"],
  [/\b(gh|glab)\s+(pr\s+merge|release|repo\s+(delete|create)|api)\b/, "代码托管写操作"],
  [/\b(npm|pnpm|yarn|cargo|twine|gem)\s+publish\b/, "发布"],
  [/\b(chmod|chown|chgrp)\s+(-R|--recursive)\b|\bchown\b/, "改权限"],
  [/\b(mkfs|diskutil|fdisk|parted)\b|\bdd\s+if=/, "磁盘"],
  [/\b(kill|pkill|killall|reboot|shutdown|halt)\b/, "进程或关机"],
  [/\blaunchctl\s+(?!list|print)\w+|\bsystemctl\s+(?!status|show|is-active|is-enabled|list-units|list-timers)\w+/, "系统服务"],
  [/\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/, "下载即执行"],
  [/\b(scp|rsync|sftp|ssh)\s|\b(curl|wget|http)\b[^|;&]*\s(-X\s*(POST|PUT|DELETE|PATCH)|--data|-d\s|-T\s|--upload|-F\s)/, "往外传"],
  [/\b(brew|apt|apt-get|yum|dnf|port)\s+(install|uninstall|remove|upgrade)\b|\b(npm|pnpm|yarn)\s+(i|install|add)\s+-g\b/, "装卸全局软件"],
  [/secrets\.env|\/proc\/[^/\s]+\/environ|(?:^|[\s"'`=:(/])(?:\.lark-cli|\.feishu|\.config\/lark(?:-[a-z0-9]+)?)(?=[/\s"'`),;|&*?]|$)|\.ssh\/|\.aws\/|\.config\/gh\b/, "密钥和凭证"],
];
const MCP_WRITE = /(^|[_\-.:\s])(send|post|reply|comment|create|update|delete|remove|write|edit|patch|put|insert|upload|publish|push|merge|move|archive|invite|transfer|pay|share|set|approve|close)/i;

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.replace(/\/$/, "") + "/");

export interface TaskPolicyOpts {
  reviewPatterns?: readonly string[];
  writeCapableMcp?: ReadonlySet<string>;
}

export class TaskPolicy {
  readonly mode: WorkerPermission;
  readonly cwd: string;
  readonly #allowed = new Set<string>();
  readonly #reviewPatterns: readonly string[];
  readonly #writeCapableMcp: ReadonlySet<string> | undefined;

  constructor(mode: WorkerPermission | undefined, cwd: string, opts: TaskPolicyOpts = {}) {
    this.mode = mode === "workspace-auto" ? "workspace-auto" : "strict";
    this.cwd = resolve(cwd);
    this.#reviewPatterns = (opts.reviewPatterns ?? []).map((p) => p.trim()).filter(Boolean);
    this.#writeCapableMcp = opts.writeCapableMcp;
  }

  #matchReview(r: WorkerAsk): string | undefined {
    if (!this.#reviewPatterns.length) return undefined;
    const haystack = [r.tool, r.name ?? "", r.command ?? "", ...(r.paths ?? [])].join("\n");
    for (const p of this.#reviewPatterns) {
      let hit = false;
      try {
        const m = /^\/(.+)\/([gimsuy]*)$/.exec(p);
        const re = m ? new RegExp(m[1]!, m[2] || "i") : new RegExp(p, "i");
        hit = re.test(haystack);
      } catch {
        hit = haystack.toLowerCase().includes(p.toLowerCase());
      }
      if (hit) return p;
    }
    return undefined;
  }

  #isWriteCapableMcp(name: string | undefined): boolean {
    if (!name || !this.#writeCapableMcp?.size) return false;
    const low = name.toLowerCase();
    for (const id of this.#writeCapableMcp) {
      const lid = id.toLowerCase();
      if (low === lid || low.startsWith(`${lid}__`) || low.startsWith(`${lid}:`) || low.startsWith(`${lid}_`)) return true;
    }
    return false;
  }

  #out(p: string) { return p.startsWith("~") || !inside(isAbsolute(p) ? resolve(p) : resolve(this.cwd, p), this.cwd); }

  /** Writes outside cwd by a redirect, tee, or a cp/mv/ln/install destination. */
  #writesOutside(cmd: string) {
    const t: string[] = [];
    for (const m of cmd.matchAll(/(?:^|[^&\d])>>?\s*("?)([^\s;&|"]+)\1/g)) t.push(m[2]!);
    for (const m of cmd.matchAll(/\btee\s+(?:-a\s+)?([^\s;&|]+)/g)) t.push(m[1]!);
    for (const m of cmd.matchAll(/\b(?:cp|mv|ln|install)\s+(?:-\w+\s+)*[^;&|]*?\s([^\s;&|]+)\s*(?:$|[;&|])/g)) t.push(m[1]!);
    return t.some((x) => x !== "/dev/null" && !/^\/dev\/(stdout|stderr|fd\/)/.test(x) && (x.includes("..") || this.#out(x)));
  }

  /** The class 本任务允许同类 remembers: a risk, not one exact command. */
  classOf(r: WorkerAsk): string {
    const rev = this.#matchReview(r);
    if (rev) return `review:${rev}`;
    if (r.tool === "command") {
      const cmd = r.command ?? "";
      const hit = DANGER.find(([re]) => re.test(cmd));
      if (hit) return `command:${hit[1]}`;
      if (this.#writesOutside(cmd)) return "command:outside";
      return `command:${(cmd.trim().split(/\s+/)[0] ?? "").replace(/^.*\//, "")}`;
    }
    if (r.tool === "edit") return (r.paths ?? []).some((p) => this.#out(p)) || !(r.paths ?? []).length ? "edit:outside" : "edit:cwd";
    if (r.tool === "mcp") return `mcp:${r.name ?? ""}`;
    return `${r.tool}:${r.name ?? ""}`;
  }

  /** workspace-auto: runs without a card. Credentials and explicit review_patterns are never auto, in any mode. */
  auto(r: WorkerAsk): boolean {
    if (this.mode !== "workspace-auto") return false;
    if (this.#matchReview(r)) return false;
    const all = `${r.command ?? ""} ${(r.paths ?? []).join(" ")}`;
    if (/secrets\.env|\/proc\/[^/\s]+\/environ|(?:^|[\s"'`=:(/])(?:\.lark-cli|\.feishu|\.config\/lark(?:-[a-z0-9]+)?)(?=[/\s"'`),;|&*?]|$)|\.ssh\/|\.aws\//.test(all)) return false;
    if (r.tool === "read") return true;
    if (r.tool === "edit") return !!r.paths?.length && r.paths.every((p) => !p.includes("..") && !this.#out(p));
    if (r.tool === "command") {
      const cmd = r.command ?? "";
      return !!cmd.trim() && !DANGER.some(([re]) => re.test(cmd)) && !this.#writesOutside(cmd);
    }
    if (r.tool === "mcp") return !!r.name && !this.#isWriteCapableMcp(r.name) && !MCP_WRITE.test(r.name);
    return false;
  }

  /**
   * Allow without asking (auto, or a class I allowed for this task), else ask me with the three choices.
   * `autoOk: false` — the agent's own sandbox already ran the ordinary work and this is an escalation (Codex on-request):
   * only 本任务允许同类 can skip the card. true = allowed.
   */
  async decide(ch: Channel, r: WorkerAsk, req: { title: string; detail: unknown }, autoOk = true): Promise<{ allow: boolean; answer?: Answer }> {
    const cls = this.classOf(r);
    if (/^command:密钥和凭证$/.test(cls)) {
      // still a card (the hub has the last word), but never remembered or auto-allowed
      const answer = await ch.request("permission", { ...req, options: TASK_OPTIONS.filter((o) => o.id !== "allow_task") });
      return { allow: !isReject(answer, TASK_OPTIONS), answer };
    }
    if ((autoOk && this.auto(r)) || this.#allowed.has(cls)) return { allow: true };
    const answer = await ch.request("permission", { ...req, options: TASK_OPTIONS });
    const allow = !isReject(answer, TASK_OPTIONS);
    if (allow && answer.option_id === "allow_task") this.#allowed.add(cls);
    return { allow, answer };
  }
}
