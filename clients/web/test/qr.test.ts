import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { encodeQrMatrix, qrMatrixToPath, type QrMatrix } from '../src/lib/qrMatrix.ts'

function at(m: QrMatrix, r: number, c: number): boolean {
  return m.modules[r * m.size + c]!
}

function assertFinderAt(m: QrMatrix, top: number, left: number) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const border = dr === 0 || dr === 6 || dc === 0 || dc === 6
      const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
      assert.equal(at(m, top + dr, left + dc), border || core, `finder mismatch at (${top + dr},${left + dc})`)
    }
  }
}

test('encodeQrMatrix produces valid ISO/IEC 18004 structure for Feishu OAuth URLs', () => {
  const url = 'https://open.feishu.cn/page/cli?user_code=ABCD-EFGH&from=untread'
  const m = encodeQrMatrix(url)

  assert.equal(m.size, 17 + m.version * 4)
  assert.equal(m.modules.length, m.size * m.size)
  assert.ok(m.version >= 3 && m.version <= 6, `expected version 3..6, got ${m.version}`)
  assert.ok(m.mask >= 0 && m.mask <= 7)

  // Three 7x7 finder patterns
  assertFinderAt(m, 0, 0)
  assertFinderAt(m, 0, m.size - 7)
  assertFinderAt(m, m.size - 7, 0)

  // Dark module at (size - 8, 8)
  assert.equal(at(m, m.size - 8, 8), true)

  // Timing patterns along row 6 and col 6
  for (let i = 8; i < m.size - 8; i++) {
    assert.equal(at(m, 6, i), i % 2 === 0, `row timing mismatch at col ${i}`)
    assert.equal(at(m, i, 6), i % 2 === 0, `col timing mismatch at row ${i}`)
  }

  // Format info redundancy: top-left copy matches split top-right/bottom-left copy
  assert.equal(at(m, 0, 8), at(m, 8, m.size - 1))
  assert.equal(at(m, 8, 0), at(m, m.size - 1, 8))

  // Compact SVG path output
  const d = qrMatrixToPath(m, 4)
  assert.ok(d.startsWith('M4 4h7v1h-7z'), `expected top-left finder run, got ${d.slice(0, 32)}`)
  assert.ok(d.length > 200)
})

test('encodeQrMatrix scales cleanly from short payloads to long UTF-8 URLs and rejects overflow', () => {
  const short = encodeQrMatrix('untread://pair#v1.demo')
  assert.equal(short.version, 2)
  assert.equal(short.size, 25)

  const longUrl = `https://accounts.larksuite.com/oauth/v1/device?user_code=WXYZ-9876&redirect=${'a'.repeat(220)}`
  const large = encodeQrMatrix(longUrl)
  assert.ok(large.version >= 10, `expected v10+ for 280+ bytes, got v${large.version}`)
  assert.equal(large.size, 17 + large.version * 4)
  assertFinderAt(large, 0, 0)
  assertFinderAt(large, 0, large.size - 7)
  assertFinderAt(large, large.size - 7, 0)

  assert.throws(() => encodeQrMatrix('x'.repeat(600)), /too long/i)
})

test('QrSvg.tsx stays CSP-safe (no dangerouslySetInnerHTML, no img, no canvas, no remote URLs)', () => {
  const src = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/components/QrSvg.tsx'),
    'utf8',
  )
  assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false)
  assert.equal(/<img[\s>]|<canvas[\s>]/.test(src), false)
  assert.equal(/https?:\/\//.test(src), false)
})
