// Read-only upstream LLM endpoint connectivity probe & model discovery (POST /api/v1/models/probe).
// Supports both saved endpoints from models.yaml and unsaved draft configs from the client's Add Provider wizard.
// Security invariants:
//   - Mode A (saved `endpoint`): reads base_url/auth/key_ref strictly from models.yaml; refuses base_url override
//     or mismatched key_ref (prevents Secret Exfiltration Oracle).
//   - Mode B (unsaved draft, no `endpoint`): strictly refuses `key_ref` and `secret:` URLs (403); accepts only
//     ephemeral `api_key` (loopback hosts allow empty key for local Ollama/LM Studio).
//   - `redirect: "error"` prevents 30x redirect credential leakage; probes using stored secrets refuse non-loopback
//     private/link-local/metadata IPs (RFC1918, 169.254.0.0/16, fc00::/7, fe80::/10).
//   - Only http(s) URLs with no embedded userinfo; hard timeout (10s) and response cap (2 MiB).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { DiscoveredModel, ModelProbeReq, ModelProbeRes } from "../../protocol/api/itself.ts";
import { cached, type ModelsConf } from "./config/load.ts";
import { secret } from "./secrets.ts";
import { redact } from "./tools/redact.ts";

const PROBE_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_MODELS = 500;

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** True for non-loopback private, link-local, CGNAT, or unspecified IPs (RFC1918 / 169.254 / fc00::/7 / fe80::/10). */
export function isPrivateNonLoopbackIp(raw: string): boolean {
  const ip = raw.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (ip === "::1" || ip === "127.0.0.1") return false;
  if (ip.startsWith("::ffff:")) {
    const v4 = ip.slice(7);
    if (isIP(v4) === 4) return isPrivateNonLoopbackIp(v4);
  }
  const v = isIP(ip);
  if (v === 4) {
    const p = ip.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = p as [number, number, number, number];
    if (a === 127) return false;                                // loopback
    if (a === 10) return true;                                  // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true;           // 172.16.0.0/12
    if (a === 192 && b === 168) return true;                    // 192.168.0.0/16
    if (a === 169 && b === 254) return true;                    // 169.254.0.0/16 link-local / IMDS
    if (a === 100 && b >= 64 && b <= 127) return true;          // 100.64.0.0/10 CGNAT
    if (a === 0) return true;                                   // 0.0.0.0/8
    return false;
  }
  if (v === 6) {
    if (ip === "::" || ip === "0:0:0:0:0:0:0:0") return true;
    const first = Number.parseInt(ip.split(":")[0] || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return true;               // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true;               // fe80::/10 link-local
    return false;
  }
  return false;
}

function scrub(msg: string, rawKey?: string): string {
  let out = redact(msg);
  if (rawKey && rawKey.length >= 4) out = out.split(rawKey).join("[REDACTED]");
  return out.slice(0, 320);
}

function candidateUrls(rawBase: string): { url: string; path: string }[] {
  const base = rawBase.replace(/\/+$/, "");
  // Already ends with a version segment like /v1, /v1beta, /v2, /v4 -> probe /models directly first
  if (/\/v\d+[a-z0-9_-]*$/i.test(base)) {
    return [{ url: `${base}/models`, path: new URL(`${base}/models`).pathname }];
  }
  const u1 = `${base}/v1/models`;
  const u2 = `${base}/models`;
  return [
    { url: u1, path: new URL(u1).pathname },
    { url: u2, path: new URL(u2).pathname },
  ];
}

function parseModelsBody(body: unknown): DiscoveredModel[] {
  const rawList: unknown[] = Array.isArray(body)
    ? body
    : body && typeof body === "object"
      ? Array.isArray((body as { data?: unknown }).data)
        ? (body as { data: unknown[] }).data
        : Array.isArray((body as { models?: unknown }).models)
          ? (body as { models: unknown[] }).models
          : []
      : [];

  const seen = new Set<string>();
  const out: DiscoveredModel[] = [];
  for (const item of rawList) {
    if (out.length >= MAX_MODELS) break;
    if (typeof item === "string" && item.trim()) {
      const id = item.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: null, owned_by: null });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const rawId = typeof o.id === "string" ? o.id : typeof o.model === "string" ? o.model : typeof o.name === "string" ? o.name : "";
    const id = rawId.trim().replace(/^models\//, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displayName =
      typeof o.display_name === "string" && o.display_name.trim()
        ? o.display_name.trim()
        : typeof o.name === "string" && o.name.trim() && o.name.trim() !== id
          ? o.name.trim()
          : null;
    const ownedBy = typeof o.owned_by === "string" && o.owned_by.trim() ? o.owned_by.trim() : null;
    out.push({ id, name: displayName, owned_by: ownedBy });
  }
  return out;
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes))));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

function extractUpstreamError(text: string, status: number): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const m =
      typeof j.error === "string"
        ? j.error
        : typeof j.error?.message === "string"
          ? j.error.message
          : typeof j.message === "string"
            ? j.message
            : "";
    if (m) return `HTTP ${status}: ${m}`;
  } catch { /* non-JSON error body */ }
  const clean = text.replace(/\s+/g, " ").trim();
  return clean ? `HTTP ${status}: ${clean.slice(0, 180)}` : `HTTP ${status}`;
}

export async function probeModelEndpoint(
  req: ModelProbeReq,
  deps: {
    fetchFn?: typeof fetch;
    getModelsConf?: () => ModelsConf | undefined;
    getSecret?: (name: string) => string | undefined;
    resolveHost?: (host: string) => Promise<string[]>;
    timeoutMs?: number;
  } = {},
): Promise<ModelProbeRes> {
  const fetchFn = deps.fetchFn ?? globalThis.fetch;
  const getSecret = deps.getSecret ?? secret;
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const conf = deps.getModelsConf
    ? deps.getModelsConf()
    : (() => {
        try {
          const m = cached("models.yaml");
          return m && typeof m === "object" && !Array.isArray(m) ? (m as ModelsConf) : undefined;
        } catch {
          return undefined;
        }
      })();

  const fail = (error: string, status: number | null = null): ModelProbeRes => ({
    ok: false, status, latency_ms: 0, path: null, models: [], error,
  });

  // ── Strict Mode A vs Mode B split to prevent Secret Exfiltration Oracle ──
  let rawBase = "";
  let auth: "bearer" | "x-api-key" = "bearer";
  let keyRef: string | undefined;
  let usesStoredSecret = false;

  if (req.endpoint) {
    // Mode A: saved endpoint from models.yaml — never allow caller to redirect its key to another URL or swap key_ref
    const savedEp = conf?.endpoints?.[req.endpoint];
    if (!savedEp) return fail(`models.yaml 中未找到端点 ${req.endpoint}`, 404);
    if (req.base_url !== undefined) return fail("探测已保存端点时禁止覆写 base_url", 403);
    if (req.key_ref !== undefined && req.key_ref !== savedEp.key_ref) {
      return fail("探测已保存端点时禁止指定其他 key_ref", 403);
    }
    rawBase = savedEp.base_url;
    auth = req.auth ?? savedEp.auth ?? "bearer";
    keyRef = savedEp.key_ref;
    usesStoredSecret = Boolean(!req.api_key && keyRef);
  } else {
    // Mode B: unsaved draft — strictly forbid referencing any secret from secrets.env
    if (req.key_ref !== undefined) {
      return fail("未保存草稿探测禁止引用 secrets.env 中的 key_ref，请直接填入临时 api_key", 403);
    }
    if (req.base_url?.startsWith("secret:")) {
      return fail("未保存草稿探测禁止引用 secret: 地址", 403);
    }
    rawBase = req.base_url ?? "";
    auth = req.auth ?? "bearer";
  }

  const resolvedBase = rawBase.startsWith("secret:") ? getSecret(rawBase.slice(7)) ?? "" : rawBase;
  if (!resolvedBase) return fail("未配置 Base URL");

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(resolvedBase);
  } catch {
    return fail("Base URL 格式无效");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return fail("仅支持 http:// 或 https:// 地址");
  }
  if (parsedUrl.username || parsedUrl.password) {
    return fail("Base URL 不能包含内嵌账号密码");
  }

  const loopback = isLoopbackHost(parsedUrl.hostname);
  const rawKey = req.api_key ?? (keyRef ? getSecret(keyRef) : undefined);
  if (!rawKey && !loopback) {
    return fail(keyRef ? `密钥 ${keyRef} 尚未配置` : "未提供 API 密钥");
  }

  // SSRF guard: when carrying a stored secret from secrets.env, forbid non-loopback private/link-local targets
  if (usesStoredSecret && !loopback) {
    const bareHost = parsedUrl.hostname.replace(/^\[|\]$/g, "");
    if (isIP(bareHost)) {
      if (isPrivateNonLoopbackIp(bareHost)) {
        return fail("携带已保存密钥的探测禁止访问非回环内网或链路本地地址", 403);
      }
    } else if (deps.resolveHost || !deps.fetchFn) {
      try {
        const ips = deps.resolveHost
          ? await deps.resolveHost(bareHost)
          : (await lookup(bareHost, { all: true })).map((r) => r.address);
        if (ips.some((ip) => isPrivateNonLoopbackIp(ip))) {
          return fail("携带已保存密钥的探测禁止访问解析至非回环内网或链路本地地址的目标", 403);
        }
      } catch {
        // Let fetch surface DNS error cleanly if unresolvable
      }
    }
  }

  const headers: Record<string, string> = { accept: "application/json" };
  if (rawKey) {
    if (auth === "x-api-key") {
      headers["x-api-key"] = rawKey;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers["authorization"] = `Bearer ${rawKey}`;
    }
  }

  const candidates = candidateUrls(resolvedBase);
  const t0 = Date.now();
  let lastStatus: number | null = null;
  let lastPath: string | null = null;
  let lastError: string | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    lastPath = c.path;
    try {
      const res = await fetchFn(c.url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      lastStatus = res.status;
      const bodyText = await readBoundedText(res, MAX_BODY_BYTES);
      const latency = Math.max(0, Date.now() - t0);

      if (res.ok) {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          return {
            ok: false,
            status: res.status,
            latency_ms: latency,
            path: c.path,
            models: [],
            error: "上游返回成功但响应不是合法 JSON（请检查 Base URL 是否多填了路径）",
          };
        }
        const models = parseModelsBody(parsed);
        return {
          ok: true,
          status: res.status,
          latency_ms: latency,
          path: c.path,
          models,
          error: null,
        };
      }

      lastError = scrub(extractUpstreamError(bodyText, res.status), rawKey);
      // Only fall back to second candidate path on 404/405
      if ((res.status === 404 || res.status === 405) && i + 1 < candidates.length) continue;
      return {
        ok: false,
        status: res.status,
        latency_ms: latency,
        path: c.path,
        models: [],
        error: lastError,
      };
    } catch (e) {
      const latency = Math.max(0, Date.now() - t0);
      const msg = e instanceof Error ? e.message : String(e);
      return {
        ok: false,
        status: lastStatus,
        latency_ms: latency,
        path: lastPath,
        models: [],
        error: scrub(`连接上游失败：${msg}`, rawKey),
      };
    }
  }

  return {
    ok: false,
    status: lastStatus,
    latency_ms: Math.max(0, Date.now() - t0),
    path: lastPath,
    models: [],
    error: lastError ?? "探测失败",
  };
}
