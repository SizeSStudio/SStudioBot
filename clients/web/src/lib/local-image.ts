// 本机图片（#143）：agent 写 `![](/Users/…/qr.png)` 或 `file:///…`，浏览器 / Electron 直接读不了本机路径。
// 这里经设备自己的通道向主要字节（GET /api/v1/local-image，分片同 blobs），拼成 `data:` 地址给 <img>：
// 不发任何网络请求，CSP 的 `img-src 'self' data:` 不用放宽（07 「不可信内容」）。内容只在内存，不落盘。
// 纯 TS，不碰 React 和连接单例，node --test 直接跑。
import { BLOB_CHUNK } from '../../../../protocol/api/read.ts'
import { LOCAL_IMAGE_MAX, LOCAL_IMAGE_MIME, LocalImageRes } from '../../../../protocol/api/local-image.ts'

const extOf = (p: string) => /\.[A-Za-z0-9]+$/.exec(p)?.[0]?.toLowerCase() ?? ''

/**
 * markdown 图片地址 → 主机上的绝对路径；不是本机图片（远程地址、相对路径、客户端自己的 /api/、/assets/、
 * 不是图片扩展名）回 null，照旧显示占位框。markdown-it 会把中文、空格转成 %xx，这里解回来。
 */
export function localImagePath(src: string): string | null {
  const s = src.trim()
  let p: string
  if (/^file:/i.test(s)) {
    let u: URL
    try { u = new URL(s) } catch { return null }
    if (u.host && u.host.toLowerCase() !== 'localhost') return null
    p = u.pathname
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1)   // file:///C:/x.png
  } else if (/^\/(?!\/)/.test(s)) {
    if (/^\/(api|assets)\//i.test(s)) return null
    p = s
  } else if (/^[A-Za-z]:[\\/]/.test(s)) {
    p = s
  } else return null
  try { p = decodeURIComponent(p) } catch { return null }
  if (p.includes('\0')) return null
  return LOCAL_IMAGE_MIME[extOf(p)] ? p : null
}

export type LocalImageRequest = (
  method: 'GET', path: string, opts?: { query?: Record<string, string> },
) => Promise<{ status: number; body?: unknown }>

export type LocalImageResult = { ok: true; url: string; mime: string; bytes: number } | { ok: false; error: string }

function errorText(status: number, body: unknown): string {
  if (status === 403) return '主没放行：只读家目录、临时目录下的图片，敏感目录和非图片不读'
  if (status === 404) return '主机上没有这个文件'
  if (status === 413) return '图片太大（超过 10 MB）'
  const e = (body as { error?: unknown } | null)?.error
  return `主没给（${status}${typeof e === 'string' && e ? `：${e.slice(0, 80)}` : ''}）`
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function toB64(b: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** 按顺序拉完一张图，转成 `data:` 地址。分片之间文件变了（mtime、大小、类型）就停。 */
export async function pullLocalImage(
  path: string,
  deps: { request: LocalImageRequest; chunkBytes?: number; max?: number },
): Promise<LocalImageResult> {
  const max = deps.max ?? LOCAL_IMAGE_MAX
  const chunk = deps.chunkBytes ?? BLOB_CHUNK
  const parts: Uint8Array[] = []
  let offset: number | null = 0, got = 0
  let first: LocalImageRes | null = null
  while (offset !== null) {
    let r: { status: number; body?: unknown }
    try {
      r = await deps.request('GET', '/api/v1/local-image', { query: { path, offset: String(offset), len: String(chunk) } })
    } catch (e) {
      return { ok: false, error: e instanceof Error && e.message ? e.message : '连接断了' }
    }
    if (r.status !== 200) return { ok: false, error: errorText(r.status, r.body) }
    const parsed = LocalImageRes.safeParse(r.body)
    if (!parsed.success) return { ok: false, error: '主回的内容不对' }
    const b = parsed.data
    // 客户端再查一遍类型：只认白名单里的图片 mime，且和扩展名对得上
    if (b.mime !== LOCAL_IMAGE_MIME[extOf(path)]) return { ok: false, error: '不是图片' }
    if (b.total > max) return { ok: false, error: '图片太大（超过 10 MB）' }
    if (first && (b.mime !== first.mime || b.total !== first.total || b.mtime_ms !== first.mtime_ms)) {
      return { ok: false, error: '读的时候文件变了，重试一下' }
    }
    first ??= b
    const bytes = fromB64(b.data_b64)
    parts.push(bytes); got += bytes.length
    if (got > max || got > b.total) return { ok: false, error: '分片长度不对' }
    if (b.next_offset !== null && b.next_offset <= offset) return { ok: false, error: '分片偏移不对' }
    offset = b.next_offset
  }
  if (!first || got === 0) return { ok: false, error: '文件是空的' }
  if (got !== first.total) return { ok: false, error: '分片长度不对' }
  const all = new Uint8Array(got)
  let i = 0
  for (const p of parts) { all.set(p, i); i += p.length }
  return { ok: true, url: `data:${first.mime};base64,${toB64(all)}`, mime: first.mime, bytes: got }
}

/** 同一张图在一屏里出现多次、流式重画时只拉一次。有上限，旧的先丢；失败的不留，重试会重拉。 */
export class LocalImageCache {
  readonly #m = new Map<string, Promise<LocalImageResult>>()
  readonly #cap: number
  constructor(cap = 48) { this.#cap = cap }

  get(path: string, load: () => Promise<LocalImageResult>): Promise<LocalImageResult> {
    const hit = this.#m.get(path)
    if (hit) { this.#m.delete(path); this.#m.set(path, hit); return hit }
    const p = load().then((r) => { if (!r.ok && this.#m.get(path) === p) this.#m.delete(path); return r })
    this.#m.set(path, p)
    while (this.#m.size > this.#cap) this.#m.delete(this.#m.keys().next().value!)
    return p
  }

  drop(path: string) { this.#m.delete(path) }
  get size() { return this.#m.size }
}
