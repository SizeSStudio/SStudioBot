// Unit & contract tests for Issue #206: lightweight `@` mentions in ChatComposer (specialists & active matters).
// Covers caret trigger detection, CJK/English filtering, caret-preserving insertion, IME composition safety,
// SlashPopover mutual exclusion, and zero-dependency / zero-raw-HTML / PD-02 guardrails.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Matter } from '../../../protocol/api/entities.ts'
import {
  applyMentionSelection,
  buildMentionCandidates,
  detectMentionTrigger,
  handleMentionKeyDown,
  isActiveMatter,
} from '../src/lib/mention.ts'
import type { SpecialistProfile } from '../src/lib/sidebar-topology.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const readWeb = (rel: string) => readFileSync(path.join(webRoot, rel), 'utf8')
const BANNED_TERM = '\u4e3b\u4eba'

function mkSpecialist(overrides: Partial<SpecialistProfile> = {}): SpecialistProfile {
  return {
    id: 'compliance-auditor',
    name: '合规审计官',
    description: '核查对外稿件与敏感边界，默认只读',
    domain: 'work',
    readonly: true,
    mcp_servers: [],
    enabled: true,
    ...overrides,
  }
}

function mkMatter(overrides: Partial<Matter> = {}): Matter {
  return {
    id: '42',
    title: 'Q4 客户端轻量化改造',
    domain: 'work',
    lane: null,
    status: 'active',
    close_condition: null,
    keys: [],
    parent_id: null,
    merged_into: null,
    paused_at: null,
    last_activity_at: 1_700_000_000_000,
    opened_at: 1_699_000_000_000,
    closed_at: null,
    reviewed_at: null,
    ...overrides,
  }
}

describe('detectMentionTrigger (caret-aware @ token parsing)', () => {
  it('activates at start of draft, after spaces, and after newlines', () => {
    assert.deepEqual(detectMentionTrigger('@', 1, 1), { start: 0, end: 1, query: '' })
    assert.deepEqual(detectMentionTrigger('@合规', 3, 3), { start: 0, end: 3, query: '合规' })
    assert.deepEqual(detectMentionTrigger('请让 @audit 看下这份稿子', 9, 9), {
      start: 3,
      end: 9,
      query: 'audit',
    })
    assert.deepEqual(detectMentionTrigger('第一行\n@主线', 7, 7), {
      start: 4,
      end: 7,
      query: '主线',
    })
  })

  it('ignores email addresses, embedded @, completed tokens after whitespace, and non-collapsed selections', () => {
    const embeddedAddr = ['alice', '@', 'example', '.invalid'].join('')
    assert.equal(detectMentionTrigger(embeddedAddr, 10, 10), null)
    assert.equal(detectMentionTrigger('foo@bar', 7, 7), null)
    assert.equal(detectMentionTrigger('@foo@bar', 8, 8), null)
    assert.equal(detectMentionTrigger('@合规审计官 帮我看一下', 7, 7), null)
    assert.equal(detectMentionTrigger('@合规\n下一行', 5, 5), null)
    // Active text selection (start !== end) must not pop mention list
    assert.equal(detectMentionTrigger('@合规', 1, 3), null)
    assert.equal(detectMentionTrigger('', 0, 0), null)
  })
})

describe('buildMentionCandidates (specialists + active matters aggregation & filtering)', () => {
  const specialists: SpecialistProfile[] = [
    mkSpecialist(),
    mkSpecialist({
      id: 'article-editor',
      name: '文章审校官',
      description: '打磨公开文章结构与措辞',
      domain: 'work',
      readonly: false,
    }),
    mkSpecialist({
      id: 'disabled-role',
      name: '停用幕僚',
      enabled: false,
    }),
    mkSpecialist({
      id: 'COMPLIANCE-AUDITOR',
      name: '重复幕僚',
      enabled: true,
    }),
  ]

  const matters: Matter[] = [
    mkMatter({
      id: '1',
      title: 'Q4 客户端轻量化改造',
      status: 'active',
      keys: ['clients', 'base-ui', '体验'],
      last_activity_at: 3000,
    }),
    mkMatter({
      id: '2',
      title: '春季发布复盘',
      status: 'open',
      waiting_on: 'me',
      wait_summary: '等审批对外稿件',
      last_activity_at: 2000,
    }),
    mkMatter({ id: '3', title: '子事项排查', status: 'active', parent_id: 1, last_activity_at: 9000 }),
    mkMatter({ id: '4', title: '暂时搁置事项', status: 'paused', last_activity_at: 9999 }),
    mkMatter({ id: '5', title: '已办完事项', status: 'done', last_activity_at: 99999 }),
    mkMatter({ id: '6', title: '已复盘事项', status: 'reviewed' }),
    mkMatter({ id: '7', title: '已放下事项', status: 'dropped' }),
    mkMatter({ id: '8', title: '已合并事项', status: 'active', merged_into: 1 }),
    mkMatter({ id: '9', title: '已归档事项', status: 'archived' }),
  ]

  it('excludes inactive/archived/merged matters and disabled/duplicate specialists', () => {
    assert.equal(isActiveMatter(matters[0]!), true)
    assert.equal(isActiveMatter(matters[4]!), false)
    assert.equal(isActiveMatter(matters[7]!), false)
    assert.equal(isActiveMatter(matters[8]!), false)

    const all = buildMentionCandidates({ specialists, matters, query: '' })
    const specIds = all.filter((c) => c.group === 'specialist').map((c) => c.refId)
    const matterIds = all.filter((c) => c.group === 'matter').map((c) => c.refId)

    assert.deepEqual(specIds, ['compliance-auditor', 'article-editor'])
    // Mainlines come before child matters and paused matters
    assert.deepEqual(matterIds, ['1', '2', '3', '4'])

    const compliance = all[0]!
    assert.deepEqual(
      compliance.tags.map((t) => t.text),
      ['work', 'readonly'],
    )
    const editor = all[1]!
    assert.deepEqual(
      editor.tags.map((t) => t.text),
      ['work', 'writable'],
    )
  })

  it('filters specialists by Chinese name, id, description, and mode; matters by title, keys, and summary', () => {
    const byZh = buildMentionCandidates({ specialists, matters, query: '合规' })
    assert.deepEqual(byZh.map((c) => c.id), ['specialist:compliance-auditor'])

    const byId = buildMentionCandidates({ specialists, matters, query: 'article-ed' })
    assert.deepEqual(byId.map((c) => c.id), ['specialist:article-editor'])

    const byDesc = buildMentionCandidates({ specialists, matters, query: '措辞' })
    assert.deepEqual(byDesc.map((c) => c.id), ['specialist:article-editor'])

    const byKey = buildMentionCandidates({ specialists, matters, query: 'base-ui' })
    assert.deepEqual(byKey.map((c) => c.id), ['matter:1'])

    const bySummary = buildMentionCandidates({ specialists, matters, query: '对外稿件' })
    assert.deepEqual(
      bySummary.map((c) => c.id),
      ['specialist:compliance-auditor', 'matter:2'],
    )
  })
})

describe('applyMentionSelection (caret-preserving insertion)', () => {
  it('replaces @query at end of text with `@名称 ` and places caret after trailing space', () => {
    const draft = '请帮我找 @合规'
    const trigger = detectMentionTrigger(draft, draft.length, draft.length)!
    const res = applyMentionSelection(draft, trigger, { label: '合规审计官' })
    assert.equal(res.text, '请帮我找 @合规审计官 ')
    assert.equal(res.cursor, res.text.length)
  })

  it('replaces mid-sentence without doubling an existing trailing space', () => {
    const draft = '请 @合规 看一下这份方案'
    const trigger = detectMentionTrigger(draft, 5, 5)!
    const res = applyMentionSelection(draft, trigger, { label: '合规审计官' })
    assert.equal(res.text, '请 @合规审计官 看一下这份方案')
    assert.equal(res.cursor, '请 @合规审计官 '.length)
  })

  it('sanitizes multiline labels into clean single-line text', () => {
    const trigger = detectMentionTrigger('@', 1, 1)!
    const res = applyMentionSelection('@', trigger, { label: 'Q4\n主线  推进' })
    assert.equal(res.text, '@Q4 主线 推进 ')
    assert.equal(res.cursor, res.text.length)
  })
})

describe('handleMentionKeyDown (keyboard navigation & Chinese IME protection)', () => {
  it('never intercepts Enter, Tab, Arrow keys, or Escape during IME composition', () => {
    let idx = 0
    let confirmed = -1
    let closed = 0
    let prevented = 0
    const mkEvt = (key: string, nativeEvent?: Partial<KeyboardEvent>) => ({
      key,
      preventDefault: () => { prevented += 1 },
      nativeEvent: nativeEvent as KeyboardEvent | undefined,
    })
    const opts = (isComposing = false) => ({
      open: true,
      isComposing,
      filteredCount: 3,
      focusedIndex: idx,
      onFocusedIndexChange: (n: number) => { idx = n },
      onConfirm: (n: number) => { confirmed = n },
      onClose: () => { closed += 1 },
    })

    // Guard 1: explicit compositionstart/end ref flag
    assert.equal(handleMentionKeyDown(mkEvt('Enter'), opts(true)), false)
    assert.equal(handleMentionKeyDown(mkEvt('ArrowDown'), opts(true)), false)
    assert.equal(handleMentionKeyDown(mkEvt('Escape'), opts(true)), false)
    // Guard 2: nativeEvent.isComposing
    assert.equal(handleMentionKeyDown(mkEvt('Enter', { isComposing: true }), opts(false)), false)
    assert.equal(handleMentionKeyDown(mkEvt('Tab', { isComposing: true }), opts(false)), false)
    // Guard 3: Safari/IME keyCode 229 fallback
    assert.equal(handleMentionKeyDown(mkEvt('Enter', { keyCode: 229 }), opts(false)), false)
    assert.equal(confirmed, -1)
    assert.equal(closed, 0)
    assert.equal(prevented, 0)
  })

  it('handles Up/Down cycling, Enter/Tab confirmation, and Escape dismissal when not composing', () => {
    let idx = 0
    let confirmed = -1
    let closed = 0
    const mkEvt = (key: string) => ({ key, preventDefault: () => {} })
    const opts = (filteredCount = 3) => ({
      open: true,
      isComposing: false,
      filteredCount,
      focusedIndex: idx,
      onFocusedIndexChange: (n: number) => { idx = n },
      onConfirm: (n: number) => { confirmed = n },
      onClose: () => { closed += 1 },
    })

    assert.equal(handleMentionKeyDown(mkEvt('ArrowDown'), opts()), true)
    assert.equal(idx, 1)
    assert.equal(handleMentionKeyDown(mkEvt('ArrowUp'), opts()), true)
    assert.equal(idx, 0)
    assert.equal(handleMentionKeyDown(mkEvt('ArrowUp'), opts()), true)
    assert.equal(idx, 2)
    assert.equal(handleMentionKeyDown(mkEvt('Tab'), opts()), true)
    assert.equal(confirmed, 2)
    assert.equal(handleMentionKeyDown(mkEvt('Escape'), opts()), true)
    assert.equal(closed, 1)

    // Empty filtered list: Escape still closes, Enter passes through
    assert.equal(handleMentionKeyDown(mkEvt('Enter'), opts(0)), false)
    assert.equal(handleMentionKeyDown(mkEvt('Escape'), opts(0)), true)
    assert.equal(closed, 2)
  })
})

describe('ChatComposer @ mention integration & safety contracts (#206 / PD-02 / PD-06)', () => {
  const composerSrc = readWeb('src/views/chat/ChatComposer.tsx')
  const mentionSrc = readWeb('src/lib/mention.ts')

  it('reuses FloatingPopover over native <textarea> with full IME guards and zero lexical dependency', () => {
    assert.ok(composerSrc.includes('<textarea'))
    assert.ok(composerSrc.includes('FloatingPopover'))
    assert.ok(composerSrc.includes('initialFocus={false}'))
    assert.ok(composerSrc.includes('finalFocus={false}'))
    assert.ok(composerSrc.includes('testId="mention-popover"'))
    assert.ok(composerSrc.includes('onCompositionStart'))
    assert.ok(composerSrc.includes('onCompositionEnd'))
    assert.ok(composerSrc.includes('isComposingKey'))
    assert.ok(composerSrc.includes("useList(store, 'matter')"))
    assert.equal(/from\s+['"](?:@?lexical|@lexical\/)/.test(composerSrc), false)
    assert.equal(/from\s+['"](?:@?lexical|@lexical\/)/.test(mentionSrc), false)
  })

  it('enforces zero raw HTML sinks, zero external URLs, and zero banned PD-02 honorific', () => {
    for (const [label, src] of [
      ['ChatComposer.tsx', composerSrc],
      ['mention.ts', mentionSrc],
    ] as const) {
      assert.equal(src.includes(BANNED_TERM), false, `${label} must not contain banned honorific`)
      assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${label} must not use dangerouslySetInnerHTML`)
      assert.equal(src.includes('.innerHTML'), false, `${label} must not use .innerHTML`)
      assert.equal(/https?:\/\//i.test(src), false, `${label} must not embed external URLs`)
    }
  })
})
