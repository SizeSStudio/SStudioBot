// Read-only upstream LLM endpoint connectivity probe & model discovery (POST /api/v1/models/probe).
// Supports both saved endpoints from models.yaml and unsaved draft configs from the client's Add Provider wizard.
// Security invariants:
//   - Only http(s) URLs with no embedded userinfo.
//   - Ephemeral api_key / secrets are NEVER logged, persisted, or echoed in error messages.
//   - Hard timeout (10s) and response cap (2 MiB) prevent slow or hostile upstreams from blocking the hub.
import type { DiscoveredModel, ModelProbeReq, ModelProbeRes } from "../../protocol/api/itself.ts";
import { cached, type ModelsConf } from "./config/load.ts";
import { secret } from "./secrets.ts";
import { redact } from "./tools/redact.ts";

const PROBE_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_MODELS = 500;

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

  const savedEp = req.endpoint ? conf?.endpoints?.[req.endpoint] : undefined;
  if (req.endpoint && !savedEp && !req.base_url) {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: `models.yaml 中未找到端点 ${req.endpoint}` };
  }

  const rawBase = req.base_url ?? savedEp?.base_url ?? "";
  const resolvedBase = rawBase.startsWith("secret:") ? getSecret(rawBase.slice(7)) ?? "" : rawBase;
  if (!resolvedBase) {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: "未配置 Base URL" };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(resolvedBase);
  } catch {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: "Base URL 格式无效" };
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: "仅支持 http:// 或 https:// 地址" };
  }
  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: "Base URL 不能包含内嵌账号密码" };
  }

  const auth = req.auth ?? savedEp?.auth ?? "bearer";
  const keyRef = req.key_ref ?? savedEp?.key_ref;
  const rawKey = req.api_key ?? (keyRef ? getSecret(keyRef) : undefined);
  if (!rawKey) {
    return {
      ok: false,
      status: null,
      latency_ms: 0,
      path: null,
      models: [],
      error: keyRef ? `密钥 ${keyRef} 尚未配置` : "未提供 API 密钥",
    };
  }

  const headers: Record<string, string> = { accept: "application/json" };
  if (auth === "x-api-key") {
    headers["x-api-key"] = rawKey;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    headers["authorization"] = `Bearer ${rawKey}`;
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
