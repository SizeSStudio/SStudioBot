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
    // #143: the one <img> is LocalImage's, fed only by the data: URL built from the hub's bytes
    if (f !== 'LocalImage.tsx') assert.equal(/<img[\s>]/.test(src), false, `${f} must not render untrusted <img>`)
  }
})

test('LocalImage: exactly one <img>, its src is the pulled data: URL, never the markdown address', () => {
  const src = readFileSync(path.join(renderDir, 'LocalImage.tsx'), 'utf8')
  assert.equal(src.match(/<img[\s>]/g)?.length, 1)
  const srcAttrs = [...src.matchAll(/\bsrc=\{([^}]+)\}/g)].map((m) => m[1]!.trim())
  assert.deepEqual(srcAttrs, ['state.url'])
  assert.match(src, /setState\(r\.ok \? \{ s: 'ok', url: r\.url \}/)
  assert.match(src, /pullLocalImage\(/)
  assert.equal(/srcSet|srcset|fetch\(|new Image\(/.test(src), false)
  const md = readFileSync(path.join(renderDir, 'Markdown.tsx'), 'utf8')
  assert.match(md, /localImagePath\(n\.src\)/, 'Markdown only hands LocalImage what localImagePath accepted')
})

test('DisagreementsSection and ReflectView wire /api/v1/disagreements safely without raw HTML or remote assets', () => {
  const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
  const reflectSrc = readFileSync(path.join(webSrc, 'views/ReflectView.tsx'), 'utf8')
  const disagreeSrc = readFileSync(path.join(webSrc, 'components/DisagreementsSection.tsx'), 'utf8')
  assert.ok(reflectSrc.includes('/api/v1/disagreements'), 'ReflectView must query /api/v1/disagreements')
  assert.ok(reflectSrc.includes('DisagreementsSection'), 'ReflectView must render DisagreementsSection')
  for (const [name, src] of [['ReflectView.tsx', reflectSrc], ['DisagreementsSection.tsx', disagreeSrc]] as const) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<img[\s>]/.test(src), false, `${name} must not load remote images`)
    assert.equal(/https?:\/\//.test(src), false, `${name} must not embed remote URLs`)
  }
})
