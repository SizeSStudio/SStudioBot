// Pure TS local markdown image path recognition, chunked Noise NK puller, and ref-counted LRU object URL cache (Issue #143).
// Zero React, zero DOM globals required (object URL hooks injectable for node --test), zero clients/app/ imports.
import {
  BLOB_CHUNK,
  LOCAL_IMAGE_MAX_BYTES,
  LOCAL_SVG_MAX_BYTES,
  LocalImageRes,
  type LocalImageMime,
} from '../../../../protocol/api/local-image.ts'

export type LocalImageCandidate =
  | { kind: 'none' }
  | { kind: 'unsupported_ext'; localPath: string }
  | { kind: 'ok'; localPath: string; ext: string }

const ALLOWED_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'])
const BLOCKED_SCHEME_RE =
  /^(?:https?:|data:|blob:|javascript:|vbscript:|mailto:|ut-app:|untread:|ws:|wss:|ftp:|about:)/i
const WEB_STATIC_ROUTE_RE = /^\/(?:api|assets|_expo)(?:\/|$)/i
const WINDOWS_ABS_RE = /^[A-Za-z]:[\\/]/
const FILE_URL_WINDOWS_PREFIX_RE = /^\/[A-Za-z]:\//
const CTRL_CHAR_RE = /[\u0000-\u001f\u007f]/

/** Recognize local absolute paths and local file:// URLs while excluding all remote/data/app-static URLs. */
export function parseLocalImageSrc(rawSrc: string): LocalImageCandidate {
  const s = rawSrc.trim()
  if (!s || s.length > 4096 || CTRL_CHAR_RE.test(s)) return { kind: 'none' }
  if (s.startsWith('//') || s.startsWith('\\\\')) return { kind: 'none' }
  if (BLOCKED_SCHEME_RE.test(s)) return { kind: 'none' }

  let decoded = ''
  if (/^file:\/\//i.test(s)) {
    let u: URL
    try {
      u = new URL(s)
    } catch {
      return { kind: 'none' }
    }
    if (u.protocol.toLowerCase() !== 'file:') return { kind: 'none' }
    if (u.hostname && u.hostname.toLowerCase() !== 'localhost') return { kind: 'none' }
    if (u.search || u.hash) return { kind: 'none' }
    try {
      decoded = decodeURIComponent(u.pathname)
    } catch {
      return { kind: 'none' }
    }
    if (FILE_URL_WINDOWS_PREFIX_RE.test(decoded)) {
      decoded = decoded.slice(1)
    }
  } else if (s.startsWith('/') || WINDOWS_ABS_RE.test(s)) {
    if (WEB_STATIC_ROUTE_RE.test(s)) return { kind: 'none' }
    try {
      decoded = s.includes('%') ? decodeURIComponent(s) : s
    } catch {
      decoded = s
    }
  } else {
    return { kind: 'none' }
  }

  if (!decoded || CTRL_CHAR_RE.test(decoded)) return { kind: 'none' }

  const slashIdx = Math.max(decoded.lastIndexOf('/'), decoded.lastIndexOf('\\'))
  const base = decoded.slice(slashIdx + 1)
  const dotIdx = base.lastIndexOf('.')
  const ext = dotIdx > 0 ? base.slice(dotIdx).toLowerCase() : ''

  if (!ALLOWED_EXTS.has(ext)) {
    return { kind: 'unsupported_ext', localPath: decoded }
  }
  return { kind: 'ok', localPath: decoded, ext }
}

export interface LocalImageConn {
  readonly live: boolean
  request(
    method: 'GET',
    path: string,
    opts?: { query?: Record<string, string> },
  ): Promise<{ status: number; body?: unknown }>
}

export type PullLocalImageResult =
  | { ok: true; bytes: Uint8Array; mime: LocalImageMime; total: number; etag: string }
  | { ok: false; status: number; error: string; aborted?: boolean }

export interface PullLocalImageDeps {
  conn: LocalImageConn
  chunkBytes?: number
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function mapHttpError(status: number, body: unknown): string {
  if (status === 403) return '该路径受安全策略保护或不是有效图片'
  if (status === 404) return '未找到该本地图片文件'
  if (status === 409) return '图片读取中途发生变化，请重试'
  if (status === 413) return '图片体积超过上限（最大 10 MB，SVG 1 MB）'
  if (body && typeof body === 'object' && 'error' in body && typeof (body as { error?: unknown }).error === 'string') {
    return (body as { error: string }).error
  }
  return `读取失败（HTTP ${status}）`
}

/** Pull a verified local image in 512 KiB chunks over the paired Noise NK connection. */
export async function pullLocalImage(
  localPath: string,
  deps: PullLocalImageDeps,
  signal?: AbortSignal,
): Promise<PullLocalImageResult> {
  if (signal?.aborted) return { ok: false, status: 0, error: '已取消读取', aborted: true }
  if (!deps.conn.live) return { ok: false, status: 0, error: '尚未连接主节点' }

  const chunk = Math.min(Math.max(1, deps.chunkBytes ?? BLOB_CHUNK), BLOB_CHUNK)
  const parts: Uint8Array[] = []
  let offset: number | null = 0
  let received = 0
  let etag: string | null = null
  let mime: LocalImageMime | null = null
  let expectedTotal = 0

  while (offset !== null) {
    if (signal?.aborted) return { ok: false, status: 0, error: '已取消读取', aborted: true }
    const query: Record<string, string> = {
      path: localPath,
      offset: String(offset),
      len: String(chunk),
      ...(etag ? { if_match: etag } : {}),
    }

    let r: { status: number; body?: unknown }
    try {
      r = await deps.conn.request('GET', '/api/v1/local-image', { query })
    } catch {
      if (signal?.aborted) return { ok: false, status: 0, error: '已取消读取', aborted: true }
      return { ok: false, status: 0, error: '连接已断开，请重试' }
    }

    if (signal?.aborted) return { ok: false, status: 0, error: '已取消读取', aborted: true }
    if (r.status !== 200) {
      return { ok: false, status: r.status, error: mapHttpError(r.status, r.body) }
    }

    const parsed = LocalImageRes.safeParse(r.body)
    if (!parsed.success) {
      return { ok: false, status: 502, error: '主节点返回的图片数据格式异常' }
    }
    const b = parsed.data
    const cap = b.mime === 'image/svg+xml' ? LOCAL_SVG_MAX_BYTES : LOCAL_IMAGE_MAX_BYTES
    if (b.total <= 0 || b.total > cap) {
      return { ok: false, status: 413, error: '图片体积超过上限（最大 10 MB，SVG 1 MB）' }
    }

    if (etag === null) {
      etag = b.etag
      mime = b.mime
      expectedTotal = b.total
    } else if (b.etag !== etag || b.mime !== mime || b.total !== expectedTotal) {
      return { ok: false, status: 409, error: '图片读取中途发生变化，请重试' }
    }

    if (b.next_offset !== null && b.next_offset <= offset) {
      return { ok: false, status: 502, error: '图片分片偏移异常' }
    }

    let bytes: Uint8Array
    try {
      bytes = fromB64(b.data_b64)
    } catch {
      return { ok: false, status: 502, error: '图片分片解码失败' }
    }
    parts.push(bytes)
    received += bytes.byteLength
    if (received > cap || received > expectedTotal) {
      return { ok: false, status: 413, error: '图片体积超过上限（最大 10 MB，SVG 1 MB）' }
    }
    offset = b.next_offset
  }

  if (!mime || !etag || received !== expectedTotal || received === 0) {
    return { ok: false, status: 502, error: '图片数据不完整，请重试' }
  }

  const all = new Uint8Array(received)
  let pos = 0
  for (const p of parts) {
    all.set(p, pos)
    pos += p.byteLength
  }
  return { ok: true, bytes: all, mime, total: expectedTotal, etag }
}

export type LocalImageRelease = () => void

export type LocalImageAcquireResult =
  | {
      ok: true
      objectUrl: string
      mime: LocalImageMime
      total: number
      etag: string
      release: LocalImageRelease
    }
  | { ok: false; status: number; error: string; aborted?: boolean }

export interface LocalImageCacheOptions {
  maxIdleEntries?: number
  maxIdleBytes?: number
  chunkBytes?: number
  createObjectURL?: (bytes: Uint8Array, mime: LocalImageMime) => string
  revokeObjectURL?: (url: string) => void
}

interface CacheEntry {
  localPath: string
  objectUrl: string
  mime: LocalImageMime
  total: number
  etag: string
  refs: number
  lastUsed: number
  stale: boolean
  revoked: boolean
}

interface InflightTask {
  controller: AbortController
  waiters: number
  invalidated: boolean
  promise: Promise<{ ok: true; entry: CacheEntry } | { ok: false; status: number; error: string; aborted?: boolean }>
}

const DEFAULT_MAX_IDLE_ENTRIES = 24
const DEFAULT_MAX_IDLE_BYTES = 32 * 1024 * 1024

function defaultCreateObjectURL(bytes: Uint8Array, mime: LocalImageMime): string {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return URL.createObjectURL(new Blob([copy], { type: mime }))
}

function defaultRevokeObjectURL(url: string): void {
  URL.revokeObjectURL(url)
}

/**
 * Ref-counted, in-flight-deduplicated local image cache with idle LRU object URL eviction.
 * Guarantees object URLs are never revoked while referenced on screen, and always revoked once evicted or invalidated.
 */
export class LocalImageCache {
  readonly #maxIdleEntries: number
  readonly #maxIdleBytes: number
  readonly #chunkBytes?: number
  readonly #createObjectURL: (bytes: Uint8Array, mime: LocalImageMime) => string
  readonly #revokeObjectURL: (url: string) => void
  readonly #entries = new Map<string, CacheEntry>()
  readonly #inflight = new Map<string, InflightTask>()
  #clock = 0

  constructor(opts: LocalImageCacheOptions = {}) {
    this.#maxIdleEntries = Math.max(0, opts.maxIdleEntries ?? DEFAULT_MAX_IDLE_ENTRIES)
    this.#maxIdleBytes = Math.max(0, opts.maxIdleBytes ?? DEFAULT_MAX_IDLE_BYTES)
    this.#chunkBytes = opts.chunkBytes
    this.#createObjectURL = opts.createObjectURL ?? defaultCreateObjectURL
    this.#revokeObjectURL = opts.revokeObjectURL ?? defaultRevokeObjectURL
  }

  async acquire(
    localPath: string,
    conn: LocalImageConn,
    signal?: AbortSignal,
  ): Promise<LocalImageAcquireResult> {
    if (signal?.aborted) return { ok: false, status: 0, error: '已取消读取', aborted: true }

    const existing = this.#entries.get(localPath)
    if (existing && !existing.stale && !existing.revoked) {
      return this.#claim(existing)
    }

    let task = this.#inflight.get(localPath)
    if (!task) {
      const controller = new AbortController()
      const currentTask: InflightTask = {
        controller,
        waiters: 0,
        invalidated: false,
        promise: Promise.resolve({ ok: false, status: 0, error: '' }),
      }
      currentTask.promise = pullLocalImage(
        localPath,
        { conn, chunkBytes: this.#chunkBytes },
        controller.signal,
      ).then((res) => {
        if (this.#inflight.get(localPath) === currentTask) {
          this.#inflight.delete(localPath)
        }
        if (!res.ok) return res
        const objectUrl = this.#createObjectURL(res.bytes, res.mime)
        const entry: CacheEntry = {
          localPath,
          objectUrl,
          mime: res.mime,
          total: res.total,
          etag: res.etag,
          refs: 0,
          lastUsed: ++this.#clock,
          stale: currentTask.invalidated,
          revoked: false,
        }
        if (!currentTask.invalidated) {
          const prev = this.#entries.get(localPath)
          if (prev && prev !== entry) {
            prev.stale = true
            if (prev.refs === 0) this.#revoke(prev)
          }
          this.#entries.set(localPath, entry)
        }
        return { ok: true as const, entry }
      })
      task = currentTask
      this.#inflight.set(localPath, task)
    }

    const boundTask = task
    boundTask.waiters += 1
    let detached = false
    const detach = () => {
      if (detached) return
      detached = true
      boundTask.waiters = Math.max(0, boundTask.waiters - 1)
      if (boundTask.waiters === 0) {
        boundTask.controller.abort()
      }
    }

    const onAbort = () => detach()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const result = await boundTask.promise
      if (!result.ok) return result

      const { entry } = result
      if (signal?.aborted) {
        if (entry.refs === 0 && (entry.stale || boundTask.waiters === 0)) {
          if (entry.stale) this.#revoke(entry)
          else this.#evictIdle()
        }
        return { ok: false, status: 0, error: '已取消读取', aborted: true }
      }

      const handle = this.#claim(entry)
      this.#evictIdle(entry.localPath)
      return handle
    } finally {
      signal?.removeEventListener('abort', onAbort)
      detach()
    }
  }

  invalidate(localPath: string): void {
    const task = this.#inflight.get(localPath)
    if (task) {
      task.invalidated = true
      this.#inflight.delete(localPath)
    }
    const entry = this.#entries.get(localPath)
    if (entry) {
      this.#entries.delete(localPath)
      entry.stale = true
      if (entry.refs === 0) {
        this.#revoke(entry)
      }
    }
  }

  clearAll(): void {
    for (const task of this.#inflight.values()) {
      task.invalidated = true
      task.controller.abort()
    }
    this.#inflight.clear()
    for (const entry of this.#entries.values()) {
      entry.stale = true
      if (entry.refs === 0) {
        this.#revoke(entry)
      }
    }
    this.#entries.clear()
  }

  stats(): { entries: number; activeRefs: number; idleEntries: number; idleBytes: number } {
    let activeRefs = 0
    let idleEntries = 0
    let idleBytes = 0
    for (const e of this.#entries.values()) {
      if (e.refs > 0) activeRefs += e.refs
      else {
        idleEntries += 1
        idleBytes += e.total
      }
    }
    return { entries: this.#entries.size, activeRefs, idleEntries, idleBytes }
  }

  #claim(entry: CacheEntry): Extract<LocalImageAcquireResult, { ok: true }> {
    entry.refs += 1
    entry.lastUsed = ++this.#clock
    let released = false
    const release: LocalImageRelease = () => {
      if (released) return
      released = true
      entry.refs = Math.max(0, entry.refs - 1)
      entry.lastUsed = ++this.#clock
      if (entry.refs === 0) {
        if (entry.stale) {
          if (this.#entries.get(entry.localPath) === entry) {
            this.#entries.delete(entry.localPath)
          }
          this.#revoke(entry)
        } else {
          this.#evictIdle()
        }
      }
    }
    return {
      ok: true,
      objectUrl: entry.objectUrl,
      mime: entry.mime,
      total: entry.total,
      etag: entry.etag,
      release,
    }
  }

  #revoke(entry: CacheEntry): void {
    if (entry.revoked) return
    entry.revoked = true
    this.#revokeObjectURL(entry.objectUrl)
  }

  #evictIdle(skipPath?: string): void {
    const idle: CacheEntry[] = []
    let idleBytes = 0
    for (const entry of this.#entries.values()) {
      if (entry.refs > 0) continue
      if (skipPath && entry.localPath === skipPath) continue
      idle.push(entry)
      idleBytes += entry.total
    }
    if (idle.length <= this.#maxIdleEntries && idleBytes <= this.#maxIdleBytes) return

    idle.sort((a, b) => a.lastUsed - b.lastUsed)
    let remainingCount = idle.length
    for (const victim of idle) {
      if (remainingCount <= this.#maxIdleEntries && idleBytes <= this.#maxIdleBytes) break
      if (this.#entries.get(victim.localPath) === victim) {
        this.#entries.delete(victim.localPath)
      }
      this.#revoke(victim)
      remainingCount -= 1
      idleBytes -= victim.total
    }
  }
}

export const localImageCache = new LocalImageCache()
