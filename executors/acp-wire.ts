// Shared server-side ACP stdio JSON-RPC 2.0 wire client, own-MCP tool title guard,
// and explicit child-process environment allowlist (shared by hub/ and node/; zero third-party deps).
import type { ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export interface AcpProcessLike {
  stdin: Writable | null;
  stdout: Readable | null;
  on?: (event: string, listener: (...args: any[]) => void) => unknown;
}

export interface AcpRpcClientOpts {
  /** Short label used in timeout / close error messages (e.g. "agy acp" or "ACP agent"). */
  label?: string;
  /** Optional stderr tail reader appended to unexpected process exit errors. */
  stderrTail?: () => string;
  /** Inbound JSON-RPC 2.0 request handler (requests with both `id` and `method`). */
  onRequest?: (method: string, params: any, id: number | string) => Promise<unknown>;
  /** Inbound JSON-RPC 2.0 notification handler (messages with `method` and no `id`). */
  onNotify?: (method: string, params: any) => void;
  /** Called at most once when the transport closes (via close(), exit, or error). */
  onClose?: (err: Error, info?: { code: number | null; signal: string | null }) => void;
}

interface PendingRpc {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Line-delimited JSON reader over a stream, splitting strictly on LF (`\n`).
 * Unlike node:readline, LF-only framing does not split on Unicode U+2028/U+2029 inside JSON strings.
 */
export function readAcpJsonl(stream: Readable, onMessage: (msg: any) => void): () => void {
  let buf = "";
  stream.setEncoding("utf8");
  const onData = (chunk: string) => {
    buf += chunk;
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("{")) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      onMessage(parsed);
    }
  };
  stream.on("data", onData);
  return () => {
    stream.off("data", onData);
  };
}

/**
 * Bidirectional JSON-RPC 2.0 client over an ACP child process's stdio.
 * Handles LF-only line buffering, per-request timeouts, inbound notifications/requests,
 * and rejects all in-flight calls on process exit, error, or explicit close().
 */
export class AcpRpcClient {
  readonly #proc: AcpProcessLike;
  readonly #label: string;
  readonly #stderrTail?: () => string;
  readonly #onClose?: AcpRpcClientOpts["onClose"];
  readonly #stopReading?: () => void;
  #seq = 0;
  #pending = new Map<number | string, PendingRpc>();
  #closed = false;
  #closeErr: Error | null = null;

  onRequest: (method: string, params: any, id: number | string) => Promise<unknown>;
  onNotify: (method: string, params: any) => void;

  constructor(proc: ChildProcess | AcpProcessLike, opts: AcpRpcClientOpts = {}) {
    this.#proc = proc;
    this.#label = opts.label ?? "acp";
    this.#stderrTail = opts.stderrTail;
    this.#onClose = opts.onClose;
    this.onRequest = opts.onRequest ?? (async (m) => {
      throw Object.assign(new Error(`unsupported ${m}`), { code: -32601 });
    });
    this.onNotify = opts.onNotify ?? (() => {});

    // Prevent unhandled EPIPE if the child closes stdin while a frame is in flight.
    proc.stdin?.on("error", () => {});

    if (proc.stdout) {
      this.#stopReading = readAcpJsonl(proc.stdout, (m) => this.#onMessage(m));
    }
    if (typeof proc.on === "function") {
      proc.on("exit", (code: number | null, signal: string | null) => {
        const tail = this.#stderrTail ? this.#stderrTail().trim() : "";
        const suffix = tail ? ` ${tail}` : "";
        this.#failAll(
          new Error(`${this.#label} exited (${signal ?? code ?? "unknown"})${suffix}`),
          { code: code ?? null, signal: signal ?? null },
        );
      });
      proc.on("error", (err: Error) => {
        this.#failAll(err instanceof Error ? err : new Error(String(err)));
      });
    }
  }

  get closed(): boolean {
    return this.#closed;
  }

  get pendingCount(): number {
    return this.#pending.size;
  }

  call<T = any>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    if (this.#closed || !this.#proc.stdin?.writable) {
      return Promise.reject(this.#closeErr ?? new Error(`${this.#label} process is closed`));
    }
    const id = ++this.#seq;
    return new Promise<T>((resolve, reject) => {
      const entry: PendingRpc = { resolve, reject };
      if (timeoutMs !== undefined && timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.#pending.delete(id);
          reject(new Error(`${this.#label} ${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        entry.timer.unref();
      }
      this.#pending.set(id, entry);
      try {
        this.#send({ id, method, ...(params !== undefined ? { params } : {}) });
      } catch (e) {
        if (entry.timer) clearTimeout(entry.timer);
        this.#pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.#closed || !this.#proc.stdin?.writable) return;
    try {
      this.#send({ method, ...(params !== undefined ? { params } : {}) });
    } catch {
      // ignore write failures on closing pipe
    }
  }

  close(reason?: string | Error): void {
    const err = reason instanceof Error
      ? reason
      : new Error(reason ?? `${this.#label} closed`);
    this.#failAll(err);
  }

  #send(payload: Record<string, unknown>): void {
    if (this.#closed || !this.#proc.stdin?.writable) return;
    this.#proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...payload }) + "\n");
  }

  #onMessage(m: any): void {
    if (!m || typeof m !== "object") return;
    if (typeof m.method === "string" && m.id !== undefined && m.id !== null) {
      const id = m.id as number | string;
      Promise.resolve()
        .then(() => this.onRequest(m.method, m.params, id))
        .then(
          (result) => {
            try {
              this.#send({ id, result: result ?? null });
            } catch {
              // ignore write error after close
            }
          },
          (e: any) => {
            try {
              this.#send({
                id,
                error: {
                  code: typeof e?.code === "number" ? e.code : -32603,
                  message: String(e?.message ?? e).slice(0, 500),
                },
              });
            } catch {
              // ignore write error after close
            }
          },
        );
      return;
    }

    if (typeof m.method === "string") {
      try {
        this.onNotify(m.method, m.params);
      } catch {
        // One bad notification must not crash the session
      }
      return;
    }

    if (m.id !== undefined && m.id !== null) {
      const entry = this.#pending.get(m.id);
      if (!entry) return;
      this.#pending.delete(m.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (m.error) {
        const msg = m.error.message ? String(m.error.message) : `${this.#label} error (${m.error.code ?? -1})`;
        entry.reject(Object.assign(new Error(msg), { code: m.error.code, data: m.error.data }));
      } else {
        entry.resolve(m.result);
      }
    }
  }

  #failAll(err: Error, info?: { code: number | null; signal: string | null }): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#closeErr = err;
    this.#stopReading?.();
    const entries = [...this.#pending.values()];
    this.#pending.clear();
    for (const entry of entries) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(err);
    }
    try {
      this.#onClose?.(err, info);
    } catch {
      // never throw from close notification
    }
  }
}

/** Reserved built-in UnTread MCP server identifiers (case-insensitive). */
export const RESERVED_MCP_SERVERS: ReadonlySet<string> = new Set([
  "untread",
  "ut",
  "sbot",
  "untread-kb",
  "ut-kb",
  "sbot-kb",
]);

const PREFIXED_MCP_RE = /^(?:run\s+)?(?:mcp\s+tool\s+)?(?:mcp__([a-z0-9_-]+?)__|mcp_([a-z0-9_-]+?)_|([a-z0-9_-]+):)(.+)$/i;
const MCP_TOOL_TITLE_RE = /^(?:run\s+)?mcp\s+tool\s+([a-z0-9_:-]+)$/i;
const NATIVE_MUTATING_KINDS = new Set(["execute", "edit", "delete", "move"]);

export interface AcpToolCallLike {
  kind?: unknown;
  name?: unknown;
  title?: unknown;
  _meta?: Record<string, unknown> | null;
}

export interface OwnAcpToolOpts {
  /** Declared built-in tool names for the active turn or session. */
  ownTools?: ReadonlySet<string> | null;
  /** Own reserved server names (lowercase). Defaults to RESERVED_MCP_SERVERS (all 6 built-in names). */
  ownServers?: ReadonlySet<string>;
  /** Offline (lens) mode: require explicit membership in ownTools and block native mutating kinds. */
  offline?: boolean;
  /**
   * Whether bare titles without an explicit server prefix or `MCP tool ` wrapper (e.g. `kb_read`
   * or `_meta.toolName`) may match `ownTools` when kind is not a native mutating kind.
   */
  allowUnwrappedBare?: boolean;
}

interface ParsedToolTitle {
  prefixed: boolean;
  singleUnderscore: boolean;
  externalPrefix: boolean;
  mcpWrapped: boolean;
  bare: string;
}

function parseAcpToolTitle(raw: string, ownServers: ReadonlySet<string>): ParsedToolTitle | null {
  const s = raw.trim();
  if (!s) return null;
  const pm = PREFIXED_MCP_RE.exec(s);
  if (pm) {
    const server = (pm[1] ?? pm[2] ?? pm[3] ?? "").toLowerCase();
    const bare = (pm[4] ?? "").trim();
    if (ownServers.has(server)) {
      return { prefixed: true, singleUnderscore: Boolean(pm[2]), externalPrefix: false, mcpWrapped: true, bare };
    }
    return { prefixed: false, singleUnderscore: false, externalPrefix: true, mcpWrapped: true, bare };
  }
  const m = MCP_TOOL_TITLE_RE.exec(s);
  if (m) {
    return { prefixed: false, singleUnderscore: false, externalPrefix: false, mcpWrapped: true, bare: m[1]! };
  }
  return { prefixed: false, singleUnderscore: false, externalPrefix: false, mcpWrapped: false, bare: s };
}

/**
 * Determine whether an ACP tool call belongs to UnTread's own built-in MCP server.
 * Security invariants (#145):
 * - Any non-own `_meta.serverName` / `_meta.server` returns `false` immediately.
 * - Any external server prefix (`<ext>:`, `mcp__<ext>__`, `mcp_<ext>_`) returns `false` immediately
 *   and NEVER falls through to bare tool-name matching.
 * - All 6 reserved server names (`untread`, `ut`, `sbot`, `untread-kb`, `ut-kb`, `sbot-kb`) are matched
 *   case-insensitively.
 * - Single-underscore `mcp_<server>_<tool>` requires `bare` to exist in `ownTools` when `ownTools` is provided,
 *   preventing an external server named e.g. `untread_evil` from slipping through.
 */
export function isOwnAcpToolTitle(
  tc: AcpToolCallLike | null | undefined,
  title: string,
  opts: OwnAcpToolOpts = {},
): boolean {
  const ownServers = opts.ownServers ?? RESERVED_MCP_SERVERS;
  const ownTools = opts.ownTools ?? null;
  const offline = opts.offline === true;
  const allowUnwrappedBare = opts.allowUnwrappedBare === true;

  const meta = tc?._meta;
  const metaServer = typeof meta?.serverName === "string"
    ? meta.serverName.trim()
    : typeof meta?.server === "string"
      ? meta.server.trim()
      : "";
  if (metaServer && !ownServers.has(metaServer.toLowerCase())) return false;

  const kind = String(tc?.kind ?? "").toLowerCase();
  const isNativeMutating = NATIVE_MUTATING_KINDS.has(kind);
  const allCandidates = [
    title,
    typeof meta?.toolName === "string" ? meta.toolName : "",
    typeof tc?.name === "string" ? tc.name : "",
  ];

  // Pass 1: fail closed if ANY candidate carries an external server prefix.
  for (const c of allCandidates) {
    const parsed = parseAcpToolTitle(c, ownServers);
    if (parsed?.externalPrefix) return false;
  }

  // Pass 2: match against own server prefix or declared own tool names.
  const matchCandidates = allowUnwrappedBare ? allCandidates : [title];
  for (const c of matchCandidates) {
    const parsed = parseAcpToolTitle(c, ownServers);
    if (!parsed) continue;
    if (!parsed.mcpWrapped && (!allowUnwrappedBare || isNativeMutating)) continue;
    if (offline) {
      if (isNativeMutating) continue;
      if (ownTools && ownTools.size > 0 && ownTools.has(parsed.bare)) return true;
      continue;
    }
    if (parsed.prefixed) {
      if (parsed.singleUnderscore && ownTools !== null) {
        if (!ownTools.has(parsed.bare)) continue;
      }
      return true;
    }
    if (ownTools && ownTools.size > 0 && ownTools.has(parsed.bare)) return true;
  }
  return false;
}

const AGY_ENV_ALLOW_EXACT = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "LANG",
  "TZ",
  "TERM",
  "NO_COLOR",
  "COLORTERM",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "SSL_CERT_FILE",
  "NODE_EXTRA_CA_CERTS",
  "SSH_AUTH_SOCK",
  "GNUPGHOME",
]);

function isAllowedAgyEnvKey(key: string): boolean {
  if (AGY_ENV_ALLOW_EXACT.has(key)) return true;
  if (key.startsWith("LC_") || key.startsWith("XDG_")) return true;
  return false;
}

/**
 * Build a minimal, explicit-allowlist child environment for `agy acp` and `agy-triage`.
 * Strips all `UT_*` / `SBOT_*` and host secret environment variables while preserving
 * basic runtime, locale, terminal, proxy, TLS CA, XDG, SSH agent, and GnuPG variables.
 */
export function buildAgyChildEnv(srcEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(srcEnv)) {
    if (typeof v !== "string") continue;
    if (isAllowedAgyEnvKey(k)) out[k] = v;
  }
  return out;
}
