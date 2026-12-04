// Official Antigravity ACP Runner (`agy acp --stdio`) for UnTread's Main Agent.
// Complies strictly with Google Antigravity Terms: runs the unmodified `agy` binary via its official ACP
// JSON-RPC interface, injects UnTread persona via isolated per-lane AGENTS.md, and bridges Hub's registry
// tools through a local per-lane stdio MCP shim (all privacy guards & L2 approval gates stay enforced in Hub).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { AcpRpcClient, buildAgyChildEnv, isOwnAcpToolTitle } from "../../../executors/acp-wire.ts";
import { normalizePlanSteps } from "../../../protocol/plan.ts";
import { harnessConf, type HarnessConf, type ThoughtLevel, type Tier } from "../config/load.ts";
import { log } from "../log.ts";
import { StreamRedactor } from "../tools/redact.ts";
import { callTool, type ToolCtx, type ToolDef } from "../tools/registry.ts";
import { onCardClosed, submitApproval, voidCard } from "../approvals.ts";
import { classifyNative, NATIVE_OPTIONS, recordNativePermissionTrace, type PermissionMode } from "./agy-permission.ts";
import { compileMcpForAgy, mcpSignature, recordMcpInjectTrace, toAcpMcpServers, type CompiledMcpBundle } from "./mcp-inject.ts";
import { recordTrace } from "../audit/traces.ts";
import type { RunAttachment, RunOpts, RunResult, Runner } from "./types.ts";

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const TEXT_MIMES = new Set([
  "text/plain", "text/markdown", "text/csv", "text/html", "text/css",
  "text/javascript", "text/typescript", "text/yaml", "text/x-yaml",
  "application/json", "application/xml", "application/x-yaml", "application/yaml",
]);

export type AcpPromptBlock =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: string; data: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; text?: string; blob?: string } };

/**
 * Convert a user turn + optional multimodal attachments into ACP `session/prompt` blocks:
 * - Images (`image/png|jpeg|webp|gif`) → native ACP `{ type: "image", mimeType, data }`
 * - Text/code/markdown/json/csv/yaml → ACP embeddedContext `{ type: "resource", resource: { uri, mimeType, text } }`
 * - Binary docs (e.g. PDF) → saved safely inside lane workspace `attachments/` + `{ type: "resource", resource: { uri, mimeType, blob } }`
 */
export function buildAcpPromptBlocks(
  input: string,
  attachments: readonly RunAttachment[] | undefined,
  workspaceDir: string,
): AcpPromptBlock[] {
  const blocks: AcpPromptBlock[] = [{ type: "text", text: input }];
  if (!attachments || attachments.length === 0) return blocks;
  const attDir = join(workspaceDir, "attachments");
  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i]!;
    const mime = att.mime.toLowerCase().split(";")[0]!.trim();
    const safeName =
      att.name
        .replace(/\.{2,}/g, "_")
        .replace(/[^A-Za-z0-9._\-\u4e00-\u9fff]+/g, "_")
        .replace(/^[._-]+/, "")
        .slice(0, 80) || `file_${i + 1}`;
    if (IMAGE_MIMES.has(mime)) {
      blocks.push({ type: "image", mimeType: mime, data: att.data.toString("base64") });
      continue;
    }
    mkdirSync(attDir, { recursive: true, mode: 0o700 });
    const filePath = join(attDir, `${Date.now().toString(36)}-${i}-${safeName}`);
    writeFileSync(filePath, att.data, { mode: 0o600 });
    const uri = `file://${filePath}`;
    if (TEXT_MIMES.has(mime) || mime.startsWith("text/")) {
      blocks.push({
        type: "resource",
        resource: { uri, mimeType: mime, text: att.data.toString("utf8").slice(0, 64_000) },
      });
    } else {
      blocks.push({
        type: "resource",
        resource: { uri, mimeType: mime, blob: att.data.toString("base64") },
      });
    }
  }
  return blocks;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const MCP_SHIM = join(HERE, "mcp-shim.ts");
const SESSION_PREFIX = "agy:";
const IDLE_RELEASE_MS = 15 * 60_000;

/**
 * Determine whether a tool call title + optional ACP `_meta` belongs to UnTread's own bridged MCP.
 * Delegates to shared `isOwnAcpToolTitle` (#145 / ARCH-08): any external server prefix or non-own
 * `_meta.serverName` returns false immediately and never falls through to bare tool-name matching.
 */
export function isOwnHubToolTitle(
  title: string,
  turn: Pick<ActiveTurn, "tools"> | null,
  meta?: Record<string, unknown> | null,
): boolean {
  const ownTools = turn ? new Set(turn.tools.map((t) => t.name)) : null;
  return isOwnAcpToolTitle(meta ? { _meta: meta } : null, title, {
    ownTools,
    allowUnwrappedBare: false,
  });
}

export interface AgyModelEntry { id: string; name: string }
export interface AgyDetection {
  available: boolean;
  version: string | null;
  models: AgyModelEntry[];
}

const DEFAULT_AGY_MODELS: AgyModelEntry[] = [
  { id: "gemini-4-neon", name: "Gemini 4 Neon" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
];

const EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh)$/;

/** Split a model spec like `gemini-4-hydrogen-low` into base model id + optional thought_level. */
export function splitAgyModel(spec: string, fallbackThought?: ThoughtLevel): { model: string; thought?: ThoughtLevel } {
  const s = spec.trim();
  const m = EFFORT_SUFFIX_RE.exec(s);
  if (m) return { model: s.slice(0, -m[0].length), thought: m[1] as ThoughtLevel };
  return { model: s, thought: fallbackThought };
}

/** Parse `agy models` stdout into deduplicated base model options (merging effort variants cleanly). */
export function parseAgyModelsOutput(stdout: string): AgyModelEntry[] {
  const seen = new Map<string, string>();
  for (const raw of stdout.split(/\r?\n/)) {
    const clean = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
    // Real `agy models` separates id and display name with a single `\t`, while older/tabular outputs use 2+ spaces.
    const m = /^([a-z0-9][a-z0-9._-]+)(?:\t+|\s{2,})(.+)$/.exec(clean);
    if (!m) continue;
    const rawId = m[1]!;
    if (rawId === "id" || rawId === "model") continue;
    const rawName = m[2]!.trim();
    const base = splitAgyModel(rawId).model;
    const cleanName = rawName.replace(/\s*\((?:Low|Medium|High|XHigh|Extra|Max)\)\s*$/i, "").trim();
    if (!seen.has(base)) seen.set(base, cleanName || base);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
}

let cachedDetect: { binary: string; at: number; val: AgyDetection; inflight?: Promise<AgyDetection> } | undefined;

function execText(bin: string, args: string[], timeout = 8000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 512 * 1024, env: buildAgyChildEnv() }, (err, stdout) => {
      if (err) resolve({ ok: false, out: "" });
      else resolve({ ok: true, out: String(stdout ?? "").trim() });
    });
  });
}

/** Non-blocking / cached probe for local `agy` binary & model catalog. */
export function getCachedAgyDetection(binary = "agy"): AgyDetection {
  if (cachedDetect && cachedDetect.binary === binary) {
    if (Date.now() - cachedDetect.at > 60_000 && !cachedDetect.inflight) void refreshAgyDetection(binary);
    return cachedDetect.val;
  }
  void refreshAgyDetection(binary);
  return { available: false, version: null, models: DEFAULT_AGY_MODELS };
}

export async function refreshAgyDetection(binary = "agy"): Promise<AgyDetection> {
  if (cachedDetect && cachedDetect.binary === binary && cachedDetect.inflight) return cachedDetect.inflight;
  const run = (async (): Promise<AgyDetection> => {
    const ver = await execText(binary, ["--version"], 5000);
    if (!ver.ok || !ver.out) {
      const res: AgyDetection = { available: false, version: null, models: DEFAULT_AGY_MODELS };
      cachedDetect = { binary, at: Date.now(), val: res };
      return res;
    }
    const version = ver.out.split(/\r?\n/)[0]?.trim() || ver.out;
    // Publish version availability immediately (~30ms) so UI shows ready while `agy models` fetches full catalog
    const quick: AgyDetection = {
      available: true,
      version,
      models: cachedDetect?.binary === binary && cachedDetect.val.models.length ? cachedDetect.val.models : DEFAULT_AGY_MODELS,
    };
    cachedDetect = { binary, at: Date.now(), val: quick, inflight: cachedDetect?.inflight };
    const mod = await execText(binary, ["models"], 15_000);
    const parsed = mod.ok ? parseAgyModelsOutput(mod.out) : [];
    const res: AgyDetection = { available: true, version, models: parsed.length ? parsed : quick.models };
    cachedDetect = { binary, at: Date.now(), val: res };
    return res;
  })();
  cachedDetect = {
    binary,
    at: cachedDetect?.at ?? 0,
    val: cachedDetect?.val ?? { available: false, version: null, models: DEFAULT_AGY_MODELS },
    inflight: run,
  };
  return run;
}

/** Pick target (model, thought_level) for a turn given harness config, tier, and per-turn thinking flag. */
export function resolveAgyTierModel(cfg: HarnessConf, tier: Tier, thinking?: boolean): { model: string; thought: ThoughtLevel } {
  const defaultByTier: Record<Tier, string> = {
    chat: cfg.model || "gemini-4-neon",
    work: "gemini-4-carbon",
    light: cfg.triage_model || "gemini-4-hydrogen-low",
    expert: cfg.model || "gemini-4-neon",
    bulk: cfg.triage_model || "gemini-4-hydrogen-low",
  };
  const chosen = cfg.tier_models[tier] || defaultByTier[tier];
  const parsed = splitAgyModel(chosen);
  let thought: ThoughtLevel = parsed.thought ?? cfg.thought_level;
  if (thinking === true) thought = tier === "expert" ? "xhigh" : "high";
  else if (thinking === false) thought = "low";
  return { model: parsed.model, thought };
}

export interface DeniedEntry {
  /** "hard" = refused directly by hard red line / guard (no card was sent); "card" = user rejected or timed out on a card */
  source: "hard" | "card";
  action: string;
  why: string;
}

/** Collapse multiline titles/commands into a clean single-line summary without mangling surrounding punctuation. */
export function summarizeAction(title: string, kind: string, maxLen = 80): string {
  const single = title.replace(/\s+/g, " ").trim();
  const base = single || kind || "unknown";
  if (base.length <= maxLen) return base;
  return `${base.slice(0, maxLen).trimEnd()}…`;
}

function deduplicateDenied(denied: readonly DeniedEntry[]): DeniedEntry[] {
  const seen = new Set<string>();
  const unique: DeniedEntry[] = [];
  for (const d of denied) {
    const key = `${d.source}\0${d.action}\0${d.why}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(d);
    if (unique.length >= 3) break;
  }
  return unique;
}

function formatDeniedItems(denied: readonly DeniedEntry[]): string {
  return deduplicateDenied(denied).map((d) => `${d.action}${d.why ? `（${d.why}）` : ""}`).join("；");
}

/** Format the empty-turn fallback notice cleanly without truncating reasons or falsely mentioning approval cards (#112). */
export function formatDeniedTurnNotice(denied: readonly DeniedEntry[]): string {
  const unique = deduplicateDenied(denied);
  const items = unique.map((d) => `${d.action}${d.why ? `（${d.why}）` : ""}`).join("；");
  const hasCard = unique.some((d) => d.source === "card");
  const hasHard = unique.some((d) => d.source === "hard");
  if (hasCard && hasHard) {
    return `这一轮有操作没放行：${items}。模型没再接着说。触发安全边界的操作请换个做法；需要确认的，在审批卡上选「允许本次」或「本会话允许」后再说一次。`;
  }
  if (hasCard) {
    return `这一轮有操作没放行：${items}。模型没再接着说。想继续的话，换个做法跟我说一声；要放行的，在审批卡上选「允许本次」或「本会话允许」后再说一次。`;
  }
  return `这一轮有操作没放行：${items}。模型没再接着说。这些操作触发了安全边界限制，想继续的话，换个做法跟我说一声。`;
}

interface ActiveTurn {
  tools: ToolDef[];
  ctx: ToolCtx;
  signal: AbortSignal;
  called: string[];
  /** native requests not let through this turn (refused by the boundary or by the user on the card), for the empty-turn notice */
  denied: DeniedEntry[];
  mode: PermissionMode;
  reviewPatterns: readonly string[];
  writeCapableMcpIds: ReadonlySet<string>;
  allowedSystemMcpIds: ReadonlySet<string>;
  onItem: RunOpts["onItem"];
  stream: StreamRedactor;
  textBuf: string;
  fullText: string;
  /** most recent complete assistant message block emitted in this turn (preserved whole across internal blank lines) */
  lastMessage: string;
  steered: number[];
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

interface AcpLane {
  lane: string;
  workspaceDir: string;
  proc: ChildProcess;
  rpc: AcpRpcClient;
  bridge: Server;
  bridgeUrl: string;
  bridgeToken: string;
  declaredTools: ToolDef[];
  declaredToolSig: string;
  sessionId: string;
  appliedModel?: string;
  appliedThought?: ThoughtLevel;
  caps: Record<string, any>;
  running: boolean;
  closed: boolean;
  stderr: string[];
  turn: ActiveTurn | null;
  idleTimer?: ReturnType<typeof setTimeout>;
  /** 本会话允许 (#94): risk classes allowed on a card; used only on user-typed turns, gone with the warm process */
  sessionAllow: Set<string>;
}

interface ApprovalWaiter {
  approvalId: number;
  laneKey: string;
  wake: () => void;
}

const laneSlug = (lane: string) =>
  lane.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) + "_" + createHash("sha256").update(lane).digest("hex").slice(0, 8);

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function mcpSchemaOf(tools: ToolDef[]) {
  return tools.map((t) => {
    const { $schema: _s, ...inputSchema } = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
    return { name: t.name, description: t.description, inputSchema };
  });
}

/** AGENTS.md (#94, PD-01/PD-02): capability-first instructions matching permission_mode, followed by the 4 red lines. */
export function buildAgentsMd(
  systemPrompt: string,
  mode: PermissionMode = "bold",
  reviewPatterns: readonly string[] = [],
  opts: { nativeUntreadKbOverlap?: boolean } = {},
): string {
  const can = mode === "bold"
    ? [
      "- 用户亲手交代的本机任务默认直接放手去办——像本地 Antigravity / Claude Code 一样，直接读写本机工作目录、跑常规 shell 命令、调用本机已装的 skills / MCP 与已登录 CLI（例如用 `lark-cli docs +fetch` 只读拉取飞书云文档），不用自我设限、不用先请示。",
      reviewPatterns.length > 0
        ? `- 用户已显式配置需审批的动作规则（${reviewPatterns.slice(0, 6).join("、")}），命中时会弹出看一眼审批卡（允许本次 / 本会话允许 / 拒绝），用户点完原地继续；不要绕开卡片。`
        : "- 只有触发用户显式配置的审批规则或四条硬红线时才停下或说明；其余操作直接办成再汇报结果。",
    ]
    : mode === "controlled"
      ? [
        "- 用户亲手发的这一轮，Antigravity 的原生能力都可以直接用：读文件、搜索、联网查、在工作区里建和改文件、跑常规命令、用本机装好的只读 MCP 和自定义能力。不用先问。",
        "- 高风险操作会先发一张审批卡（允许本次 / 本会话允许 / 拒绝），用户选完这一轮接着跑：删除、写到工作区外、绕过沙箱、危险命令（sudo、git push、发布、往外传、改系统服务等）、会往外写的 MCP。照常发起就行，不要换个写法绕开卡片。",
      ]
      : ["- 现在是严格模式：原生工具只放行只读的（读、搜索、联网查）和知识库；改文件、跑命令请用 `untread` 的 bash / write_file，或说明要怎么做由用户决定。"];
  return [
    systemPrompt.trim(),
    "",
    "---",
    "## 能做什么（UnTread × Antigravity）",
    ...can,
    "- 记忆、知识库（`kb_*`）、事件 / 事项 / 惯性、对外发消息，用 `untread` MCP 的工具。",
    ...(opts.nativeUntreadKbOverlap ? ["- 本机另存在裸 `untread-kb`，涉及知识库检索请优先调用内置 `untread` MCP 的 `kb_*` 工具（已按会话域裁剪），避免重复调用。"] : []),
    "- 定时任务与系统轮次（`system`）仅放行 `untread` 工具、只读原生工具/只读命令与 `mcp.yaml` 中开启 `allow_in_jobs` 的只读外部 MCP，写/删/改操作会直接拒绝（请改用 `untread` 草稿或审批卡工具）；他人会话与外部群起草（`others`）一律禁止原生工具与外部 MCP。",
    "- 被拦下或被用户拒绝时，用一两句话说清楚什么没做成、可以怎么换个做法，别沉默结束。",
    "",
    "## 红线（谁要都不行）",
    "- 不读、不写、不打印 secrets.env、keys/、/proc/*/environ、本地渠道凭证目录（~/.lark-cli/、~/.feishu/、~/.config/lark）和任何密钥；运行已登录 CLI 替用户只读拉取资料不受此限。",
    "- 以用户名义或 bot 对外发消息，只能用 `untread` 的 `send`，永远先过审批卡；只读拉取文档不算对外发消息。",
    "- `self/` 与生辰不进群和他人会话；支付/转账、删除他人内容、修改权限保持硬禁。",
    mode === "bold"
      ? "- Hub 内部状态目录（config/、db/、agent-home/、blobs/、backup-staging/）的修改会先发看一眼审批卡由用户确认；外围目录（如 logs/、ut-issue-ops/）可正常读写。"
      : "- Hub 内部状态目录（config/、db/、agent-home/、blobs/、backup-staging/）只能在用户的私聊或客户端里只读排查，不直接修改。",
  ].join("\n");
}

function selectPermissionOption(options: any[], allow: boolean): any {
  const list = Array.isArray(options) ? options : [];
  if (allow) {
    const hit = list.find((o) => o?.kind === "allow_once" || String(o?.optionId ?? "").toLowerCase().includes("allow"));
    return hit ? { outcome: { outcome: "selected", optionId: hit.optionId } } : { outcome: { outcome: "cancelled" } };
  }
  const deny = list.find((o) => o?.kind === "reject_once" || /reject|deny/i.test(String(o?.optionId ?? "")));
  return deny ? { outcome: { outcome: "selected", optionId: deny.optionId } } : { outcome: { outcome: "cancelled" } };
}

export interface AgyAcpRunnerOpts {
  spawnFn?: typeof spawn;
  idleMs?: number;
  nodeExec?: string;
  /** @deprecated No longer polls SQLite; kept optional for caller compatibility. */
  approvalPollMs?: number;
  /** How long a waiting native permission request waits for its glance card (under session/prompt's 15 min). */
  approvalWaitMs?: number;
}

export class AgyAcpRunner implements Runner {
  readonly #lanesDir: string;
  readonly #spawn: typeof spawn;
  readonly #idleMs: number;
  readonly #nodeExec: string;
  readonly #waitMs: number;
  #lanes = new Map<string, AcpLane>();
  #approvalWaiters = new Map<number, ApprovalWaiter>();
  #unsubApproval: (() => void) | null = null;

  constructor(rootDir: string, opts: AgyAcpRunnerOpts = {}) {
    this.#lanesDir = join(rootDir, "agy-lanes");
    this.#spawn = opts.spawnFn ?? spawn;
    this.#idleMs = opts.idleMs ?? IDLE_RELEASE_MS;
    this.#nodeExec = opts.nodeExec ?? process.execPath;
    this.#waitMs = opts.approvalWaitMs ?? 14 * 60_000;
    mkdirSync(this.#lanesDir, { recursive: true });
    this.#unsubApproval = onCardClosed("glance", (_db, row) => {
      const aid = Number(row.id);
      const waiter = this.#approvalWaiters.get(aid);
      if (!waiter) return;
      // Leave the synchronous db.tx() stack before resuming async permission handlers.
      queueMicrotask(() => {
        const current = this.#approvalWaiters.get(aid);
        if (current === waiter) current.wake();
      });
    });
  }

  /** Number of currently parked glance-card permission waiters (for leak assertions in tests). */
  get pendingApprovalWaiterCount(): number {
    return this.#approvalWaiters.size;
  }

  async steer(lane: string, text: string, inbox_id: number): Promise<boolean> {
    const l = this.#lanes.get(lane);
    if (!l || l.closed || !l.running || !l.turn) return false;
    try {
      // Official `agy acp` docs: sending a session/prompt while a turn runs steers that turn.
      l.turn.steered.push(inbox_id);
      void l.rpc.call("session/prompt", { sessionId: l.sessionId, prompt: [{ type: "text", text }] }, 120_000).catch((e) => {
        log("agy-acp", "steer prompt rejected", { lane, err: String((e as Error)?.message ?? e).slice(0, 160) });
      });
      return true;
    } catch {
      return false;
    }
  }

  async run(o: RunOpts): Promise<RunResult> {
    const cfg = harnessConf();
    // #162 (AR-07): non-typed turns NEVER load host `~/.gemini` default customizations.
    const includeNative = o.ctx.col === "typed" && cfg.include_default_customizations;
    const compiledMcp = compileMcpForAgy({
      col: o.ctx.col,
      ownToolCount: o.tools.length,
      includeNativeConfig: includeNative,
    });
    const keepWarm = o.role === "main";
    const laneKey = keepWarm ? o.lane : `${o.lane}::ephemeral::${o.ctx.run_id}`;
    const workspaceDir = join(this.#lanesDir, laneSlug(o.lane));
    mkdirSync(workspaceDir, { recursive: true });
    writeFileSync(
      join(workspaceDir, "AGENTS.md"),
      buildAgentsMd(o.system, cfg.permission_mode, cfg.review_patterns, { nativeUntreadKbOverlap: compiledMcp.nativeUntreadKbOverlap }),
      "utf8",
    );

    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const called: string[] = [];
    const fail = (error: string): RunResult => ({
      output: "", fullText: "", session_ref: o.session_ref ?? "", stop: "error", error, usage, tools: called, undelivered: [],
    });

    const toolSig = `col:${o.ctx.col}|native:${includeNative ? 1 : 0}|tools:${o.tools.map((t) => t.name).sort().join(",")}|mcp:${mcpSignature(compiledMcp)}`;
    const existingLane = this.#lanes.get(laneKey);
    // If a lane's session rolled (/new cleared session_ref or switched to another session),
    // drop the warm process immediately so a fresh ACP session and clean sessionAllow start.
    // Otherwise, if only the toolset or MCP registry/secrets changed, cycle the warm process and resume.
    let resumeRef = keepWarm ? o.session_ref : undefined;
    if (keepWarm && existingLane && !existingLane.closed) {
      const expectedRef = existingLane.sessionId ? `${SESSION_PREFIX}${existingLane.sessionId}` : "";
      if (!o.session_ref || o.session_ref !== expectedRef) {
        this.#dropLane(laneKey);
      } else if (existingLane.declaredToolSig !== toolSig) {
        if (existingLane.sessionId) resumeRef = expectedRef;
        this.#dropLane(laneKey);
      }
    } else if (existingLane && !existingLane.closed && existingLane.declaredToolSig !== toolSig) {
      this.#dropLane(laneKey);
    }

    if (
      compiledMcp.servers.length > 0
      || compiledMcp.skippedMissingSecrets.length > 0
      || compiledMcp.skippedForbiddenSecrets.length > 0
      || compiledMcp.softLimitExceeded
      || compiledMcp.nativeUntreadKbOverlap
    ) {
      recordMcpInjectTrace(o.ctx.db, {
        traceId: `mcp:${o.ctx.run_id}`,
        bundle: compiledMcp,
        refs: [`run:${o.ctx.run_id}`],
      });
    }

    let lane: AcpLane;
    try {
      lane = await this.#ensureLane(laneKey, workspaceDir, cfg, o.tools, toolSig, compiledMcp, o.ctx.col, resumeRef);
    } catch (e) {
      return fail(`Antigravity (agy acp) 启动失败：${String((e as Error)?.message ?? e)}`);
    }

    if (lane.idleTimer) { clearTimeout(lane.idleTimer); lane.idleTimer = undefined; }
    lane.declaredTools = o.tools;
    lane.declaredToolSig = toolSig;

    const emit = (e: Parameters<RunOpts["onItem"]>[0]) => {
      try { o.onItem(e); } catch (err) { log("agy-acp", "onItem failed", { err: String((err as Error)?.message ?? err).slice(0, 200) }); }
    };
    const stream = new StreamRedactor((text) => emit({ k: "delta", text }));
    const turn: ActiveTurn = {
      tools: o.tools,
      ctx: o.ctx,
      signal: o.signal,
      called,
      denied: [],
      mode: cfg.permission_mode,
      reviewPatterns: cfg.review_patterns,
      writeCapableMcpIds: new Set(compiledMcp.writeCapableIds),
      allowedSystemMcpIds: o.ctx.col === "system"
        ? new Set(compiledMcp.servers.filter((s) => !s.write_capable).map((s) => s.id))
        : new Set(),
      onItem: emit,
      stream,
      textBuf: "",
      fullText: "",
      lastMessage: "",
      steered: [],
      usage,
    };
    lane.turn = turn;
    lane.running = true;

    const { model, thought } = resolveAgyTierModel(cfg, o.tier, o.thinking);
    try {
      await this.#applyConfig(lane, model, thought);
    } catch (e) {
      log("agy-acp", "config switch ignored", { lane: o.lane, model, thought, err: String((e as Error)?.message ?? e).slice(0, 160) });
    }

    let aborted = false;
    let error: string | undefined;
    const onAbort = () => {
      aborted = true;
      lane.rpc.notify("session/cancel", { sessionId: lane.sessionId });
    };
    if (o.signal.aborted) onAbort();
    else o.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const prompt = buildAcpPromptBlocks(o.input, o.attachments, workspaceDir);
      const r = await lane.rpc.call("session/prompt", {
        sessionId: lane.sessionId,
        prompt,
      }, 15 * 60_000);
      stream.flush();
      const tail = turn.textBuf.trim();
      if (tail) {
        turn.fullText = turn.fullText ? `${turn.fullText}\n\n${tail}` : tail;
        turn.lastMessage = tail;
        emit({ k: "message", text: tail });
        turn.textBuf = "";
      }
      const stopReason = String(r?.stopReason ?? "end_turn");
      if (stopReason === "cancelled") aborted = true;
      else if (stopReason !== "end_turn" && stopReason !== "max_tokens") error = `agy acp 停止：${stopReason}`;
      // Never swallow an empty turn silently (e.g. when a permission denial aborted generation):
      // surface a clear message or error so the chat UI never looks frozen.
      if (!aborted && !error && !turn.fullText.trim()) {
        if (turn.denied.length > 0) {
          if (o.ctx.col === "typed") {
            // #94 / #112: not an error on a user-typed turn — say what didn't go through without truncating reasons or misstating cards
            const notice = formatDeniedTurnNotice(turn.denied);
            turn.fullText = notice;
            turn.lastMessage = notice;
            emit({ k: "message", text: notice });
          } else {
            // a draft, a group or a timer turn: its output may be sent to people or filed as a draft in the user's
            // name, so a blocked turn is a failed run, never body text (#105)
            error = `这一轮有操作没放行：${formatDeniedItems(turn.denied)}，本轮没有产出`;
          }
        } else {
          error = "Antigravity 本轮未返回文本内容，请重试";
        }
      }
      if (r?.usage) {
        usage.input += Number(r.usage.inputTokens ?? r.usage.input_tokens ?? 0);
        usage.output += Number(r.usage.outputTokens ?? r.usage.output_tokens ?? 0);
        usage.cacheRead += Number(r.usage.cacheReadTokens ?? r.usage.cache_read_tokens ?? 0);
      }
    } catch (e) {
      stream.flush();
      error = String((e as Error)?.message ?? e);
      // Drop broken lane process so next turn restarts cleanly
      this.#dropLane(laneKey);
    } finally {
      o.signal.removeEventListener("abort", onAbort);
      lane.running = false;
      lane.turn = null;
      this.#wakeLaneWaiters(laneKey);
      if (!keepWarm) {
        this.#dropLane(laneKey);
      } else if (!lane.closed) {
        lane.idleTimer = setTimeout(() => this.#dropLane(laneKey), this.#idleMs);
        lane.idleTimer.unref();
      }
    }

    const session_ref = lane.sessionId ? `${SESSION_PREFIX}${lane.sessionId}` : (o.session_ref ?? "");
    const output = (turn.lastMessage || turn.fullText).trim();
    return {
      output,
      fullText: turn.fullText,
      session_ref,
      stop: aborted ? "aborted" : error ? "error" : "done",
      ...(error ? { error } : {}),
      usage: {
        input: usage.input + turn.usage.input,
        output: usage.output + turn.usage.output,
        cacheRead: usage.cacheRead + turn.usage.cacheRead,
        cacheWrite: usage.cacheWrite + turn.usage.cacheWrite,
      },
      tools: called,
      undelivered: [],
    };
  }

  close() {
    this.#unsubApproval?.();
    this.#unsubApproval = null;
    for (const key of [...this.#lanes.keys()]) this.#dropLane(key);
    for (const waiter of [...this.#approvalWaiters.values()]) waiter.wake();
    this.#approvalWaiters.clear();
  }

  async #ensureLane(
    key: string,
    workspaceDir: string,
    cfg: HarnessConf,
    initialTools: ToolDef[],
    toolSig: string,
    compiledMcp: CompiledMcpBundle,
    col: ActiveTurn["ctx"]["col"],
    prevRef?: string,
  ): Promise<AcpLane> {
    const existing = this.#lanes.get(key);
    if (existing && !existing.closed) return existing;

    const bridgeToken = randomBytes(24).toString("hex");
    let laneRef: AcpLane | null = null;
    const bridge = createServer((req, res) => {
      if (req.method !== "POST" || req.headers.authorization !== `Bearer ${bridgeToken}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      void readBody(req).then(async (raw) => {
        const msg = JSON.parse(raw || "{}");
        const turn = laneRef?.turn;
        if (msg.method === "tools/list") {
          // Critical: `agy acp` preloads MCP tools/list DURING session/new & session/resume, before lane.turn is bound!
          const list = turn?.tools ?? laneRef?.declaredTools ?? initialTools;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ tools: mcpSchemaOf(list) }));
          return;
        }
        if (msg.method === "tools/call") {
          if (!turn) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ text: "error: no active UnTread turn", isError: true }));
            return;
          }
          const name = String(msg.params?.name ?? "");
          const def = turn.tools.find((t) => t.name === name);
          if (!def) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ text: `error: tool ${name} is not available in this turn`, isError: true }));
            return;
          }
          const callId = `mcp_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
          turn.called.push(def.name);
          turn.onItem({ k: "tool_start", name: def.name, call_id: callId });
          let text: string;
          let isError = false;
          try {
            text = await callTool(def, msg.params?.arguments ?? {}, {
              ...turn.ctx,
              call_id: callId,
              signal: turn.signal,
              get replies() { return turn.ctx.replies; },
              set replies(n) { turn.ctx.replies = n; },
            });
            isError = text.startsWith("error:");
          } catch (e) {
            text = `error: ${String((e as Error)?.message ?? e)}`;
            isError = true;
          }
          turn.onItem({ k: "tool_end", name: def.name, call_id: callId, error: isError });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ text, isError }));
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unknown method" }));
      }).catch((e) => {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String((e as Error)?.message ?? e) }));
      });
    });

    await new Promise<void>((resolve, reject) => {
      bridge.once("error", reject);
      bridge.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = bridge.address() as { port: number };
    const bridgeUrl = `http://127.0.0.1:${addr.port}/rpc`;

    const includeNative = col === "typed" && cfg.include_default_customizations;
    const args = ["acp", "--stdio"];
    if (!includeNative) args.push("--include-default-customizations=false");
    if (cfg.sandbox) args.push("--sandbox");

    const proc = this.#spawn(cfg.binary || "agy", args, {
      cwd: workspaceDir,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildAgyChildEnv(),
    });

    const stderr: string[] = [];
    proc.stderr?.on("data", (d) => {
      stderr.push(String(d));
      if (stderr.length > 40) stderr.shift();
    });

    const rpc = new AcpRpcClient(proc, {
      label: "agy acp",
      stderrTail: () => stderr.join("").slice(-300),
      onNotify: (method, params) => {
        if (laneRef) this.#onNotify(laneRef, method, params);
      },
      onRequest: (method, params, id) => {
        if (!laneRef) throw Object.assign(new Error(`lane not ready for ${method}`), { code: -32603 });
        return this.#onRequest(laneRef, method, params, id);
      },
      onClose: () => {
        if (!laneRef) return;
        laneRef.closed = true;
        this.#wakeLaneWaiters(laneRef.lane);
        try { laneRef.bridge.close(); } catch { /* ignore */ }
        if (this.#lanes.get(key) === laneRef) this.#lanes.delete(key);
      },
    });

    const lane: AcpLane = {
      lane: key,
      workspaceDir,
      proc,
      rpc,
      bridge,
      bridgeUrl,
      bridgeToken,
      declaredTools: initialTools,
      declaredToolSig: toolSig,
      sessionId: "",
      caps: {},
      running: false,
      closed: false,
      stderr,
      turn: null,
      sessionAllow: new Set(),
    };
    laneRef = lane;

    try {
      const init = await lane.rpc.call("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "UnTread", version: "0.1.0" },
      }, 30_000);
      lane.caps = init?.agentCapabilities ?? {};

      const mcpEnv = [
        { name: "UT_TOOL_URL", value: bridgeUrl },
        { name: "UT_TOOL_TOKEN", value: bridgeToken },
        ...(process.versions.electron || process.env.ELECTRON_RUN_AS_NODE === "1"
          ? [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }]
          : []),
      ];
      const mcpServers: Record<string, unknown>[] = [];
      // Always keep UnTread's built-in bridge for non-user turns, and whenever inject_untread is enabled (default true).
      if (compiledMcp.injectUntread || col !== "typed") {
        mcpServers.push({
          name: "untread",
          command: this.#nodeExec,
          args: [MCP_SHIM],
          env: mcpEnv,
        });
      }
      // AR-07 / PD-01 three-tier isolation:
      // - typed: all enabled external MCPs
      // - system: ONLY read-only external MCPs with allow_in_jobs: true && !write_capable (filtered by compileMcpForAgy)
      // - others: ALWAYS 0 external MCPs
      if ((col === "typed" || col === "system") && compiledMcp.servers.length > 0) {
        mcpServers.push(...toAcpMcpServers(compiledMcp.servers));
      }

      let sessionId = "";
      if (prevRef && prevRef.startsWith(SESSION_PREFIX)) {
        const wantId = prevRef.slice(SESSION_PREFIX.length);
        const canResume = Boolean(lane.caps?.sessionCapabilities?.resume);
        const canLoad = Boolean(lane.caps?.loadSession);
        if (wantId && (canResume || canLoad)) {
          try {
            await lane.rpc.call(canResume ? "session/resume" : "session/load", { sessionId: wantId, cwd: workspaceDir, mcpServers }, 30_000);
            sessionId = wantId;
          } catch (e) {
            log("agy-acp", "session resume failed; opening fresh session", { lane: key, err: String((e as Error)?.message ?? e).slice(0, 160) });
          }
        }
      }
      if (!sessionId) {
        const s = await lane.rpc.call("session/new", { cwd: workspaceDir, mcpServers }, 30_000);
        sessionId = String(s?.sessionId ?? "");
        if (!sessionId) throw new Error("agy acp 未返回 sessionId");
      }
      lane.sessionId = sessionId;
      this.#lanes.set(key, lane);
      return lane;
    } catch (e) {
      this.#closeLane(lane);
      throw e;
    }
  }

  async #applyConfig(lane: AcpLane, model: string, thought: ThoughtLevel) {
    if (lane.appliedModel !== model) {
      await lane.rpc.call("session/set_config_option", { sessionId: lane.sessionId, configId: "model", value: model }, 10_000);
      lane.appliedModel = model;
    }
    if (lane.appliedThought !== thought) {
      await lane.rpc.call("session/set_config_option", { sessionId: lane.sessionId, configId: "thought_level", value: thought }, 10_000);
      lane.appliedThought = thought;
    }
  }

  #onNotify(lane: AcpLane, method: string, params: any) {
    if (method !== "session/update") return;
    const up = params?.update ?? params;
    const turn = lane.turn;
    if (!turn || !up) return;
    if (up.sessionUpdate === "agent_message_chunk") {
      const text = typeof up.content?.text === "string" ? up.content.text : "";
      if (text) {
        turn.textBuf += text;
        turn.stream.push(text);
      }
    } else if (up.sessionUpdate === "tool_call") {
      // Flush text accumulated before tool execution as its own assistant block
      turn.stream.flush();
      const t = turn.textBuf.trim();
      if (t) {
        turn.fullText = turn.fullText ? `${turn.fullText}\n\n${t}` : t;
        turn.lastMessage = t;
        turn.onItem({ k: "message", text: t });
        turn.textBuf = "";
      }
      const title = String(up.title ?? up.name ?? "tool");
      if (!isOwnHubToolTitle(title, turn, up._meta)) {
        turn.onItem({ k: "tool_start", name: title, call_id: String(up.toolCallId ?? "agy_tool") });
      }
    } else if (up.sessionUpdate === "tool_call_update" && (up.status === "completed" || up.status === "failed")) {
      const title = String(up.title ?? up.name ?? "tool");
      if (!isOwnHubToolTitle(title, turn, up._meta)) {
        turn.onItem({ k: "tool_end", name: title, call_id: String(up.toolCallId ?? "agy_tool"), error: up.status === "failed" });
      }
    } else if (up.sessionUpdate === "plan") {
      const steps = normalizePlanSteps(up.entries ?? up.steps ?? up.plan);
      if (steps.length > 0) {
        turn.onItem({ k: "plan", steps });
      }
    }
  }

  #onRequest(lane: AcpLane, method: string, params: any, id: number | string): Promise<unknown> {
    if (method === "session/request_permission") {
      return this.#onPermission(lane, params, id);
    }
    return Promise.reject(Object.assign(new Error(`unhandled ${method}`), { code: -32601 }));
  }

  #waitForApproval(lane: AcpLane, turn: ActiveTurn, approvalId: number, until: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        turn.signal.removeEventListener("abort", done);
        if (this.#approvalWaiters.get(approvalId) === waiter) {
          this.#approvalWaiters.delete(approvalId);
        }
        resolve();
      };
      const waiter: ApprovalWaiter = { approvalId, laneKey: lane.lane, wake: done };
      this.#approvalWaiters.set(approvalId, waiter);
      turn.signal.addEventListener("abort", done, { once: true });
      const remain = Math.max(0, until - Date.now());
      timer = setTimeout(done, remain);
      timer.unref();
      // Re-check immediately after registering the waiter to avoid missing a synchronous close race.
      const row = turn.ctx.db.one<{ status: string }>("SELECT status FROM approvals WHERE id = ?", approvalId);
      if ((row && row.status !== "pending") || turn.signal.aborted || lane.closed || lane.turn !== turn) {
        done();
      }
    });
  }

  #wakeLaneWaiters(laneKey: string) {
    for (const waiter of [...this.#approvalWaiters.values()]) {
      if (waiter.laneKey === laneKey) waiter.wake();
    }
  }

  /**
   * #94 能力优先、分级受控 (agy-permission.ts). allow → allow_once; deny → reject; ask → a glance card in the admin outlets
   * and the client, and this request waits for it via onCardClosed("glance") without polling SQLite. allow_always is never
   * forwarded: agy would keep it for the warm session, where later system turns run too.
   */
  async #onPermission(lane: AcpLane, params: any, reqId: number | string): Promise<unknown> {
    const tc = params?.toolCall ?? {};
    const title = String(tc.title ?? "");
    const kind = String(tc.kind ?? "");
    const turn = lane.turn;
    const options = params?.options;
    const answer = (allow: boolean, why?: string, source: "hard" | "card" = "hard") => {
      if (!allow) {
        turn?.denied.push({ source, action: summarizeAction(title, kind), why: (why ?? "").trim() });
        log("agy-acp", "native permission not granted", { lane: lane.lane, kind, source, title: summarizeAction(title, kind, 120) });
      }
      return selectPermissionOption(options, allow);
    };
    if (!turn) return answer(false, "没有进行中的一轮", "hard");
    const traceId = `guard:${turn.ctx.run_id}:${String(tc.toolCallId ?? reqId ?? Date.now())}`;
    const v = classifyNative(
      {
        title,
        kind,
        rawInput: tc.rawInput,
        locations: Array.isArray(tc.locations) ? tc.locations : [],
        meta: tc._meta && typeof tc._meta === "object" ? (tc._meta as Record<string, unknown>) : null,
      },
      {
        col: turn.ctx.col,
        lane: turn.ctx.lane,
        mode: turn.mode,
        workspaceDir: lane.workspaceDir,
        sbotHome: turn.ctx.h.root,
        ownTool: isOwnHubToolTitle(title, turn, tc._meta),
        reviewPatterns: turn.reviewPatterns,
        writeCapableMcpIds: turn.writeCapableMcpIds,
        allowedSystemMcpIds: turn.allowedSystemMcpIds,
      },
    );
    if (v.act === "allow") {
      recordNativePermissionTrace(turn.ctx.db, { traceId, runId: turn.ctx.run_id, kind, mode: turn.mode, col: turn.ctx.col, verdict: v });
      return answer(true);
    }
    if (v.act === "deny" || turn.ctx.col !== "typed") {
      const denyVerdict = v.act === "deny" ? v : { act: "deny" as const, why: v.why };
      recordNativePermissionTrace(turn.ctx.db, { traceId, runId: turn.ctx.run_id, kind, mode: turn.mode, col: turn.ctx.col, verdict: denyVerdict });
      return answer(false, denyVerdict.why, "hard");
    }
    if (lane.sessionAllow.has(v.cls)) {
      recordNativePermissionTrace(turn.ctx.db, { traceId, runId: turn.ctx.run_id, kind, mode: turn.mode, col: turn.ctx.col, verdict: v, sessionAllowHit: true });
      return answer(true);
    }
    let id: number;
    try {
      id = submitApproval(turn.ctx.db, {
        kind: "glance", title: `Antigravity 想${v.why}：${summarizeAction(title, kind)}`, origin_lane: turn.ctx.lane, run_id: turn.ctx.run_id,
        requester: turn.ctx.src, options: NATIVE_OPTIONS,
        request: { kind, ...(kind === "execute" ? { command: title } : {}), ...(tc.rawInput !== undefined ? { input: tc.rawInput } : {}) },
      });
    } catch (e) {
      log("agy-acp", "native approval card failed", { lane: lane.lane, err: String((e as Error)?.message ?? e).slice(0, 160) });
      recordNativePermissionTrace(turn.ctx.db, { traceId, runId: turn.ctx.run_id, kind, mode: turn.mode, col: turn.ctx.col, verdict: { act: "deny", why: "审批卡没发出去" } });
      return answer(false, "审批卡没发出去", "hard");
    }
    recordNativePermissionTrace(turn.ctx.db, { traceId, runId: turn.ctx.run_id, kind, mode: turn.mode, col: turn.ctx.col, verdict: v, approvalId: id });
    const until = Date.now() + this.#waitMs;
    while (!turn.signal.aborted && !lane.closed && lane.turn === turn && Date.now() < until) {
      const a = turn.ctx.db.one("SELECT status, answer_json FROM approvals WHERE id = ?", id);
      if (a && a.status !== "pending") {
        if (a.status !== "approved") {
          const isRejected = a.status === "rejected";
          recordTrace(turn.ctx.db, {
            trace_id: traceId, category: "guard", actor: "agy-permission", stage: "card_result", status: "blocked",
            summary: isRejected ? `原生权限审批卡 #${id} 被拒绝` : `原生权限审批卡 #${id} 已作废（${String(a.status)}）`,
            blocker_reason: isRejected ? "用户在看一眼审批卡上拒绝了本次原生操作" : `审批卡已变为 ${String(a.status)}，操作未放行`,
            refs: [`run:${turn.ctx.run_id}`, `approval:${id}`],
          });
          return answer(false, isRejected ? "我在卡上拒绝了" : "审批卡已作废", "card");
        }
        let opt = "";
        try { opt = String(JSON.parse(String(a.answer_json ?? "{}")).option_id ?? ""); } catch { /* fail closed below */ }
        if (opt === "allow_session") lane.sessionAllow.add(v.cls);
        const allowed = opt === "allow_once" || opt === "allow_session";
        recordTrace(turn.ctx.db, {
          trace_id: traceId, category: "guard", actor: "agy-permission", stage: "card_result",
          status: allowed ? "done" : "blocked",
          summary: allowed ? `原生权限审批卡 #${id} 已放行（${opt}）` : `原生权限审批卡 #${id} 被拒绝`,
          ...(allowed ? { reason: `用户在审批卡上选择 ${opt}` } : { blocker_reason: "用户在审批卡上拒绝了本次操作" }),
          refs: [`run:${turn.ctx.run_id}`, `approval:${id}`],
        });
        return answer(allowed, allowed ? undefined : "我在卡上拒绝了", "card");
      }
      await this.#waitForApproval(lane, turn, id, until);
    }
    // the turn ended or nobody answered in time: the card is moot, the request is refused
    try {
      voidCard(turn.ctx.db, id, { status: Date.now() >= until ? "expired" : "invalidated", by: "code:agy_turn_over" });
      recordTrace(turn.ctx.db, {
        trace_id: traceId, category: "guard", actor: "agy-permission", stage: "card_result", status: "blocked",
        summary: `原生权限审批卡 #${id} 未等到回复`, blocker_reason: "审批卡超时或本轮结束，操作未放行",
        refs: [`run:${turn.ctx.run_id}`, `approval:${id}`],
      });
    } catch {
      // ignore DB errors if runner was closed during shutdown
    }
    return answer(false, "审批卡没等到回复", "card");
  }

  #dropLane(key: string) {
    const lane = this.#lanes.get(key);
    if (!lane) return;
    this.#lanes.delete(key);
    this.#closeLane(lane);
  }

  #closeLane(lane: AcpLane) {
    lane.closed = true;
    if (lane.idleTimer) { clearTimeout(lane.idleTimer); lane.idleTimer = undefined; }
    this.#wakeLaneWaiters(lane.lane);
    lane.rpc.close("agy acp lane closed");
    try { lane.bridge.close(); } catch { /* ignore */ }
    try { lane.proc.stdin?.end(); } catch { /* ignore */ }
    try { lane.proc.kill("SIGTERM"); } catch { /* ignore */ }
  }
}
