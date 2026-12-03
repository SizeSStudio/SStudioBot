// Node-side pure MCP translation, host native MCP name detection, dedupe, host_env_refs resolution, and 0600 Claude temp config lifecycle (#145).
// Strictly imports only Node stdlib + protocol/node/v1.ts (zero hub/ dependency, satisfies import-check).
// Never logs, persists resolved env values, or exposes secrets.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ExternalMcpServer } from "../../../protocol/node/v1.ts";

/** Reserved built-in bridge names that external MCP entries must NEVER shadow (case-insensitive). */
export const RESERVED_MCP_IDS: ReadonlySet<string> = new Set([
  "untread",
  "ut",
  "sbot",
  "untread-kb",
  "ut-kb",
  "sbot-kb",
]);
/** Strict server ID pattern preventing config-key injection (especially Codex `mcp_servers.<id>.*`). */
export const MCP_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const FORBIDDEN_HOST_ENV = new Set(["FEISHU_APP_ID", "FEISHU_APP_SECRET", "RELAY_TOKEN"]);
const SENSITIVE_ENV_KEY_RE = /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|COOKIE|CREDENTIAL|AUTH)/i;
const SENSITIVE_HEADER_KEY_RE = /^(?:authorization|cookie|x-api-key|api-key)$/i;
const CODEX_MCP_HEADER_RE = /^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]/gm;
const CLAUDE_TMP_PREFIX = "claude-mcp-";

export function isValidExternalMcpId(id: string | undefined | null): id is string {
  return typeof id === "string" && MCP_NAME_RE.test(id) && !RESERVED_MCP_IDS.has(id.toLowerCase());
}

/**
 * Strip any resolved secrets (`bearer_token`, sensitive env keys, auth headers) and validate IDs before persisting
 * raw MCP specs into `sessions.json`. Only static non-secret `env`, `headers`, and `host_env_refs` key names are
 * retained — NEVER resolved secret values.
 */
export function sanitizeMcpSpecsForStorage(servers: readonly ExternalMcpServer[] | undefined): ExternalMcpServer[] | undefined {
  if (!servers || servers.length === 0) return undefined;
  const out: ExternalMcpServer[] = [];
  const seen = new Set<string>();
  for (const s of servers) {
    if (!isValidExternalMcpId(s?.id)) continue;
    const low = s.id.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    const safeRefs = (s.host_env_refs ?? []).filter(
      (n) => ENV_NAME_RE.test(n) && !FORBIDDEN_HOST_ENV.has(n) && !/^(?:FCM_|UT_|SBOT_)/.test(n),
    );
    const safeEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.env ?? {})) {
      if (!SENSITIVE_ENV_KEY_RE.test(k)) safeEnv[k] = v;
    }
    const safeHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.headers ?? {})) {
      if (!SENSITIVE_HEADER_KEY_RE.test(k)) safeHeaders[k] = v;
    }
    out.push({
      id: s.id,
      transport: s.transport,
      ...(s.command ? { command: s.command } : {}),
      ...(s.args?.length ? { args: [...s.args] } : {}),
      ...(Object.keys(safeEnv).length ? { env: safeEnv } : {}),
      ...(safeRefs.length ? { host_env_refs: safeRefs } : {}),
      ...(s.url ? { url: s.url } : {}),
      ...(Object.keys(safeHeaders).length ? { headers: safeHeaders } : {}),
      ...(s.write_capable ? { write_capable: true } : {}),
    });
  }
  return out.length ? out : undefined;
}

/**
 * Resolve node-local `host_env_refs` from the node's own sanitized `childEnv()` at session spawn / revive time.
 * Re-validates `RESERVED_MCP_IDS` & `MCP_NAME_RE` and returns fresh memory-only copies (never mutates stored specs).
 */
export function resolveNodeExternalMcp(
  specs: readonly ExternalMcpServer[] | undefined,
  nodeHostEnv: Readonly<Record<string, string | undefined>>,
): ExternalMcpServer[] {
  if (!specs || specs.length === 0) return [];
  const out: ExternalMcpServer[] = [];
  const seen = new Set<string>();
  for (const s of specs) {
    if (!isValidExternalMcpId(s?.id)) continue;
    const low = s.id.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    const mergedEnv: Record<string, string> = { ...(s.env ?? {}) };
    for (const key of s.host_env_refs ?? []) {
      if (!ENV_NAME_RE.test(key) || FORBIDDEN_HOST_ENV.has(key) || /^(?:FCM_|UT_|SBOT_)/.test(key)) continue;
      const val = nodeHostEnv[key];
      if (typeof val === "string" && val.length > 0) mergedEnv[key] = val;
    }
    out.push({
      id: s.id,
      transport: s.transport,
      ...(s.command ? { command: s.command } : {}),
      ...(s.args?.length ? { args: [...s.args] } : {}),
      ...(Object.keys(mergedEnv).length ? { env: mergedEnv } : {}),
      ...(s.url ? { url: s.url } : {}),
      ...(s.headers && Object.keys(s.headers).length ? { headers: { ...s.headers } } : {}),
      ...(s.bearer_token ? { bearer_token: s.bearer_token } : {}),
      ...(s.write_capable ? { write_capable: true } : {}),
    });
  }
  return out;
}

/**
 * Read-only detection of native MCP server key names already installed in an engine's local config.
 * Reads key names ONLY — never reads, stores, or logs any credential values inside those configs.
 */
export function detectNativeMcpNames(engineKind: string, homeDir = homedir()): Set<string> {
  const names = new Set<string>();
  try {
    if (engineKind === "agy") {
      const p = join(homeDir, ".gemini", "config", "mcp_config.json");
      if (!existsSync(p)) return names;
      const parsed = JSON.parse(readFileSync(p, "utf8")) as { mcpServers?: Record<string, unknown> };
      if (parsed?.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)) {
        for (const k of Object.keys(parsed.mcpServers)) names.add(k);
      }
      return names;
    }
    if (engineKind === "claude") {
      const p = join(homeDir, ".claude.json");
      if (!existsSync(p)) return names;
      const parsed = JSON.parse(readFileSync(p, "utf8")) as { mcpServers?: Record<string, unknown> };
      if (parsed?.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)) {
        for (const k of Object.keys(parsed.mcpServers)) names.add(k);
      }
      return names;
    }
    if (engineKind === "codex") {
      const p = join(homeDir, ".codex", "config.toml");
      if (!existsSync(p)) return names;
      const text = readFileSync(p, "utf8");
      CODEX_MCP_HEADER_RE.lastIndex = 0;
      for (let m: RegExpExecArray | null; (m = CODEX_MCP_HEADER_RE.exec(text)) !== null; ) {
        const key = (m[1] ?? m[2] ?? "").trim();
        if (key) names.add(key);
      }
      return names;
    }
  } catch {
    // ignore missing or malformed host config files
  }
  return names;
}

/**
 * Filter reserved built-in names (case-insensitive), enforce strict `MCP_NAME_RE`, deduplicate by lowercase `id`,
 * and apply `conflict_policy` against host native MCP names.
 */
export function dedupeExternalMcp(
  servers: readonly ExternalMcpServer[] | undefined,
  nativeNames: ReadonlySet<string>,
  policy: "untread" | "native" = "untread",
): ExternalMcpServer[] {
  if (!servers || servers.length === 0) return [];
  const seen = new Set<string>();
  const out: ExternalMcpServer[] = [];
  for (const s of servers) {
    if (!isValidExternalMcpId(s?.id)) continue;
    const low = s.id.toLowerCase();
    if (seen.has(low)) continue;
    if (policy === "native" && nativeNames.has(s.id)) continue;
    seen.add(low);
    out.push(s);
  }
  return out;
}

/** Translate external MCP entries into ACP `session/new` / `session/resume` / `session/load` format. */
export function toAcpExternalMcpServers(servers: readonly ExternalMcpServer[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const s of servers) {
    if (!isValidExternalMcpId(s?.id)) continue;
    if (s.transport === "stdio") {
      if (!s.command) continue;
      out.push({
        name: s.id,
        command: s.command,
        args: s.args ?? [],
        env: Object.entries(s.env ?? {}).map(([name, value]) => ({ name, value })),
      });
    } else if (s.transport === "http") {
      if (!s.url) continue;
      const headers: Record<string, string> = { ...(s.headers ?? {}) };
      if (s.bearer_token) headers.Authorization = `Bearer ${s.bearer_token}`;
      out.push({
        type: "http",
        name: s.id,
        url: s.url,
        headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      });
    }
  }
  return out;
}

/**
 * Atomically write a 0600 temporary `--mcp-config` JSON file for Claude Code.
 * Credentials stay inside the 0600 temp file (never on CLI argv) and are removed idempotently via `cleanup()`.
 */
export function writeClaudeMcpTempFile(
  tempRootDir: string | undefined,
  servers: readonly ExternalMcpServer[],
): { filePath: string; cleanup: () => void } {
  const mcpServers: Record<string, Record<string, unknown>> = {};
  for (const s of servers) {
    if (!isValidExternalMcpId(s?.id)) continue;
    if (s.transport === "stdio") {
      if (!s.command) continue;
      mcpServers[s.id] = {
        type: "stdio",
        command: s.command,
        args: s.args ?? [],
        ...(s.env && Object.keys(s.env).length ? { env: s.env } : {}),
      };
    } else if (s.transport === "http") {
      if (!s.url) continue;
      const headers: Record<string, string> = { ...(s.headers ?? {}) };
      if (s.bearer_token) headers.Authorization = `Bearer ${s.bearer_token}`;
      mcpServers[s.id] = {
        type: "http",
        url: s.url,
        ...(Object.keys(headers).length ? { headers } : {}),
      };
    }
  }

  let ownDir: string | undefined;
  let filePath: string;
  if (tempRootDir) {
    mkdirSync(tempRootDir, { recursive: true, mode: 0o700 });
    filePath = join(
      tempRootDir,
      `${CLAUDE_TMP_PREFIX}${process.pid}-${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.json`,
    );
  } else {
    ownDir = mkdtempSync(join(tmpdir(), "ut-claude-mcp-"));
    filePath = join(ownDir, "mcp.json");
  }

  const fd = openSync(filePath, "wx", 0o600);
  try {
    writeSync(fd, JSON.stringify({ mcpServers }), undefined, "utf8");
  } catch (e) {
    try { closeSync(fd); } catch { /* ignore */ }
    try { rmSync(filePath, { force: true }); } catch { /* ignore */ }
    if (ownDir) try { rmSync(ownDir, { recursive: true, force: true }); } catch { /* ignore */ }
    throw e;
  }
  closeSync(fd);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { rmSync(filePath, { force: true }); } catch { /* already gone */ }
    if (ownDir) try { rmSync(ownDir, { recursive: true, force: true }); } catch { /* already gone */ }
  };

  return { filePath, cleanup };
}

/** Sweep orphan `claude-mcp-*.json` files left behind by a prior node crash. */
export function sweepOrphanMcpTempFiles(tempRootDir: string): number {
  if (!existsSync(tempRootDir)) return 0;
  let removed = 0;
  try {
    for (const entry of readdirSync(tempRootDir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (!entry.name.startsWith(CLAUDE_TMP_PREFIX) || !entry.name.endsWith(".json")) continue;
      try {
        rmSync(join(tempRootDir, entry.name), { force: true });
        removed++;
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return removed;
}

/**
 * Translate external MCP entries into Codex `app-server` `thread/start` / `thread/resume` `params.config`
 * plus process-scoped `extraEnv` for HTTP bearer tokens (`bearer_token_env_var`).
 * Re-validates `MCP_NAME_RE` and `RESERVED_MCP_IDS` before expanding any `mcp_servers.<id>.*` key.
 */
export function toCodexMcpConfig(servers: readonly ExternalMcpServer[]): {
  config: Record<string, unknown>;
  extraEnv: Record<string, string>;
} {
  const config: Record<string, unknown> = {};
  const extraEnv: Record<string, string> = {};
  for (const s of servers) {
    if (!isValidExternalMcpId(s?.id)) continue;
    if (s.transport === "stdio") {
      if (!s.command) continue;
      config[`mcp_servers.${s.id}.command`] = s.command;
      config[`mcp_servers.${s.id}.args`] = s.args ?? [];
      config[`mcp_servers.${s.id}.env`] = s.env ?? {};
    } else if (s.transport === "http") {
      if (!s.url) continue;
      config[`mcp_servers.${s.id}.url`] = s.url;
      if (s.headers && Object.keys(s.headers).length) {
        config[`mcp_servers.${s.id}.http_headers`] = s.headers;
      }
      if (s.bearer_token) {
        const envKey = `UT_MCP_BEARER_${s.id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
        config[`mcp_servers.${s.id}.bearer_token_env_var`] = envKey;
        extraEnv[envKey] = s.bearer_token;
      }
    }
  }
  return { config, extraEnv };
}

/** Translate stdio external MCP entries into the list expected by `pi-ext.ts` (`UT_NODE_PI_EXTRA_MCP`). */
export function toPiExtraMcpList(servers: readonly ExternalMcpServer[]): {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}[] {
  const out: { name: string; command: string; args: string[]; env: Record<string, string> }[] = [];
  for (const s of servers) {
    if (!isValidExternalMcpId(s?.id)) continue;
    if (s.transport !== "stdio" || !s.command) continue;
    out.push({
      name: s.id,
      command: s.command,
      args: s.args ?? [],
      env: s.env ?? {},
    });
  }
  return out;
}

/** Extract the set of MCP server IDs marked `write_capable: true`. */
export function writeCapableMcpSet(servers: readonly ExternalMcpServer[] | undefined): Set<string> | undefined {
  if (!servers || servers.length === 0) return undefined;
  const set = new Set<string>();
  for (const s of servers) if (s.write_capable) set.add(s.id);
  return set.size ? set : undefined;
}
