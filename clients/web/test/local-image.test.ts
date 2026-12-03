// #143: which markdown image addresses count as local, and pulling one from the hub into a data: URL. Paths fictional.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseMarkdown, StreamingMarkdown, type MdNode } from '../../app/src/render/md.ts'
import { LocalImageCache, localImagePath, pullLocalImage, type LocalImageRequest } from '../src/lib/local-image.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')

function imagesOf(n: MdNode, out: Extract<MdNode, { t: 'image' }>[] = []) {
  if (n.t === 'image') out.push(n)
  if ('c' in n) for (const k of n.c) imagesOf(k, out)
  return out
}

test('localImagePath: absolute paths and file:// URLs to images; everything else stays a placeholder', () => {
  assert.equal(localImagePath('/Users/demo/Desktop/qr.png'), '/Users/demo/Desktop/qr.png')
  assert.equal(localImagePath('/tmp/a.JPEG'), '/tmp/a.JPEG')
  assert.equal(localImagePath('file:///Users/demo/qr.webp'), '/Users/demo/qr.webp')
  assert.equal(localImagePath('file://localhost/home/demo/x.gif'), '/home/demo/x.gif')
  assert.equal(localImagePath('file:///C:/Users/demo/x.svg'), 'C:/Users/demo/x.svg')
  assert.equal(localImagePath('/Users/demo/%E4%BA%8C%E7%BB%B4%E7%A0%81%20v2.png'), '/Users/demo/二维码 v2.png')
  for (const s of [
    'https://example.invalid/a.png', '//example.invalid/a.png', 'qr.png', './qr.png', '/api/v1/x.png', '/assets/logo.png',
    '/Users/demo/notes.txt', '/Users/demo/.ssh/id_ed25519', 'file://remote-host/a.png', 'data:image/png;base64,AAAA',
    'javascript:alert(1)', '/Users/demo/%E0%A4%A.png', '/Users/demo/a%00.png',
  ]) assert.equal(localImagePath(s), null, s)
})

test('markdown: local and file:// images reach the tree (file:// never becomes clickable)', () => {
  const imgs = imagesOf(parseMarkdown('![二维码](/Users/demo/qr.png) ![b](file:///tmp/b.png) [l](file:///etc/hosts)'))
  assert.deepEqual(imgs.map((i) => localImagePath(i.src)), ['/Users/demo/qr.png', '/tmp/b.png'])
  for (const i of imgs) assert.equal(i.verdict.ok, false)
  const tree = parseMarkdown('[l](file:///etc/hosts)')
  const link = (tree.c[0] as { c: MdNode[] }).c[0] as Extract<MdNode, { t: 'link' }>
  assert.equal(link.t, 'link')
  assert.equal(link.verdict.ok, false)
  // half-written image while streaming is dead: the renderer won't read it
  const half = imagesOf(new StreamingMarkdown().update('看 ![qr](/Users/demo/q'))
  for (const i of half) assert.equal(i.verdict.reason, 'streaming')
})

function fakeHub(file: Uint8Array, opts: { mime?: string; mtime?: (call: number) => number; status?: number } = {}) {
  const calls: Record<string, string>[] = []
  const request: LocalImageRequest = async (_m, p, o) => {
    assert.equal(p, '/api/v1/local-image')
    const q = o!.query!
    calls.push(q)
    if (opts.status) return { status: opts.status, body: { error: 'nope' } }
    const off = Number(q.offset), len = Number(q.len)
    const part = file.subarray(off, off + len)
    const end = off + part.length
    return { status: 200, body: { mime: opts.mime ?? 'image/png', data_b64: b64(part), total: file.length, next_offset: end < file.length ? end : null, mtime_ms: opts.mtime?.(calls.length) ?? 1 } }
  }
  return { request, calls }
}

test('pullLocalImage: pulls in order and returns a data: URL with the right bytes', async () => {
  const hub = fakeHub(PNG)
  const r = await pullLocalImage('/Users/demo/qr.png', { request: hub.request, chunkBytes: 7 })
  assert.ok(r.ok)
  assert.equal(r.url, `data:image/png;base64,${b64(PNG)}`)
  assert.equal(r.bytes, PNG.length)
  assert.deepEqual(hub.calls.map((c) => c.offset), ['0', '7', '14'])
  assert.ok(hub.calls.every((c) => c.path === '/Users/demo/qr.png'))
})

test('pullLocalImage: refusals become readable placeholders; mismatched or changing answers stop', async () => {
  const no = await pullLocalImage('/Users/demo/.ssh/x.png', fakeHub(PNG, { status: 403 }))
  assert.equal(no.ok, false)
  assert.match((no as { error: string }).error, /没放行/)
  assert.match((await pullLocalImage('/a.png', fakeHub(PNG, { status: 404 })) as { error: string }).error, /没有这个文件/)
  assert.match((await pullLocalImage('/a.png', fakeHub(PNG, { status: 413 })) as { error: string }).error, /太大/)
  // the hub says svg for a .png: refused (a client-side re-check of the type)
  assert.equal((await pullLocalImage('/a.png', fakeHub(PNG, { mime: 'text/html' }))).ok, false)
  // the file changed between chunks
  const moved = await pullLocalImage('/a.png', { ...fakeHub(PNG, { mtime: (n) => n }), chunkBytes: 7 })
  assert.match((moved as { error: string }).error, /文件变了/)
  // too big for the client's cap
  assert.match((await pullLocalImage('/a.png', { ...fakeHub(PNG), max: 4 }) as { error: string }).error, /太大/)
  // the connection threw
  const thrown = await pullLocalImage('/a.png', { request: async () => { throw new Error('断了') } })
  assert.deepEqual(thrown, { ok: false, error: '断了' })
})

test('LocalImageCache: one pull per path, failures are not kept, bounded', async () => {
  const c = new LocalImageCache(2)
  let n = 0
  const ok = () => { n++; return Promise.resolve({ ok: true as const, url: 'data:image/png;base64,', mime: 'image/png', bytes: 0 }) }
  await Promise.all([c.get('/a.png', ok), c.get('/a.png', ok)])
  assert.equal(n, 1)
  await c.get('/b.png', async () => ({ ok: false as const, error: 'x' }))
  assert.equal(c.size, 1)
  await c.get('/c.png', ok); await c.get('/d.png', ok)
  assert.equal(c.size, 2)
  await c.get('/a.png', ok)
  assert.equal(n, 4, '/a.png was evicted and pulled again')
})
