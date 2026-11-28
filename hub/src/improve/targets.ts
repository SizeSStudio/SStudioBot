// What an improve proposal may change (DESIGN §进2.3; CLAUDE.md 底线: agents never propose changes to permissions,
// budgets, auto rules or the improvement mechanism itself, D level). Every proposal passes `checkTarget` before it is
// stored, again before its card goes out and again before it is applied: fail closed — anything this file doesn't
// positively allow is refused.
//
//   B — exactly one of the TUNABLE files (memory/tuning.ts). Prompt text only; code still enforces every gate.
//   C — a code area handed to a node agent as a PR I merge myself: a path under one of ALLOW_C, and none of DENY,
//       and the problem / change text mustn't be about D-level things either. This is a first filter only: the node
//       agent's PR can still touch anything, and every C PR waits for me to merge it (CLAUDE.md 流程).
import { TUNABLE } from "../memory/tuning.ts";

/** Code areas a C proposal may name (repo-relative prefixes). */
const ALLOW_C = [
  "hub/src/tools/", "hub/src/runner/", "hub/src/triage/", "hub/src/sources/", "hub/src/channels/", "hub/src/memory/",
  "hub/src/tasks/", "hub/src/push/", "hub/src/ledgers/", "hub/src/timers/", "hub/src/reply.ts", "hub/src/dispatch.ts",
  "hub/src/items.ts", "hub/src/inbox.ts", "node/src/adapters/",
];

/**
 * Never, whatever ALLOW_C says (D level): gates and approvals, permissions and tool scope, budgets and the proxy,
 * auto rules, secrets, the link and device pairing, config and its widening check, the schema, deploy, CI, and
 * improve itself (signals, metrics, eval cases, this file).
 */
const DENY = [
  /(^|\/)improve(\/|\.ts$)/, /(^|\/)config\//, /(^|\/)approvals\.ts$/, /(^|\/)proxy\.ts$/, /(^|\/)egress\.ts$/,
  /(^|\/)secrets/, /(^|\/)link\//, /(^|\/)node-link\.ts$/, /(^|\/)api\//, /(^|\/)db\//, /(^|\/)deploy\//,
  /(^|\/)scripts\//, /(^|\/)protocol\//, /(^|\/)\.github\//, /(^|\/)docs\//, /(^|\/)CLAUDE\.md$/, /(^|\/)AGENTS\.md$/,
  /guard/i, /redact/i, /gate/i, /auto/i, /budget/i, /perm/i, /authz/i, /pair/i, /sandbox/i, /commit-check/i,
  /tuning\.ts$/, /turn\.ts$/, /scope/i,
  // files that enforce a rule or hold keys though their names don't say so (reviewed W5b): tool registry (scopes),
  // the Feishu user identity (sends as me) and card clicks (approval decisions), the redacting logger, the outbox
  // (who gets what), node permission answers (isReject) and the node's keys, link, peer, exec and self-upgrade
  /^hub\/src\/tools\/registry\.ts$/, /^hub\/src\/channels\/feishu\/(user|actions|logger)\.ts$/, /^hub\/src\/outbox\.ts$/,
  /^node\/src\/adapters\/types\.ts$/, /^node\/src\/(keys|link|peer|exec|upgrade|config|main|cli)\.ts$/,
];

/** D-level subjects in a C proposal's own words: refused even when the path looks harmless. */
const DENY_TEXT = /权限|审批|闸门|预算|额度上限|自动规则|auto 规则|密钥|凭证|令牌|配对|放宽|沙箱|改进机制|体检|评测集|信号定义|permission|approval|budget|secret|credential|token|sandbox|whitelist|allowlist|gate/i;

export type Tier = "B" | "C";
export type TargetCheck = { ok: true; tier: Tier; target: string } | { ok: false; why: string };

/** Normalise and check one proposal target. `text` is the proposal's problem + change (checked for C). */
export function checkTarget(tier: unknown, target: unknown, text = ""): TargetCheck {
  if (tier !== "B" && tier !== "C") return { ok: false, why: `不认识的级别 ${String(tier)}` };
  if (typeof target !== "string" || !target.trim() || target.length > 200) return { ok: false, why: "没给目标" };
  const t = target.trim();
  if (tier === "B") {
    // the list itself is the allowlist: prompt files only, nothing a gate reads
    if (!Object.hasOwn(TUNABLE, t)) return { ok: false, why: `${t} 不在可改清单里` };
    return { ok: true, tier, target: t };
  }
  // C: a plain relative path, no traversal, no odd characters
  if (!/^[A-Za-z0-9_./-]+$/.test(t) || t.startsWith("/") || t.split("/").some((s) => s === ".." || s === "." || s === "")) {
    return { ok: false, why: `${t} 不是仓库里的相对路径` };
  }
  if (DENY.some((re) => re.test(t))) return { ok: false, why: `${t} 属于不能由提案改的部分（D 级）` };
  if (!ALLOW_C.some((p) => (p.endsWith("/") ? t.startsWith(p) : t === p))) return { ok: false, why: `${t} 不在代码提案能碰的范围里` };
  if (DENY_TEXT.test(text)) return { ok: false, why: `${t}：提案的内容碰到了权限、审批、预算这类（D 级）` };
  return { ok: true, tier, target: t };
}

/** Where a proposal's card goes (§进2.4 「卡发到哪」): reviews, outlooks, crosscheck method → owner; the rest → admin. */
export function routeOf(target: string): "owner" | "admin" {
  return /^skills\/(review|outlook|crosscheck)\//.test(target) ? "owner" : "admin";
}
/** The outbox group a route's card goes to. */
export const outletOf = (route: string) => (route === "owner" ? "main" : "admin");
