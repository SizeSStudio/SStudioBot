// Unit & static safety/tone tests for US-03 「今日留意」 (ChatView + MorningNoticeCard + morning.ts).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Outlook, Reading, Timer } from '../../../protocol/api/entities.ts'
import type { MorningRes } from '../../../protocol/api/ledgers.ts'
import {
  buildMorningViewModel,
  firstPlainSentence,
  formatMorningClock,
  hasMorningContent,
  MAX_MORNING_OUTLOOKS,
  MAX_MORNING_READINGS,
  nightCatLabel,
  pickPrimaryOutlook,
  pickPrimaryReading,
} from '../src/components/chat/morning.ts'

const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')

function emptyMorning(over: Partial<MorningRes> = {}): MorningRes {
  return {
    seq: 10,
    date: '2026-12-03',
    brief: null,
    readings: [],
    outlooks: [],
    night: [],
    fyi: 0,
    tidy_pending: 0,
    suggestions_new: 0,
    timers: [],
    ...over,
  }
}

function makeTimer(over: Partial<Timer> = {}): Timer {
  return {
    id: 't1',
    kind: 'followup',
    lane: 'console:main',
    due_at: new Date(2026, 11, 3, 9, 30, 0, 0).getTime(),
    note: '核对版本发布清单',
    status: 'pending',
    created_by: 'owner',
    matter_id: null,
    task_id: null,
    fired_at: null,
    ts: new Date(2026, 11, 2, 18, 0, 0, 0).getTime(),
    ...over,
  }
}

function makeOutlook(over: Partial<Outlook> = {}): Outlook {
  return {
    id: 'o1',
    horizon: 'day',
    period: '2026-12-03',
    lane: 'console:main',
    parent_id: null,
    text: '今天上午事项较密，先把阻塞审批清完再展开新议题。',
    why_refs: ['matter:1'],
    look_for: '临近午休前是否又同时开了三条新线',
    revisit_at: '2026-12-03',
    reading_ids: [],
    frozen_hash: 'abc123',
    status: 'sent',
    matter_id: null,
    ts: new Date(2026, 11, 3, 8, 30, 0, 0).getTime(),
    revisits: [],
    ...over,
  }
}

function makeReading(over: Partial<Reading> = {}): Reading {
  return {
    id: 'r1',
    ts: new Date(2026, 11, 3, 8, 25, 0, 0).getTime(),
    lens: 'liuyao',
    lens_name: '六爻',
    method: 'day',
    profile_version: 'liuyao-v1',
    question: '今日节奏参考',
    horizon: 'day',
    period: '2026-12-03',
    matter_id: null,
    outlook_id: null,
    reading: '## 今日参考\n先收口再外扩，重要沟通放慢半拍。后半段再评估是否推进次要项。',
    notice: ['先收口手头主线'],
    claims: [{ claim: '午后易有临时插单', revisit_at: '2026-12-03', look_for: '是否被打断主线' }],
    chart_ref: null,
    frozen_hash: 'hash-r1',
    status: 'done',
    error: null,
    requested_by: 'job',
    done_at: new Date(2026, 11, 3, 8, 26, 0, 0).getTime(),
    revisits: [],
    ...over,
  }
}

test('empty morning payload produces null view model (zero placeholder)', () => {
  assert.equal(buildMorningViewModel(null), null)
  assert.equal(buildMorningViewModel(undefined), null)
  assert.equal(hasMorningContent(emptyMorning()), false)
  assert.equal(
    buildMorningViewModel(
      emptyMorning({
        brief: { run_id: 'run_1', thread_id: 'th_1', item_ref: 'item:1', ts: 1700000000000 },
        ease: { on: false },
        ease_line: '   ',
        night: [{ cat: 'approval', n: 0 }],
      }),
    ),
    null,
  )
  // Blank outlook text and failed readings must not produce a ghost card either.
  assert.equal(
    buildMorningViewModel(
      emptyMorning({
        outlooks: [makeOutlook({ text: '   ' })],
        readings: [makeReading({ status: 'failed', reading: '不应展示的失败记录' })],
      }),
    ),
    null,
  )
})

test('timers-only payload sorts by due_at and computes concise summary', () => {
  const late = makeTimer({
    id: 't2',
    due_at: new Date(2026, 11, 3, 15, 5, 0, 0).getTime(),
    note: null,
  })
  const early = makeTimer({
    id: 't1',
    due_at: new Date(2026, 11, 3, 9, 30, 0, 0).getTime(),
    note: '  确认评审结论  ',
  })

  const vm = buildMorningViewModel(emptyMorning({ timers: [late, early] }))
  assert.ok(vm)
  assert.equal(vm.date, '2026-12-03')
  assert.equal(vm.timers.length, 2)
  assert.equal(vm.timers[0]!.id, 't1')
  assert.equal(vm.timers[0]!.timeLabel, '09:30')
  assert.equal(vm.timers[0]!.note, '确认评审结论')
  assert.equal(vm.timers[1]!.id, 't2')
  assert.equal(vm.timers[1]!.timeLabel, '15:05')
  assert.equal(vm.timers[1]!.note, '到点再看一眼')
  assert.equal(vm.outlook, null)
  assert.equal(vm.reading, null)
  assert.deepEqual(vm.badges, [])
  assert.equal(vm.summaryText, '今日提醒 2')
})

test('multiple outlooks strictly pick at most 1 primary outlook', () => {
  assert.equal(MAX_MORNING_OUTLOOKS, 1)
  const o1 = makeOutlook({ id: 'o1', text: '第一条核心观察', look_for: '观察信号 A' })
  const o2 = makeOutlook({ id: 'o2', text: '第二条不应堆砌展示' })
  const o3 = makeOutlook({ id: 'o3', text: '第三条也不应展示' })

  const picked = pickPrimaryOutlook([o1, o2, o3])
  assert.ok(picked)
  assert.equal(picked.id, 'o1')
  assert.equal(picked.text, '第一条核心观察')
  assert.equal(picked.lookFor, '观察信号 A')

  const vm = buildMorningViewModel(emptyMorning({ outlooks: [o1, o2, o3] }))
  assert.ok(vm)
  assert.equal(vm.outlook?.id, 'o1')
  assert.equal(vm.summaryText, '留意 1')

  // Skips leading empty outlook while still taking strictly 1
  const skipped = pickPrimaryOutlook([makeOutlook({ id: 'blank', text: '  ' }), o2, o3])
  assert.equal(skipped?.id, 'o2')
})

test('readings pick at most 1 neutral reference perspective with plain single-sentence excerpt', () => {
  assert.equal(MAX_MORNING_READINGS, 1)
  const failed = makeReading({ id: 'r0', status: 'failed', reading: '出错了' })
  const r1 = makeReading({ id: 'r1', lens: 'liuyao', lens_name: '六爻' })
  const r2 = makeReading({ id: 'r2', lens: 'ziwei', lens_name: '紫微', reading: '第二条视角' })

  const picked = pickPrimaryReading([failed, r1, r2])
  assert.ok(picked)
  assert.equal(picked.id, 'r1')
  assert.equal(picked.sourceName, '六爻')
  assert.equal(picked.excerpt, '先收口再外扩，重要沟通放慢半拍。')

  // Fallback to notice when reading body is absent, and agent lens label
  const fromNotice = pickPrimaryReading([
    makeReading({
      id: 'r3',
      lens: 'agent',
      lens_name: null,
      reading: null,
      notice: ['- **重点**：先回应外部确认'],
      claims: [],
    }),
  ])
  assert.ok(fromNotice)
  assert.equal(fromNotice.sourceName, '事实视角')
  assert.equal(fromNotice.excerpt, '重点：先回应外部确认')
})

test('combined facts compute concise summary and only non-zero badges', () => {
  const vm = buildMorningViewModel(
    emptyMorning({
      timers: [makeTimer()],
      outlooks: [makeOutlook(), makeOutlook({ id: 'o2', text: '被折叠过滤的第二条' })],
      readings: [makeReading()],
      night: [
        { cat: 'approval', n: 2 },
        { cat: 'task', n: 1 },
        { cat: 'fyi', n: 0 },
      ],
      fyi: 4,
      tidy_pending: 2,
      suggestions_new: 1,
      ease_line: '省心中 · 第 2 天',
    }),
  )
  assert.ok(vm)
  assert.equal(vm.summaryText, '今日提醒 1 · 留意 1 · 参考视角 1 · 夜里 3 · 知悉 4 · 待整理 2 · 新建议 1')
  assert.equal(vm.easeLine, '省心中 · 第 2 天')
  assert.deepEqual(
    vm.badges.map((b) => [b.key, b.label, b.count]),
    [
      ['night:approval', '夜里 · 审批', 2],
      ['night:task', '夜里 · 任务待看', 1],
      ['fyi', '知道就好', 4],
      ['tidy', '待整理', 2],
      ['suggestions', '新建议', 1],
    ],
  )
  assert.equal(nightCatLabel('unknown_cat'), 'unknown_cat')
})

test('ease_line alone still triggers restrained morning card', () => {
  const vm = buildMorningViewModel(emptyMorning({ ease_line: '省心中 · 第 1 天' }))
  assert.ok(vm)
  assert.equal(vm.summaryText, '省心中')
  assert.equal(vm.easeLine, '省心中 · 第 1 天')
  assert.deepEqual(vm.badges, [])
})

test('untrusted HTML-like text stays plain text and clock handles invalid timestamps', () => {
  const xss = '<script>alert(1)</script><img src=x onerror=1> 今日先核对配置。'
  assert.equal(firstPlainSentence(xss), '<script>alert(1)</script><img src=x onerror=1> 今日先核对配置。')
  assert.equal(formatMorningClock(Number.NaN), '--:--')

  const longText = '一'.repeat(120)
  const truncated = firstPlainSentence(longText, 40)
  assert.ok(truncated && truncated.length === 40 && truncated.endsWith('…'))
})

test('MorningNoticeCard and ChatView wire /api/v1/morning safely with restrained tone and PR #111 motion', () => {
  const chatSrc = readFileSync(path.join(webSrc, 'views/ChatView.tsx'), 'utf8')
  const cardSrc = readFileSync(path.join(webSrc, 'components/chat/MorningNoticeCard.tsx'), 'utf8')
  const logicSrc = readFileSync(path.join(webSrc, 'components/chat/morning.ts'), 'utf8')

  // ChatView must request /api/v1/morning only when paired and mount MorningNoticeCard
  assert.match(chatSrc, /useHubGet<MorningRes>\(\s*pairing\s*\?\s*['"]\/api\/v1\/morning['"]\s*:\s*null\s*\)/)
  assert.ok(chatSrc.includes('<MorningNoticeCard'), 'ChatView must render MorningNoticeCard')

  // Default collapsed + PR #111 motion primitives (.ut-reveal / .ut-chevron)
  assert.match(cardSrc, /useState\(false\)/, 'MorningNoticeCard must default to collapsed')
  assert.ok(cardSrc.includes('ut-reveal'), 'MorningNoticeCard must use PR #111 .ut-reveal motion')
  assert.ok(cardSrc.includes('ut-chevron'), 'MorningNoticeCard must use PR #111 .ut-chevron reduced-motion guard')

  // Safety & tone red lines (no raw HTML, no remote assets, no forbidden wording, PD-02)
  for (const [name, src] of [
    ['MorningNoticeCard.tsx', cardSrc],
    ['morning.ts', logicSrc],
  ] as const) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<a[\s>]/.test(src), false, `${name} must not render raw <a>`)
    assert.equal(/<img[\s>]/.test(src), false, `${name} must not render raw <img>`)
    assert.equal(/https?:\/\//.test(src), false, `${name} must not embed remote URLs`)
    for (const banned of ['主人', '运势', '吉凶', '宜忌', '鸡汤', '每日语录']) {
      assert.equal(src.includes(banned), false, `${name} must not contain banned wording: ${banned}`)
    }
  }
})
