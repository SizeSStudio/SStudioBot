// Static render-safety test for clients/web/src/render/: guarantees zero raw HTML injection or raw <a>/<img> tags.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const renderDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/render')

test('web render layer never uses dangerouslySetInnerHTML, innerHTML, raw <a>, or raw <img>', () => {
  const files = readdirSync(renderDir).filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
  assert.ok(files.length >= 3, 'expected Markdown, CodeBlock, DiffView')
  for (const f of files) {
    const src = readFileSync(path.join(renderDir, f), 'utf8')
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${f} must not inject raw HTML`)
    assert.equal(/<a[\s>]/.test(src), false, `${f} must route links through LinkGate, not <a>`)
    assert.equal(/<img[\s>]/.test(src), false, `${f} must not render untrusted <img>`)
  }
})
