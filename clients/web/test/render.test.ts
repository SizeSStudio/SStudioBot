// Static render-safety test for clients/web/src/render/: guarantees zero raw HTML injection or raw <a>/<img> tags.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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

test('DisagreementsSection and ReflectView wire /api/v1/disagreements safely without raw HTML or remote assets', () => {
  const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
  const reflectSubdir = path.join(webSrc, 'views/reflect')
  const reflectParts = [readFileSync(path.join(webSrc, 'views/ReflectView.tsx'), 'utf8')]
  if (existsSync(reflectSubdir)) {
    for (const f of readdirSync(reflectSubdir).sort()) {
      if (f.endsWith('.ts') || f.endsWith('.tsx')) reflectParts.push(readFileSync(path.join(reflectSubdir, f), 'utf8'))
    }
  }
  const reflectSrc = reflectParts.join('\n')
  const disagreeSrc = readFileSync(path.join(webSrc, 'components/DisagreementsSection.tsx'), 'utf8')
  assert.ok(reflectSrc.includes('/api/v1/disagreements'), 'ReflectView must query /api/v1/disagreements')
  assert.ok(reflectSrc.includes('DisagreementsSection'), 'ReflectView must render DisagreementsSection')
  for (const [name, src] of [['ReflectView.tsx', reflectSrc], ['DisagreementsSection.tsx', disagreeSrc]] as const) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<img[\s>]/.test(src), false, `${name} must not load remote images`)
    assert.equal(/https?:\/\//.test(src), false, `${name} must not embed remote URLs`)
  }
})

test('LocalMarkdownImage only binds blob: object URLs and never injects HTML or fetches directly', () => {
  const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
  const src = readFileSync(path.join(webSrc, 'components/LocalMarkdownImage.tsx'), 'utf8')
  assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, 'must not inject raw HTML')
  assert.equal(/<a[\s>]/.test(src), false, 'must not render raw <a>')
  assert.equal(/<(?:iframe|object|embed)[\s>]/i.test(src), false, 'must not embed active frames/objects')
  assert.equal(/\bfetch\s*\(/.test(src), false, 'must not call fetch() directly')
  assert.equal(/https?:\/\//.test(src), false, 'must not embed remote URLs')
  assert.ok(src.includes("startsWith('blob:')"), 'must enforce startsWith(\'blob:\') before rendering <img>')
})
