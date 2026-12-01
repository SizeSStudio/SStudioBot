import assert from 'node:assert/strict'
import http from 'node:http'
import { describe, it } from 'node:test'
import { probeModelDirect } from '../probe.ts'

async function withServer(handler: http.RequestListener, fn: (baseUrl: string) => Promise<void>) {
  const srv = http.createServer(handler)
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  try {
    await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise<void>((r) => srv.close(() => r()))
  }
}

describe('desktop probeModelDirect fallback', () => {
  it('fetches OpenAI-compatible /v1/models with Bearer auth and dedupes IDs', async () => {
    let seenAuth = ''
    await withServer((req, res) => {
      seenAuth = String(req.headers.authorization ?? '')
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          data: [
            { id: 'auto/model-a', display_name: 'Model A', owned_by: 'gateway' },
            { id: 'auto/model-a' },
            { id: 'auto/model-b' },
          ],
        }))
        return
      }
      res.writeHead(404).end()
    }, async (baseUrl) => {
      const r = await probeModelDirect({ base_url: `${baseUrl}/`, auth: 'bearer', api_key: 'sk-test-desktop-key-1234' })
      assert.equal(r.ok, true)
      assert.equal(r.status, 200)
      assert.equal(r.path, '/v1/models')
      assert.equal(r.via, 'desktop')
      assert.equal(seenAuth, 'Bearer sk-test-desktop-key-1234')
      assert.deepEqual(r.models.map((m) => m.id), ['auto/model-a', 'auto/model-b'])
    })
  })

  it('sends x-api-key + anthropic-version and falls back to /models on 404', async () => {
    const paths: string[] = []
    let seenKey = ''
    let seenVer = ''
    await withServer((req, res) => {
      paths.push(String(req.url))
      seenKey = String(req.headers['x-api-key'] ?? '')
      seenVer = String(req.headers['anthropic-version'] ?? '')
      if (req.url === '/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ models: [{ name: 'models/demo-fast' }] }))
        return
      }
      res.writeHead(404).end('not found')
    }, async (baseUrl) => {
      const r = await probeModelDirect({ base_url: baseUrl, auth: 'x-api-key', api_key: 'sk-ant-demo-key' })
      assert.equal(r.ok, true)
      assert.equal(r.path, '/models')
      assert.equal(seenKey, 'sk-ant-demo-key')
      assert.equal(seenVer, '2023-06-01')
      assert.deepEqual(paths, ['/v1/models', '/models'])
      assert.deepEqual(r.models.map((m) => m.id), ['demo-fast'])
    })
  })

  it('redacts raw api_key in error responses and blocks non-http schemes', async () => {
    const secret = 'sk-super-secret-leak-check-999'
    await withServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `Bad key: ${secret}` } }))
    }, async (baseUrl) => {
      const r = await probeModelDirect({ base_url: baseUrl, auth: 'bearer', api_key: secret })
      assert.equal(r.ok, false)
      assert.equal(r.status, 401)
      assert.ok(r.error && !r.error.includes(secret))
      assert.ok(r.error?.includes('[已打码]'))
    })

    const bad = await probeModelDirect({ base_url: 'file:///etc/passwd', auth: 'bearer', api_key: secret })
    assert.equal(bad.ok, false)
    assert.ok(bad.error?.includes('http'))
  })
})
