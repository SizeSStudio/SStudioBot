// Official Antigravity ACP Runner (`agy acp --stdio`) for UnTread's Main Agent.
// Complies strictly with Google Antigravity Terms: runs the unmodified `agy` binary via its official ACP
// JSON-RPC interface, injects UnTread persona via isolated per-lane AGENTS.md, and bridges Hub's registry
// tools through a local per-lane stdio MCP shim (all privacy guards & L2 approval gates stay enforced in Hub).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { harnessConf, type HarnessConf, type ThoughtLevel, type Tier } from "../config/load.ts";
import { log } from "../log.ts";
import { StreamRedactor } from "../tools/redact.ts";
import { callTool, type ToolCtx, type ToolDef } from "../tools/registry.ts";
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
const OWN_MCP_RE = /(?:^|[\s:])(?:run\s+)?(?:mcp_untread_|untread:|mcp_untread-kb_)/i;

function isOwnHubToolTitle(title: string, turn: ActiveTurn | null): boolean {
  if (OWN_MCP_RE.test(title)) return true;
  const m = /^(?:run\s+)?mcp\s+tool\s+([a-z0-9_:-]+)$/i.exec(title.trim());
  if (m && turn) {
    const name = m[1]!;
    return turn.tools.some((t) => t.name === name || `mcp_untread_${t.name}` === name);
  }
  return false;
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
    const m = /^([a-z0-9][a-z0-9._-]+)\s{2,}(.+)$/.exec(clean);
    if (!m) continue;
    const rawId = m[1]!;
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
    execFile(bin, args, { timeout, maxBuffer: 512 * 1024 }, (err, stdout) => {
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

interface ActiveTurn {
  tools: ToolDef[];
  ctx: ToolCtx;
  signal: AbortSignal;
  called: string[];
  denied: string[];
  onItem: RunOpts["onItem"];
  stream: StreamRedactor;
  textBuf: string;
  fullText: string;
  steered: number[];
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

interface AcpLane {
  lane: string;
  workspaceDir: string;
  proc: ChildProcess;
  seq: number;
  pending: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>;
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

function buildAgentsMd(systemPrompt: string): string {
  return [
    systemPrompt.trim(),
    "",
    "---",
    "## 运行规则（UnTread × Antigravity）",
    "- 你的身份是 UnTread 主 agent（私人伙伴），不是通用代码 IDE 助手；除非用户明确要求写代码，否则不要主动扫描或修改宿主机文件。",
    "- 读写记忆、检索知识库（`kb_*`）、查看事件/事项/惯性、起草对外消息审批卡（`send`）时，优先调用 `untread` MCP 提供的工具；所有对外发送必须经过审批卡，绝不绕过。",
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
}

export class AgyAcpRunner implements Runner {
  readonly #lanesDir: string;
  readonly #spawn: typeof spawn;
  readonly #idleMs: number;
  readonly #nodeExec: string;
  #lanes = new Map<string, AcpLane>();

  constructor(rootDir: string, opts: AgyAcpRunnerOpts = {}) {
    this.#lanesDir = join(rootDir, "agy-lanes");
    this.#spawn = opts.spawnFn ?? spawn;
    this.#idleMs = opts.idleMs ?? IDLE_RELEASE_MS;
    this.#nodeExec = opts.nodeExec ?? process.execPath;
    mkdirSync(this.#lanesDir, { recursive: true });
  }

  async steer(lane: string, text: string, inbox_id: number): Promise<boolean> {
    const l = this.#lanes.get(lane);
    if (!l || l.closed || !l.running || !l.turn) return false;
    try {
      // Official `agy acp` docs: sending a session/prompt while a turn runs steers that turn.
      l.turn.steered.push(inbox_id);
      void this.#rpc(l, "session/prompt", { sessionId: l.sessionId, prompt: [{ type: "text", text }] }, 120_000).catch((e) => {
        log("agy-acp", "steer prompt rejected", { lane, err: String((e as Error)?.message ?? e).slice(0, 160) });
      });
      return true;
    } catch {
      return false;
    }
  }

  async run(o: RunOpts): Promise<RunResult> {
    const cfg = harnessConf();
    const keepWarm = o.role === "main";
    const laneKey = keepWarm ? o.lane : `${o.lane}::ephemeral::${o.ctx.run_id}`;
    const workspaceDir = join(this.#lanesDir, laneSlug(o.lane));
    mkdirSync(workspaceDir, { recursive: true });
    writeFileSync(join(workspaceDir, "AGENTS.md"), buildAgentsMd(o.system), "utf8");

    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const called: string[] = [];
    const fail = (error: string): RunResult => ({
      output: "", fullText: "", session_ref: o.session_ref ?? "", stop: "error", error, usage, tools: called, undelivered: [],
    });

    const toolSig = o.tools.map((t) => t.name).sort().join(",");
    const existingLane = this.#lanes.get(laneKey);
    // If a lane's toolset changed (e.g. a system timer opened the lane first and now an owner turn runs),
    // cycle the warm ACP process and session/resume so agy reloads the exact fresh MCP tools/list.
    let resumeRef = keepWarm ? o.session_ref : undefined;
    if (existingLane && !existingLane.closed && existingLane.declaredToolSig !== toolSig) {
      if (existingLane.sessionId) resumeRef = `${SESSION_PREFIX}${existingLane.sessionId}`;
      this.#dropLane(laneKey);
    }

    let lane: AcpLane;
    try {
      lane = await this.#ensureLane(laneKey, workspaceDir, cfg, o.tools, toolSig, resumeRef);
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
    const turn: ActiveTurn = { tools: o.tools, ctx: o.ctx, signal: o.signal, called, denied: [], onItem: emit, stream, textBuf: "", fullText: "", steered: [], usage };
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
      this.#notify(lane, "session/cancel", { sessionId: lane.sessionId });
    };
    if (o.signal.aborted) onAbort();
    else o.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const prompt = buildAcpPromptBlocks(o.input, o.attachments, workspaceDir);
      const r = await this.#rpc(lane, "session/prompt", {
        sessionId: lane.sessionId,
        prompt,
      }, 15 * 60_000);
      stream.flush();
      const tail = turn.textBuf.trim();
      if (tail) {
        turn.fullText = turn.fullText ? `${turn.fullText}\n\n${tail}` : tail;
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
          const notice = `这一轮有操作被 UnTread 安全边界拦截（${[...new Set(turn.denied)].slice(0, 3).join("、")}），因此未继续生成。如需改文件或跑命令，请让我通过 UnTread 的节点任务或受控工具来办。`;
          turn.fullText = notice;
          emit({ k: "message", text: notice });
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
      if (!keepWarm) {
        this.#dropLane(laneKey);
      } else if (!lane.closed) {
        lane.idleTimer = setTimeout(() => this.#dropLane(laneKey), this.#idleMs);
        lane.idleTimer.unref();
      }
    }

    const session_ref = lane.sessionId ? `${SESSION_PREFIX}${lane.sessionId}` : (o.session_ref ?? "");
    const output = turn.fullText.split(/\n\n/).pop()?.trim() ?? "";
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
    for (const key of [...this.#lanes.keys()]) this.#dropLane(key);
  }

  async #ensureLane(key: string, workspaceDir: string, cfg: HarnessConf, initialTools: ToolDef[], toolSig: string, prevRef?: string): Promise<AcpLane> {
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

    const args = ["acp", "--stdio"];
    if (!cfg.include_default_customizations) args.push("--include-default-customizations=false");
    if (cfg.sandbox) args.push("--sandbox");

    const proc = this.#spawn(cfg.binary || "agy", args, {
      cwd: workspaceDir,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    const lane: AcpLane = {
      lane: key,
      workspaceDir,
      proc,
      seq: 0,
      pending: new Map(),
      bridge,
      bridgeUrl,
      bridgeToken,
      declaredTools: initialTools,
      declaredToolSig: toolSig,
      sessionId: "",
      caps: {},
      running: false,
      closed: false,
      stderr: [],
      turn: null,
    };
    laneRef = lane;

    proc.stderr?.on("data", (d) => {
      lane.stderr.push(String(d));
      if (lane.stderr.length > 40) lane.stderr.shift();
    });

    const rl = createInterface({ input: proc.stdout! });
    rl.on("line", (line) => this.#onLine(lane, line));
    proc.on("exit", (code, signal) => {
      lane.closed = true;
      for (const [, p] of lane.pending) p.reject(new Error(`agy acp exited (${signal ?? code ?? "unknown"}) ${lane.stderr.join("").slice(-300)}`));
      lane.pending.clear();
      try { lane.bridge.close(); } catch { /* ignore */ }
      if (this.#lanes.get(key) === lane) this.#lanes.delete(key);
    });

    try {
      const init = await this.#rpc(lane, "initialize", {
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
      const mcpServers = [{
        name: "untread",
        command: this.#nodeExec,
        args: [MCP_SHIM],
        env: mcpEnv,
      }];

      let sessionId = "";
      if (prevRef && prevRef.startsWith(SESSION_PREFIX)) {
        const wantId = prevRef.slice(SESSION_PREFIX.length);
        const canResume = Boolean(lane.caps?.sessionCapabilities?.resume);
        const canLoad = Boolean(lane.caps?.loadSession);
        if (wantId && (canResume || canLoad)) {
          try {
            await this.#rpc(lane, canResume ? "session/resume" : "session/load", { sessionId: wantId, cwd: workspaceDir, mcpServers }, 30_000);
            sessionId = wantId;
          } catch (e) {
            log("agy-acp", "session resume failed; opening fresh session", { lane: key, err: String((e as Error)?.message ?? e).slice(0, 160) });
          }
        }
      }
      if (!sessionId) {
        const s = await this.#rpc(lane, "session/new", { cwd: workspaceDir, mcpServers }, 30_000);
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
      await this.#rpc(lane, "session/set_config_option", { sessionId: lane.sessionId, configId: "model", value: model }, 10_000);
      lane.appliedModel = model;
    }
    if (lane.appliedThought !== thought) {
      await this.#rpc(lane, "session/set_config_option", { sessionId: lane.sessionId, configId: "thought_level", value: thought }, 10_000);
      lane.appliedThought = thought;
    }
  }

  #onLine(lane: AcpLane, raw: string) {
    const s = raw.trim();
    if (!s) return;
    let msg: any;
    try { msg = JSON.parse(s); } catch { return; }

    if (msg.id !== undefined && msg.method === undefined) {
      const p = lane.pending.get(msg.id);
      if (!p) return;
      lane.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.code ?? -1}: ${msg.error.message ?? "ACP error"}`));
      else p.resolve(msg.result);
      return;
    }

    if (msg.method === "session/update") {
      const up = msg.params?.update ?? msg.params;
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
          turn.onItem({ k: "message", text: t });
          turn.textBuf = "";
        }
        const title = String(up.title ?? up.name ?? "tool");
        if (!isOwnHubToolTitle(title, turn)) {
          turn.onItem({ k: "tool_start", name: title, call_id: String(up.toolCallId ?? "agy_tool") });
        }
      } else if (up.sessionUpdate === "tool_call_update" && (up.status === "completed" || up.status === "failed")) {
        const title = String(up.title ?? up.name ?? "tool");
        if (!isOwnHubToolTitle(title, turn)) {
          turn.onItem({ k: "tool_end", name: title, call_id: String(up.toolCallId ?? "agy_tool"), error: up.status === "failed" });
        }
      }
      return;
    }

    if (msg.method === "session/request_permission") {
      const title = String(msg.params?.toolCall?.title ?? "");
      const kind = String(msg.params?.toolCall?.kind ?? "");
      const isOwnerTurn = lane.turn?.ctx.col === "typed";
      // Allow: (1) all Hub-gated untread MCP tools; (2) on owner-typed turns only, read-only native inspection/search/kb queries.
      // Never allow native execute/edit/delete host commands to bypass UnTread's Hub guards & L2 approvals.
      const allowReadOnlyOwner =
        isOwnerTurn &&
        (kind === "read" || kind === "search" || kind === "fetch" || /^(?:run\s+)?mcp\s+tool\s+kb_/i.test(title.trim()));
      const allow = isOwnHubToolTitle(title, lane.turn) || allowReadOnlyOwner;
      const reply = selectPermissionOption(msg.params?.options, allow);
      if (!allow) {
        lane.turn?.denied.push(title.slice(0, 80) || kind || "unknown");
        log("agy-acp", "denied native permission request", { lane: lane.lane, kind, title: title.slice(0, 120) });
      }
      try { lane.proc.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: reply }) + "\n"); } catch { /* ignore */ }
      return;
    }

    if (msg.id !== undefined && msg.method) {
      try { lane.proc.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `unhandled ${msg.method}` } }) + "\n"); } catch { /* ignore */ }
    }
  }

  #rpc(lane: AcpLane, method: string, params: unknown, timeoutMs: number): Promise<any> {
    if (lane.closed || !lane.proc.stdin?.writable) return Promise.reject(new Error("agy acp process is closed"));
    const id = ++lane.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        lane.pending.delete(id);
        reject(new Error(`agy acp ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      t.unref();
      lane.pending.set(id, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      lane.proc.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  #notify(lane: AcpLane, method: string, params: unknown) {
    if (lane.closed || !lane.proc.stdin?.writable) return;
    try { lane.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); } catch { /* ignore */ }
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
    for (const [, p] of lane.pending) p.reject(new Error("agy acp lane closed"));
    lane.pending.clear();
    try { lane.bridge.close(); } catch { /* ignore */ }
    try { lane.proc.stdin?.end(); } catch { /* ignore */ }
    try { lane.proc.kill("SIGTERM"); } catch { /* ignore */ }
  }
}
