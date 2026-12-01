// Desktop main-process fallback for testing a provider endpoint & fetching its /v1/models catalog
// when the connected Hub is on an older build that does not yet expose POST /api/v1/models/probe.
// Runs in main (not renderer, keeping renderer CSP locked down); never logs or persists the API key.

export type DesktopProbeReq = {
  base_url: string
  auth?: 'bearer' | 'x-api-key'
  api_key: string
}

export type DesktopProbeModel = {
  id: string
  name?: string
  owned_by?: string
}

export type DesktopProbeRes = {
  ok: boolean
  status: number | null
  latency_ms: number
  path: string | null
  models: DesktopProbeModel[]
  error: string | null
  via?: 'desktop'
}

const TIMEOUT_MS = 10_000
const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_MODELS = 500

function scrub(text: string, secretVal: string): string {
  if (!text) return ''
  let out = text
  if (secretVal && secretVal.length >= 4) out = out.split(secretVal).join('[已打码]')
  return out.replace(/\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/g, '[已打码]')
}

function candidatePaths(baseUrl: string): { path: string; url: string }[] {
  const u = new URL(baseUrl)
  const cleanPath = u.pathname.replace(/\/+$/, '')
  const origin = u.origin
  if (/\/v1$/i.test(cleanPath) || /\/v1beta$/i.test(cleanPath) || /\/v2$/i.test(cleanPath)) {
    return [{ path: `${cleanPath}/models`, url: `${origin}${cleanPath}/models` }]
  }
  return [
    { path: `${cleanPath}/v1/models`, url: `${origin}${cleanPath}/v1/models` },
    { path: `${cleanPath}/models`, url: `${origin}${cleanPath}/models` },
  ]
}

function parseModelsBody(raw: unknown): DesktopProbeModel[] {
  const arr: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown }).data)
      ? ((raw as { data: unknown[] }).data)
      : raw && typeof raw === 'object' && Array.isArray((raw as { models?: unknown }).models)
        ? ((raw as { models: unknown[] }).models)
        : []
  const seen = new Set<string>()
  const out: DesktopProbeModel[] = []
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const rawId = typeof rec.id === 'string' ? rec.id : typeof rec.name === 'string' ? rec.name : ''
    const id = rawId.replace(/^models\//, '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const displayName =
      typeof rec.display_name === 'string' && rec.display_name.trim()
        ? rec.display_name.trim()
        : typeof rec.name === 'string' && rec.name.trim() && rec.name.trim() !== id && rec.name.trim() !== `models/${id}`
          ? rec.name.trim()
          : undefined
    const ownedBy = typeof rec.owned_by === 'string' && rec.owned_by.trim() ? rec.owned_by.trim() : undefined
    out.push({ id, ...(displayName ? { name: displayName } : {}), ...(ownedBy ? { owned_by: ownedBy } : {}) })
    if (out.length >= MAX_MODELS) break
  }
  return out
}

async function readBoundedText(res: Response, limit: number): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > limit) {
        chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - limit))))
        break
      }
      chunks.push(value)
    }
  } finally {
    try { await reader.cancel() } catch { /* ignore */ }
  }
  const merged = new Uint8Array(Math.min(total, limit))
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.byteLength
  }
  return new TextDecoder().decode(merged)
}

export async function probeModelDirect(
  req: DesktopProbeReq,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<DesktopProbeRes> {
  const baseUrl = String(req.base_url ?? '').trim()
  const apiKey = String(req.api_key ?? '').trim()
  const auth = req.auth === 'x-api-key' ? 'x-api-key' : 'bearer'

  if (!baseUrl) {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: '未填写供应商 Base URL', via: 'desktop' }
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(baseUrl)
  } catch {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: 'Base URL 格式无效', via: 'desktop' }
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: 'Base URL 仅支持 http:// 或 https://', via: 'desktop' }
  }
  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: 'Base URL 不能包含账号密码', via: 'desktop' }
  }
  if (!apiKey) {
    return { ok: false, status: null, latency_ms: 0, path: null, models: [], error: '请填写 API Key 后测试', via: 'desktop' }
  }

  const headers: Record<string, string> = { accept: 'application/json' }
  if (auth === 'x-api-key') {
    headers['x-api-key'] = apiKey
    headers['anthropic-version'] = '2023-06-01'
  } else {
    headers.authorization = `Bearer ${apiKey}`
  }

  const targets = candidatePaths(baseUrl)
  let lastFail: DesktopProbeRes | null = null

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]!
    const t0 = Date.now()
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS)
    try {
      const res = await fetchImpl(target.url, { method: 'GET', headers, redirect: 'error', signal: ac.signal })
      const latency = Math.max(0, Date.now() - t0)
      const text = await readBoundedText(res, MAX_BODY_BYTES)
      clearTimeout(timer)

      if (res.ok) {
        let json: unknown = null
        try { json = JSON.parse(text) } catch { /* non-JSON 2xx */ }
        return {
          ok: true,
          status: res.status,
          latency_ms: latency,
          path: target.path,
          models: parseModelsBody(json),
          error: null,
          via: 'desktop',
        }
      }

      let detail = `HTTP ${res.status}`
      try {
        const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown }
        const msg =
          typeof j?.error === 'string'
            ? j.error
            : typeof j?.error?.message === 'string'
              ? j.error.message
              : typeof j?.message === 'string'
                ? j.message
                : ''
        if (msg.trim()) detail = `HTTP ${res.status}: ${msg.trim()}`
      } catch {
        const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 140)
        if (snippet && !snippet.startsWith('<')) detail = `HTTP ${res.status}: ${snippet}`
      }

      lastFail = {
        ok: false,
        status: res.status,
        latency_ms: latency,
        path: target.path,
        models: [],
        error: scrub(detail, apiKey).slice(0, 240),
        via: 'desktop',
      }
      if (res.status === 404 && i + 1 < targets.length) continue
      return lastFail
    } catch (e) {
      clearTimeout(timer)
      const latency = Math.max(0, Date.now() - t0)
      const rawMsg = e instanceof Error && e.name === 'AbortError'
        ? `连接超时（>${TIMEOUT_MS / 1000}s）`
        : e instanceof Error ? e.message : String(e)
      return {
        ok: false,
        status: null,
        latency_ms: latency,
        path: target.path,
        models: [],
        error: scrub(`连接失败：${rawMsg}`, apiKey).slice(0, 240),
        via: 'desktop',
      }
    }
  }

  return lastFail ?? { ok: false, status: null, latency_ms: 0, path: null, models: [], error: '探测失败', via: 'desktop' }
}
