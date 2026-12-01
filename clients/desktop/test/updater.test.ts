import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  compareSemver,
  detectAppBundlePath,
  downloadAndVerify,
  isAllowedDownloadUrl,
  parseSemver,
  parseSha256Sums,
  pickReleaseUpdate,
} from '../updater.ts'

test('parseSemver and compareSemver handle strict versions and reject junk', () => {
  assert.deepEqual(parseSemver('0.1.0'), [0, 1, 0])
  assert.deepEqual(parseSemver('client-v0.1.2'), [0, 1, 2])
  assert.equal(parseSemver('0.1'), null)
  assert.equal(parseSemver('0.1.0-beta'), null)
  assert.ok((compareSemver('0.1.2', '0.1.1') ?? 0) > 0)
  assert.ok((compareSemver('0.2.0', '0.1.9') ?? 0) > 0)
  assert.ok((compareSemver('1.0.0', '0.9.9') ?? 0) > 0)
  assert.equal(compareSemver('0.1.1', '0.1.1'), 0)
  assert.ok((compareSemver('0.1.0', '0.1.1') ?? 0) < 0)
})

test('isAllowedDownloadUrl allows only HTTPS GitHub release hosts', () => {
  assert.equal(isAllowedDownloadUrl('https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.1.1/SStudioBot-0.1.1-unsigned.dmg'), true)
  assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/foo'), true)
  assert.equal(isAllowedDownloadUrl('https://release-assets.githubusercontent.com/foo'), true)
  assert.equal(isAllowedDownloadUrl('http://github.com/SizeSStudio/SStudioBot/releases'), false)
  assert.equal(isAllowedDownloadUrl('https://evil.example/SStudioBot-0.1.1-unsigned.dmg'), false)
  assert.equal(isAllowedDownloadUrl('https://user:pass' + '@github.com/foo'), false)
  assert.equal(isAllowedDownloadUrl('file:///etc/passwd'), false)
})

test('parseSha256Sums matches exact filename and rejects malformed hashes', () => {
  const hashA = 'a'.repeat(64)
  const hashB = 'b'.repeat(64)
  const text = `${hashA}  SStudioBot-0.1.1-unsigned.dmg\n${hashB} *artifacts/SStudioBot-0.1.1-debug.apk\n`
  assert.equal(parseSha256Sums(text, 'SStudioBot-0.1.1-unsigned.dmg'), hashA)
  assert.equal(parseSha256Sums(text, 'SStudioBot-0.1.1-debug.apk'), hashB)
  assert.equal(parseSha256Sums(text, 'other.dmg'), null)
  assert.equal(parseSha256Sums('notahash  SStudioBot-0.1.1-unsigned.dmg', 'SStudioBot-0.1.1-unsigned.dmg'), null)
})

test('pickReleaseUpdate selects newest client-v* release with macOS DMG and SHA256SUMS', () => {
  const releases = [
    {
      tag_name: 'client-v0.1.0',
      html_url: 'https://github.com/SizeSStudio/SStudioBot/releases/tag/client-v0.1.0',
      assets: [{ name: 'SStudioBot-0.1.0-unsigned.dmg', browser_download_url: 'https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.1.0/SStudioBot-0.1.0-unsigned.dmg' }],
    },
    {
      tag_name: 'client-v0.1.2',
      draft: true,
      assets: [{ name: 'SStudioBot-0.1.2-unsigned.dmg', browser_download_url: 'https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.1.2/SStudioBot-0.1.2-unsigned.dmg' }],
    },
    {
      tag_name: 'client-v0.1.1',
      html_url: 'https://github.com/SizeSStudio/SStudioBot/releases/tag/client-v0.1.1',
      assets: [
        { name: 'SStudioBot-0.1.1-unsigned.dmg', browser_download_url: 'https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.1.1/SStudioBot-0.1.1-unsigned.dmg' },
        { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.1.1/SHA256SUMS.txt' },
      ],
    },
  ]
  const found = pickReleaseUpdate(releases, '0.1.0', 'darwin')
  assert.ok(found)
  assert.equal(found.version, '0.1.1')
  assert.equal(found.assetName, 'SStudioBot-0.1.1-unsigned.dmg')
  assert.ok(found.sumsUrl?.endsWith('SHA256SUMS.txt'))

  const utReleases = [
    {
      tag_name: 'client-v0.3.0',
      html_url: 'https://github.com/SizeSStudio/SStudioBot/releases/tag/client-v0.3.0',
      assets: [
        { name: 'UnTread-0.3.0-unsigned.dmg', browser_download_url: 'https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.3.0/UnTread-0.3.0-unsigned.dmg' },
        { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/SizeSStudio/SStudioBot/releases/download/client-v0.3.0/SHA256SUMS.txt' },
      ],
    },
  ]
  const utFound = pickReleaseUpdate(utReleases, '0.2.0', 'darwin')
  assert.ok(utFound)
  assert.equal(utFound.version, '0.3.0')
  assert.equal(utFound.assetName, 'UnTread-0.3.0-unsigned.dmg')

  assert.equal(pickReleaseUpdate(releases, '0.1.1', 'darwin'), null)
  assert.equal(pickReleaseUpdate(releases, '0.1.0', 'linux'), null)
})

test('detectAppBundlePath identifies packaged UnTread.app / SStudioBot.app and ignores dev Electron.app', () => {
  assert.equal(detectAppBundlePath('/Applications/UnTread.app/Contents/MacOS/UnTread', 'darwin'), '/Applications/UnTread.app')
  assert.equal(detectAppBundlePath('/Applications/SStudioBot.app/Contents/MacOS/SStudioBot', 'darwin'), '/Applications/SStudioBot.app')
  assert.equal(detectAppBundlePath('/Users/example/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', 'darwin'), null)
  assert.equal(detectAppBundlePath('/usr/bin/sbot', 'linux'), null)
})

test('downloadAndVerify enforces exact SHA-256 and deletes tampered files', async () => {
  const payload = Buffer.from('mock-dmg-bytes-for-sbot-updater-test')
  const goodSha = createHash('sha256').update(payload).digest('hex')
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-length': String(payload.byteLength) })
    res.end(payload)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sbot-upd-'))
  const extraHosts = new Set(['127.0.0.1'])
  try {
    const pcts: number[] = []
    const okPath = await downloadAndVerify(`http://127.0.0.1:${port}/pkg.dmg`, dir, 'SStudioBot-0.1.1-unsigned.dmg', goodSha, {
      extraHosts,
      onProgress: (p) => pcts.push(p),
    })
    assert.deepEqual(readFileSync(okPath), payload)
    assert.equal(pcts.at(-1), 100)

    const badSha = 'f'.repeat(64)
    await assert.rejects(
      () => downloadAndVerify(`http://127.0.0.1:${port}/pkg.dmg`, dir, 'bad.dmg', badSha, { extraHosts }),
      /SHA-256 校验未通过/,
    )
    assert.equal(existsSync(path.join(dir, 'bad.dmg')), false)
  } finally {
    server.close()
  }
})
