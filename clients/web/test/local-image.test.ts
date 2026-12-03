// Pure TS unit tests for local markdown image parsing, chunked pulling, dedup, ref-count, and LRU eviction (Issue #143).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  LocalImageCache,
  parseLocalImageSrc,
  pullLocalImage,
  type LocalImageConn,
} from '../src/lib/local-image.ts'

function toB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

describe('parseLocalImageSrc', () => {
  it('recognizes POSIX/Windows absolute paths and local file:// URLs', () => {
    assert.deepEqual(parseLocalImageSrc('/Users/demo/qr.png'), {
      kind: 'ok',
      localPath: '/Users/demo/qr.png',
      ext: '.png',
    })
    assert.deepEqual(parseLocalImageSrc('file:///Users/demo/qr.png'), {
      kind: 'ok',
      localPath: '/Users/demo/qr.png',
      ext: '.png',
    })
    assert.deepEqual(parseLocalImageSrc('file://localhost/tmp/a.webp'), {
      kind: 'ok',
      localPath: '/tmp/a.webp',
      ext: '.webp',
    })
    assert.deepEqual(parseLocalImageSrc('file:///C:/Users/demo/pic.jpg'), {
      kind: 'ok',
      localPath: 'C:/Users/demo/pic.jpg',
      ext: '.jpg',
    })
  })

  it('single-decodes percent-encoded spaces and CJK characters', () => {
    assert.deepEqual(parseLocalImageSrc('/Users/demo/My%20Pics/%E4%BA%8C%E7%BB%B4%E7%A0%81.png'), {
      kind: 'ok',
      localPath: '/Users/demo/My Pics/二维码.png',
      ext: '.png',
    })
    assert.deepEqual(parseLocalImageSrc('file:///Users/demo/%E5%9B%BE%201.svg'), {
      kind: 'ok',
      localPath: '/Users/demo/图 1.svg',
      ext: '.svg',
    })
  })

  it('excludes remote URLs, data/blob URLs, app static routes, relative paths, and remote file:// hosts', () => {
    const excluded = [
      'https://evil.example/1.png',
      'http://127.0.0.1/1.png',
      '//evil.example/1.png',
      '\\\\remote-host\\share\\1.png',
      'data:image/png;base64,iVBORw0KGgo=',
      'blob:ut-app://app/123',
      'javascript:alert(1)',
      '/api/v1/local-image?path=/tmp/a.png',
      '/assets/logo.png',
      '/_expo/x.png',
      'relative/pic.png',
      './pic.png',
      'file://evil-smb/share/a.png',
      'file:///tmp/a.png?x=1',
      'file:///tmp/a.png#frag',
    ]
    for (const src of excluded) {
      assert.deepEqual(parseLocalImageSrc(src), { kind: 'none' }, src)
    }
  })

  it('classifies local absolute non-image paths as unsupported_ext', () => {
    assert.deepEqual(parseLocalImageSrc('/Users/demo/.ssh/id_rsa'), {
      kind: 'unsupported_ext',
      localPath: '/Users/demo/.ssh/id_rsa',
    })
    assert.deepEqual(parseLocalImageSrc('/tmp/report.pdf'), {
      kind: 'unsupported_ext',
      localPath: '/tmp/report.pdf',
    })
  })
})

describe('pullLocalImage & LocalImageCache', () => {
  it('reassembles 3 chunks and deduplicates concurrent acquires for the same path', async () => {
    const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    const chunkSize = 5
    let calls = 0
    const conn: LocalImageConn = {
      live: true,
      async request(_method, path, opts) {
        assert.equal(path, '/api/v1/local-image')
        calls += 1
        const offset = Number(opts?.query?.offset ?? '0')
        const len = Number(opts?.query?.len ?? String(chunkSize))
        const slice = payload.subarray(offset, Math.min(payload.length, offset + len))
        const next = offset + slice.length < payload.length ? offset + slice.length : null
        await new Promise((r) => setTimeout(r, 5))
        return {
          status: 200,
          body: {
            data_b64: toB64(slice),
            mime: 'image/png',
            total: payload.length,
            next_offset: next,
            etag: 'W/"14-1000"',
          },
        }
      },
    }

    const created: Uint8Array[] = []
    const revoked: string[] = []
    let seq = 0
    const cache = new LocalImageCache({
      chunkBytes: chunkSize,
      createObjectURL: (bytes) => {
        created.push(bytes)
        return `blob:ut-app://app/${++seq}`
      },
      revokeObjectURL: (url) => revoked.push(url),
    })

    const [a, b, c] = await Promise.all([
      cache.acquire('/tmp/demo.png', conn),
      cache.acquire('/tmp/demo.png', conn),
      cache.acquire('/tmp/demo.png', conn),
    ])

    assert.equal(calls, 3, '3 concurrent acquires must share 1 round of 3 chunk requests')
    assert.equal(a.ok && b.ok && c.ok, true)
    if (a.ok && b.ok && c.ok) {
      assert.equal(a.objectUrl, b.objectUrl)
      assert.equal(b.objectUrl, c.objectUrl)
      assert.equal(created.length, 1)
      assert.deepEqual(created[0], payload)
      assert.equal(cache.stats().activeRefs, 3)
      a.release()
      b.release()
      c.release()
    }
    assert.equal(cache.stats().activeRefs, 0)
    assert.equal(revoked.length, 0)
  })

  it('keeps object URL alive while referenced and revokes exactly once on idle LRU eviction or invalidate', async () => {
    const mkBytes = (fill: number) => new Uint8Array(64).fill(fill)
    const conn: LocalImageConn = {
      live: true,
      async request(_m, _p, opts) {
        const p = opts?.query?.path ?? ''
        const fill = p.endsWith('1.png') ? 1 : p.endsWith('2.png') ? 2 : 3
        const bytes = mkBytes(fill)
        return {
          status: 200,
          body: {
            data_b64: toB64(bytes),
            mime: 'image/png',
            total: bytes.length,
            next_offset: null,
            etag: `W/"64-${fill}"`,
          },
        }
      },
    }

    const revoked: string[] = []
    let seq = 0
    const cache = new LocalImageCache({
      maxIdleEntries: 1,
      maxIdleBytes: 1024,
      createObjectURL: () => `blob:ut-app://app/${++seq}`,
      revokeObjectURL: (u) => revoked.push(u),
    })

    // Two holders on /tmp/1.png
    const h1a = await cache.acquire('/tmp/1.png', conn)
    const h1b = await cache.acquire('/tmp/1.png', conn)
    assert.equal(h1a.ok && h1b.ok, true)
    if (!h1a.ok || !h1b.ok) return

    h1a.release()
    assert.equal(revoked.length, 0, 'releasing first of two holders must not revoke')

    // Even invalidating while h1b holds a ref defers revoke until h1b releases
    cache.invalidate('/tmp/1.png')
    assert.equal(revoked.length, 0)
    h1b.release()
    assert.deepEqual(revoked, [h1a.objectUrl])
    // Idempotent release does not double-revoke
    h1b.release()
    assert.equal(revoked.length, 1)

    // Idle LRU eviction when maxIdleEntries === 1
    const h2 = await cache.acquire('/tmp/2.png', conn)
    const h3 = await cache.acquire('/tmp/3.png', conn)
    assert.equal(h2.ok && h3.ok, true)
    if (!h2.ok || !h3.ok) return
    h2.release()
    assert.equal(revoked.length, 1)
    h3.release()
    // /tmp/2.png is older idle entry and must be evicted now
    assert.deepEqual(revoked, [h1a.objectUrl, h2.objectUrl])

    cache.clearAll()
    assert.deepEqual(revoked, [h1a.objectUrl, h2.objectUrl, h3.objectUrl])
  })

  it('does not cache errors and recovers on subsequent retry', async () => {
    let phase: 'offline' | 'missing' | 'ok' = 'offline'
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const conn: LocalImageConn = {
      get live() {
        return phase !== 'offline'
      },
      async request() {
        if (phase === 'missing') return { status: 404, body: { error: 'missing' } }
        return {
          status: 200,
          body: {
            data_b64: toB64(png),
            mime: 'image/png',
            total: png.length,
            next_offset: null,
            etag: 'W/"8-1"',
          },
        }
      },
    }

    const r1 = await pullLocalImage('/tmp/retry.png', { conn })
    assert.equal(r1.ok, false)
    if (!r1.ok) assert.equal(r1.status, 0)

    const cache = new LocalImageCache({
      createObjectURL: () => 'blob:ut-app://app/recovered',
      revokeObjectURL: () => {},
    })

    phase = 'missing'
    const r2 = await cache.acquire('/tmp/retry.png', conn)
    assert.equal(r2.ok, false)
    if (!r2.ok) assert.equal(r2.status, 404)

    phase = 'ok'
    const r3 = await cache.acquire('/tmp/retry.png', conn)
    assert.equal(r3.ok, true)
    if (r3.ok) {
      assert.equal(r3.objectUrl, 'blob:ut-app://app/recovered')
      r3.release()
    }
  })
})
