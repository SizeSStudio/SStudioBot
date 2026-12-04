// Which agents this machine has and how to start them (05 「配置」: node.yaml, else PATH + common local bin dirs).
// Capabilities are the P5–P8 results (only what passed 3/3 is true, 08); hello reports them and full per-executor
// probes honestly, never hiding why an executor is unavailable.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentProbe } from "../../../protocol/node/hello.ts";
import { argv, type NodeConf } from "../config.ts";
import type { AgentAdapter, Caps } from "./types.ts";
import { AGY_OFFLINE_ARGS } from "./offline.ts";
import { claudeAdapter } from "./claude.ts";
import { codexAdapter } from "./codex.ts";
import { piAdapter } from "./pi.ts";
import { acpAdapter } from "./acp.ts";

export type Found = { kind: string; version?: string; offline?: boolean; caps: Caps; make: () => AgentAdapter };
export type DetectResult = { agents: Found[]; probes: AgentProbe[] };

export interface DetectOpts {
  env?: NodeJS.ProcessEnv;
  /** Override fallback bin dirs (tests); defaults to common user/system bin dirs. */
  extraDirs?: readonly string[];
  /** Override SDK bundled check (tests). */
  sdkBundled?: () => string | undefined;
  /** Override SDK platform native binary check (tests). Defaults to `sdkHasBundledBinary`, or `true` when `sdkBundled` is mocked without `sdkHasBinary`. */
  sdkHasBinary?: () => boolean;
  /** Override version probe (tests). */
  probeVersion?: (bin: string, args?: string[]) => string | undefined;
}

/** Common local CLI install locations missed when launched from a macOS .app or minimal launchd PATH. */
export function commonBinDirs(home = homedir()): string[] {
  if (process.platform === "win32") {
    return [join(home, ".local", "bin"), join(home, "AppData", "Roaming", "npm")];
  }
  return [
    join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".npm-global", "bin"),
  ];
}

/** Preserve existing PATH order, appending common local bin dirs and the current node dir if missing. */
export function augmentedPath(env: NodeJS.ProcessEnv = process.env, extraDirs?: readonly string[]): string {
  const home = env.HOME || env.USERPROFILE || homedir();
  const base = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const extras = extraDirs ? [...extraDirs] : [...commonBinDirs(home), dirname(process.execPath)];
  const seen = new Set(base);
  const out = [...base];
  for (const d of extras) {
    if (!d || seen.has(d)) continue;
    seen.add(d);
    out.push(d);
  }
  return out.join(delimiter);
}

function isExecutableFile(p: string): boolean {
  try {
    const st = statSync(p);
    if (!st.isFile()) return false;
    if (process.platform === "win32") return true;
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function expandHome(p: string, env: NodeJS.ProcessEnv): string {
  if (p === "~") return env.HOME || env.USERPROFILE || homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return join(env.HOME || env.USERPROFILE || homedir(), p.slice(2));
  }
  return p;
}

/** Resolve a binary by explicit path or across PATH + common local bin dirs, returning an absolute path when found. */
export function onPath(bin: string, opts?: { env?: NodeJS.ProcessEnv; extraDirs?: readonly string[] }): string | undefined {
  const env = opts?.env ?? process.env;
  const trimmed = bin.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes("/") || (process.platform === "win32" && trimmed.includes("\\"))) {
    const full = resolve(expandHome(trimmed, env));
    return existsSync(full) && isExecutableFile(full) ? full : undefined;
  }
  const dirs = augmentedPath(env, opts?.extraDirs).split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, `${trimmed}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return undefined;
}

function version(bin: string, args: string[] = [], env: NodeJS.ProcessEnv = process.env, extraDirs?: readonly string[]): string | undefined {
  const r = spawnSync(bin, [...args, "--version"], {
    encoding: "utf8",
    timeout: 10_000,
    env: {
      PATH: augmentedPath(env, extraDirs),
      HOME: env.HOME ?? homedir(),
      ...(env.USERPROFILE ? { USERPROFILE: env.USERPROFILE } : {}),
    },
  });
  const m = /\d+\.\d+\.\d+[\w.-]*/.exec(`${r.stdout ?? ""}\n${r.stderr ?? ""}`);
  return r.status === 0 && m ? m[0] : undefined;
}

/** Pure-JS @anthropic-ai/claude-agent-sdk version, resolved via its exported entry point to avoid Node `exports` errors on `./package.json`. */
export function sdkBundled(): string | undefined {
  try {
    const entry = fileURLToPath(import.meta.resolve("@anthropic-ai/claude-agent-sdk"));
    const pkg = JSON.parse(readFileSync(join(dirname(entry), "package.json"), "utf8")) as { version?: string };
    return pkg.version ? `sdk ${pkg.version}` : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the SDK's optional platform native binary package is installed alongside the pure-JS SDK shell. */
export function sdkHasBundledBinary(): boolean {
  const platform = process.platform;
  const arch = process.arch;
  const binName = platform === "win32" ? "claude.exe" : "claude";
  const pkgs = platform === "linux"
    ? [`@anthropic-ai/claude-agent-sdk-linux-${arch}`, `@anthropic-ai/claude-agent-sdk-linux-${arch}-musl`]
    : [`@anthropic-ai/claude-agent-sdk-${platform}-${arch}`];
  try {
    const entry = fileURLToPath(import.meta.resolve("@anthropic-ai/claude-agent-sdk"));
    const req = createRequire(entry);
    for (const pkg of pkgs) {
      try {
        const p = req.resolve(`${pkg}/${binName}`);
        if (existsSync(p)) return true;
      } catch { /* try next candidate */ }
    }
    return false;
  } catch {
    return false;
  }
}

/** Probe all built-in (`agy`, `claude`, `codex`, `pi`) and configured ACP executors, returning ready adapters + full probes. */
export function detectAll(conf: NodeConf, stateDir: string, opts: DetectOpts = {}): DetectResult {
  const env = opts.env ?? process.env;
  const ag = conf.agents ?? {};
  const want = (k: string) => !conf.only || conf.only.includes(k) || conf.only.includes(k.split(":")[0]!);
  const find = (b: string) => onPath(b, { env, extraDirs: opts.extraDirs });
  const ver = (bin: string, args: string[] = []) => (opts.probeVersion ? opts.probeVersion(bin, args) : version(bin, args, env, opts.extraDirs));
  const checkSdk = opts.sdkBundled ?? sdkBundled;
  const checkSdkBinary = opts.sdkHasBinary ?? (opts.sdkBundled ? () => true : sdkHasBundledBinary);
  const agents: Found[] = [];
  const probes: AgentProbe[] = [];
  const workerExec = conf.linux?.worker_exec;

  // 1. agy (first-class Antigravity ACP adapter; supports restricted offline lens sessions)
  if (want("agy")) {
    const bin = find(ag.agy?.bin ?? "agy");
    if (bin) {
      const customArgs = ag.agy?.args?.length ? ag.agy.args : undefined;
      const cmdArgs = customArgs ?? ["acp", "--stdio"];
      const v = ver(bin, customArgs ?? []);
      const acpOpts = {
        name: "agy",
        kind: "agy",
        cmd: [bin, ...cmdArgs],
        offlineArgs: AGY_OFFLINE_ARGS,
        ...(ag.agy?.model ? { model: ag.agy.model } : {}),
      };
      agents.push({
        kind: "agy",
        ...(v ? { version: v } : {}),
        offline: true,
        caps: acpAdapter(acpOpts).caps(),
        make: () => acpAdapter(acpOpts),
      });
      probes.push({ kind: "agy", available: true, ...(v ? { version: v } : {}), bin, offline: true });
    } else {
      probes.push({
        kind: "agy",
        available: false,
        offline: true,
        reason: ag.agy?.bin
          ? `未找到配置的 agy 路径：${ag.agy.bin}`
          : "未在 PATH 或常见本机目录找到 agy CLI（安装 Antigravity CLI 并登录后即可使用）",
      });
    }
  } else {
    probes.push({ kind: "agy", available: false, offline: true, reason: "未在 node.yaml 的 only 列表中启用" });
  }

  // 2. claude (Claude Agent SDK; supports restricted offline lens sessions)
  if (want("claude")) {
    const bin = find(ag.claude?.bin ?? "claude");
    const sdk = checkSdk();
    if (sdk && (bin || checkSdkBinary())) {
      const v = (bin ? ver(bin) : undefined) ?? sdk;
      agents.push({
        kind: "claude",
        ...(v ? { version: v } : {}),
        offline: true,
        caps: claudeAdapter().caps(),
        make: () => claudeAdapter({ ...(bin ? { bin } : {}), ...(ag.claude?.model ? { model: ag.claude.model } : {}), ...(workerExec ? { workerExec } : {}) }),
      });
      probes.push({ kind: "claude", available: true, ...(v ? { version: v } : {}), ...(bin ? { bin } : {}), offline: true });
    } else if (sdk) {
      probes.push({
        kind: "claude",
        available: false,
        offline: true,
        reason: ag.claude?.bin
          ? `未找到配置的 claude 路径：${ag.claude.bin}`
          : "未在 PATH 或常见本机目录找到 claude CLI（安装 Claude Code CLI 后即可使用）",
      });
    } else if (bin) {
      const v = ver(bin);
      probes.push({
        kind: "claude",
        available: false,
        ...(v ? { version: v } : {}),
        bin,
        offline: true,
        reason: "找到 claude CLI，但缺少 @anthropic-ai/claude-agent-sdk（可切换 agy / codex / pi 或由本机 launchd 节点运行）",
      });
    } else {
      probes.push({
        kind: "claude",
        available: false,
        offline: true,
        reason: ag.claude?.bin
          ? `未找到配置的 claude 路径（${ag.claude.bin}），且缺少 @anthropic-ai/claude-agent-sdk`
          : "未检测到 claude CLI 与 @anthropic-ai/claude-agent-sdk",
      });
    }
  } else {
    probes.push({ kind: "claude", available: false, offline: true, reason: "未在 node.yaml 的 only 列表中启用" });
  }

  // 3. codex
  if (want("codex")) {
    const bin = find(ag.codex?.bin ?? "codex");
    if (bin) {
      const args = ag.codex?.args ?? [];
      const v = ver(bin, args);
      agents.push({
        kind: "codex",
        ...(v ? { version: v } : {}),
        offline: false,
        caps: codexAdapter({ bin }).caps(),
        make: () => codexAdapter({ bin, args, ...(ag.codex?.model ? { model: ag.codex.model } : {}) }),
      });
      probes.push({ kind: "codex", available: true, ...(v ? { version: v } : {}), bin, offline: false });
    } else {
      probes.push({
        kind: "codex",
        available: false,
        offline: false,
        reason: ag.codex?.bin ? `未找到配置的 codex 路径：${ag.codex.bin}` : "未在 PATH 或常见本机目录找到 codex CLI",
      });
    }
  } else {
    probes.push({ kind: "codex", available: false, offline: false, reason: "未在 node.yaml 的 only 列表中启用" });
  }

  // 4. pi
  if (want("pi")) {
    const bin = find(ag.pi?.bin ?? "pi");
    if (bin) {
      const args = ag.pi?.args ?? [];
      const v = ver(bin, args);
      const sessionDir = join(stateDir, "pi");
      agents.push({
        kind: "pi",
        ...(v ? { version: v } : {}),
        offline: false,
        caps: piAdapter({ bin, sessionDir }).caps(),
        make: () => piAdapter({ bin, args, sessionDir }),
      });
      probes.push({ kind: "pi", available: true, ...(v ? { version: v } : {}), bin, offline: false });
    } else {
      probes.push({
        kind: "pi",
        available: false,
        offline: false,
        reason: ag.pi?.bin ? `未找到配置的 pi 路径：${ag.pi.bin}` : "未在 PATH 或常见本机目录找到 pi CLI",
      });
    }
  } else {
    probes.push({ kind: "pi", available: false, offline: false, reason: "未在 node.yaml 的 only 列表中启用" });
  }

  // 5. Custom ACP entries
  for (const x of ag.acp ?? []) {
    const kind = `acp:${x.name}`;
    const cmd = argv(x.cmd);
    if (!want(kind)) {
      probes.push({ kind, available: false, offline: false, reason: "未在 node.yaml 的 only 列表中启用" });
      continue;
    }
    const resolved = cmd[0] ? find(cmd[0]) : undefined;
    if (!resolved) {
      probes.push({ kind, available: false, offline: false, reason: cmd[0] ? `未找到 ACP 命令：${cmd[0]}` : "未配置 ACP 启动命令" });
      continue;
    }
    const fullCmd = [resolved, ...cmd.slice(1)];
    agents.push({ kind, offline: false, caps: acpAdapter({ name: x.name, cmd: fullCmd }).caps(), make: () => acpAdapter({ name: x.name, cmd: fullCmd }) });
    probes.push({ kind, available: true, bin: resolved, offline: false });
  }

  return { agents, probes };
}

/** Backwards-compatible wrapper returning only ready adapters. */
export function detect(conf: NodeConf, stateDir: string): Found[] {
  return detectAll(conf, stateDir).agents;
}
