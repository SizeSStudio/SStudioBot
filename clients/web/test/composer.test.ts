import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')

describe('ChatComposer 1.0 single-row layout & Stop/Send ergonomics (#171)', () => {
  const composerSrc = readFileSync(path.join(webRoot, 'src/views/chat/ChatComposer.tsx'), 'utf8')
  const switcherSrc = readFileSync(path.join(webRoot, 'src/components/chat/TierSwitcher.tsx'), 'utf8')
  const cssSrc = readFileSync(path.join(webRoot, 'src/styles/workbench.css'), 'utf8')

  it('keeps the composer toolbar single-row without wrapping status pills onto a second line', () => {
    assert.ok(composerSrc.includes('data-testid="composer-toolbar"'))
    const barIdx = composerSrc.indexOf('data-testid="composer-toolbar"')
    const barSlice = composerSrc.slice(barIdx)
    assert.equal(barSlice.includes('flex-wrap'), false, 'composer toolbar must stay single-row without flex-wrap')
    assert.equal(barSlice.includes('私人对话'), false, 'domain tag belongs in thread header, not composer toolbar')
    assert.equal(barSlice.includes('agy 订阅'), false, 'agy badge belongs inside TierSwitcher popover, not as standalone composer pill')
    assert.equal(barSlice.includes('↵ 发送'), false, 'enter hint belongs in send button tooltip, not inline toolbar text')
  })

  it('unifies circular Send/Stop action so Stop never squishes into two vertical characters', () => {
    assert.ok(composerSrc.includes('activeRun && !canSend'), 'idle draft during active run should swap Send for circular Stop')
    assert.ok(composerSrc.includes('data-testid="stop-run"'))
    assert.ok(composerSrc.includes('data-testid="chat-send"'))
    assert.equal(composerSrc.includes('<span>停止</span>'), false, 'Stop button should use a crisp circular square icon without wrappable text')
  })

  it('preserves all required testids and moves engine/ease controls cleanly into TierSwitcher popover', () => {
    for (const id of ['chat-composer', 'composer-attach', 'composer-dispatch-toggle', 'thinking-toggle', 'stop-run', 'chat-send']) {
      assert.ok(composerSrc.includes(`data-testid="${id}"`), `missing data-testid="${id}"`)
    }
    assert.ok(switcherSrc.includes('data-testid="tier-switcher-trigger"'))
    assert.ok(switcherSrc.includes('data-testid="tier-switcher-menu"'))
    assert.ok(switcherSrc.includes('data-testid="composer-ease-toggle"'))
    assert.ok(switcherSrc.includes('agy 订阅'))
    assert.match(cssSrc, /--r-composer:\s*18px;/)
  })
})
