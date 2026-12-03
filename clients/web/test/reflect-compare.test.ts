// Unit & static safety/tone tests for Issue #127 (US-26 daily compare in ReflectView).
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Body, Crosscheck, Outlook, Reading } from '../../../protocol/api/entities.ts'
import type { LifeLine } from '../../../protocol/api/ledgers.ts'
import {
  buildDailyCompareModel,
  buildDayStrip,
  buildReflectFactSummary,
  buildWindowDates,
  clearReflectCompareDate,
  consumeReflectCompareDate,
  countWindowReferences,
  formatDayHeader,
  formatSleepDuration,
  isLocalDateStr,
  openReflectCompare,
  parseTimelineRef,
  peekReflectCompareDate,
  shiftLocalDate,
  stripPlainExcerpt,
} from '../src/lib/reflect-compare.ts'

const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')

function makeOutlook(over: Partial<Outlook> = {}): Outlook {
  return {
    id: 'ol-1',
    horizon: 'day',
    period: '2026-12-03',
    lane: 'console:main',
    parent_id: null,
    text: '上午优先把阻塞评审收口，再考虑展开新议题。',
    why_refs: ['matter:1'],
    look_for: '临近中午是否又并行新开两条线',
    revisit_at: '2026-12-03',
    reading_ids: [],
    frozen_hash: 'demo-hash-ol1',
    status: 'sent',
    matter_id: null,
    ts: new Date(2026, 11, 3, 8, 30, 0, 0).getTime(),
    revisits: [],
    ...over,
  }
}

function makeReading(over: Partial<Reading> = {}): Reading {
  return {
    id: 'rd-1',
    ts: new Date(2026, 11, 3, 8, 20, 0, 0).getTime(),
    lens: 'liuyao',
    lens_name: '六爻',
    method: 'day',
    profile_version: 'demo-v1',
    question: '今日推进节奏参考',
    horizon: 'day',
    period: '2026-12-03',
    matter_id: null,
    outlook_id: null,
    reading: '## 参考要点\n- **先收口**：主线先落定再处理临时插入事项。',
    notice: ['先稳住主线节奏'],
    claims: [{ claim: '午后易出现临时同步需求', revisit_at: '2026-12-03', look_for: '是否打断主线' }],
    chart_ref: null,
    frozen_hash: 'demo-hash-rd1',
    status: 'done',
    error: null,
    requested_by: 'job',
    done_at: new Date(2026, 11, 3, 8, 25, 0, 0).getTime(),
    revisits: [],
    ...over,
  }
}

function makeCrosscheck(over: Partial<Crosscheck> = {}): Crosscheck {
  return {
    id: 'cc-1',
    ts: new Date(2026, 11, 3, 9, 10, 0, 0).getTime(),
    kind: 'outlook',
    matter_id: null,
    outlook_id: 1,
    person_id: null,
    question: '今早节奏互参',
    prompt_version: 'v1',
    sources: [{ slot: 'facts', refs: ['matter:1'] }],
    reading_ids: [1],
    agreements: '多方信息均指向先收口旧账。',
    divergences: null,
    blind_spots: null,
    suggestion: null,
    disputes: [],
    frozen_hash: 'demo-hash-cc1',
    status: 'done',
    feeling: null,
    owner_words: null,
    revisited_at: null,
    ...over,
  }
}

function makeBody(over: Partial<Body> = {}): Body {
  return {
    id: 'bd-1',
    ts: new Date(2026, 11, 3, 7, 45, 0, 0).getTime(),
    date: '2026-12-03',
    kind: 'daily_summary',
    summary: '睡眠平稳，早起精神尚可。',
    metrics: { sleep_min: 445, steps: 6820, hr_rest: 58 },
    source: 'owner_chat',
    raw_ref: null,
    confirmed: true,
    note: null,
    ...over,
  }
}

function makeLine(over: Partial<LifeLine> = {}): LifeLine {
  return {
    kind: 'matter',
    ts: new Date(2026, 11, 3, 10, 15, 0, 0).getTime(),
    ref: 'matter:7',
    text: '完成 UnTread 桌面端单测核对',
    domain: 'work',
    matter_id: 7,
    people: [],
    place: null,
    ...over,
  }
}

test('buildWindowDates builds descending 7/14/30 day sequences across month boundaries', () => {
  const w7 = buildWindowDates('2026-03-03', 7)
  assert.equal(w7.length, 7)
  assert.equal(w7[0], '2026-03-03')
  assert.equal(w7[2], '2026-03-01')
  assert.equal(w7[3], '2026-02-28')
  assert.equal(w7[6], '2026-02-25')

  assert.equal(buildWindowDates('2026-12-03', 14).length, 14)
  assert.equal(buildWindowDates('2026-12-03', 30).length, 30)
  assert.equal(shiftLocalDate('2026-01-01', -1), '2025-12-31')
  assert.equal(isLocalDateStr('2026-02-29'), false)
  assert.equal(isLocalDateStr('2024-02-29'), true)

  const headerToday = formatDayHeader('2026-12-03', '2026-12-03')
  assert.equal(headerToday.relative, '今天')
  const headerYesterday = formatDayHeader('2026-12-02', '2026-12-03')
  assert.equal(headerYesterday.relative, '昨天')
})

test('day with frozen outlook and completed reading builds dual-column model without duplicating outlook in reality', () => {
  const model = buildDailyCompareModel({
    date: '2026-12-03',
    outlooks: [
      makeOutlook(),
      makeOutlook({ id: 'ol-week', horizon: 'week', period: '2026-W49', text: '周前瞻不应混入日对照' }),
      makeOutlook({ id: 'ol-other-day', period: '2026-12-02', text: '昨天前瞻' }),
    ],
    readings: [
      makeReading(),
      makeReading({ id: 'rd-failed', status: 'failed', reading: '失败记录不应展示' }),
    ],
    crosschecks: [makeCrosscheck()],
    bodyEntries: [makeBody()],
    timelineLines: [
      makeLine({ kind: 'outlook', ref: 'outlook:ol-1', text: '前瞻不应在右列重复', ts: new Date(2026, 11, 3, 8, 30).getTime() }),
      makeLine({ kind: 'task', ref: 'task:t-demo', text: '收尾发布检查', ts: new Date(2026, 11, 3, 14, 20).getTime() }),
      makeLine({ kind: 'said', ref: 'thread:th-1', text: '确认下午不新增排期', ts: new Date(2026, 11, 3, 11, 5).getTime() }),
    ],
  })

  assert.equal(model.hasReference, true)
  assert.equal(model.outlooks.length, 1)
  assert.equal(model.outlooks[0]!.sourceLabel, '日级前瞻')
  assert.equal(model.outlooks[0]!.timeLabel, '08:30 冻结')
  assert.equal(model.readings.length, 1)
  assert.equal(model.readings[0]!.sourceLabel, '参考视角 · 六爻')
  assert.equal(model.readings[0]!.timeLabel, '08:25')
  assert.equal(model.readings[0]!.excerpt, '先收口：主线先落定再处理临时插入事项。')
  assert.deepEqual(model.readings[0]!.claims, ['午后易出现临时同步需求'])
  assert.equal(model.crosschecks.length, 1)
  assert.equal(model.primaryOutlookId, 'ol-1')
  assert.equal(model.primaryReadingId, 'rd-1')

  // Reality column preserves body + chronological timeline and excludes duplicated outlook line
  assert.equal(model.hasReality, true)
  assert.equal(model.bodyEntries.length, 1)
  assert.deepEqual(model.bodyMetrics, ['睡眠 7h 25m', '步数 6,820', '静息心率 58 bpm'])
  assert.equal(model.timelineItems.length, 2)
  assert.equal(model.timelineItems[0]!.kind, 'said')
  assert.equal(model.timelineItems[0]!.inspectorTarget, null)
  assert.equal(model.timelineItems[1]!.kind, 'task')
  assert.deepEqual(model.timelineItems[1]!.inspectorTarget, { kind: 'task', id: 't-demo' })
})

test('quiet day with no outlook/reading sets hasReference=false so left column renders zero placeholder', () => {
  const model = buildDailyCompareModel({
    date: '2026-12-01',
    outlooks: [
      makeOutlook({ period: '2026-12-03' }),
      makeOutlook({ id: 'ol-blank', period: '2026-12-01', text: '   ' }),
    ],
    readings: [
      makeReading({ id: 'rd-queued', period: '2026-12-01', status: 'queued' }),
      makeReading({ id: 'rd-fail', period: '2026-12-01', status: 'failed' }),
    ],
    crosschecks: [],
    bodyEntries: [makeBody({ id: 'bd-01', date: '2026-12-01' })],
    timelineLines: [
      makeLine({ ts: new Date(2026, 11, 1, 16, 0).getTime(), kind: 'note', ref: 'note:1', text: '傍晚散步四十分钟' }),
    ],
  })

  assert.equal(model.hasReference, false)
  assert.equal(model.outlooks.length, 0)
  assert.equal(model.readings.length, 0)
  assert.equal(model.crosschecks.length, 0)
  assert.equal(model.primaryOutlookId, null)
  assert.equal(model.hasReality, true)
  assert.equal(model.timelineItems.length, 1)
  assert.equal(model.timelineItems[0]!.text, '傍晚散步四十分钟')
})

test('day strip marks recorded days neutrally and factual summary strip stays restrained', () => {
  const strip = buildDayStrip('2026-12-03', 7, {
    outlooks: [makeOutlook({ period: '2026-12-03' })],
    readings: [],
    crosschecks: [],
    bodyEntries: [makeBody({ date: '2026-12-01' })],
    timelineLines: [],
  })

  assert.equal(strip.length, 7)
  assert.equal(strip[0]!.date, '2026-12-03')
  assert.equal(strip[0]!.isToday, true)
  assert.equal(strip[0]!.hasReference, true)
  assert.equal(strip[0]!.hasAny, true)
  assert.equal(strip[1]!.date, '2026-12-02')
  assert.equal(strip[1]!.hasAny, false)
  assert.equal(strip[2]!.date, '2026-12-01')
  assert.equal(strip[2]!.hasReality, true)
  assert.equal(strip[2]!.hasReference, false)

  const refCount = countWindowReferences('2026-11-27', '2026-12-03', [makeOutlook()], [makeReading()], [makeCrosscheck()])
  assert.equal(refCount, 3)

  const summary = buildReflectFactSummary({
    days: 7,
    timelineCount: 12,
    bodyCount: 4,
    recentSleep: formatSleepDuration(450),
    refCount,
    openReviewCount: 1,
  })
  assert.equal(summary, '近 7 天 · 事实轨迹 12 条 · 身体记录 4 条（最近睡眠 7h 30m） · 冻结前瞻/读盘 3 份 · 待聊复盘 1 份')
  assert.equal(summary.includes('%'), false)
})

test('openReflectCompare and consumeReflectCompareDate bridge navigation cleanly and parseTimelineRef handles safe kinds', () => {
  clearReflectCompareDate()
  assert.equal(peekReflectCompareDate(), null)

  const chosen = openReflectCompare('2026-12-02')
  assert.equal(chosen, '2026-12-02')
  assert.equal(peekReflectCompareDate(), '2026-12-02')
  assert.equal(consumeReflectCompareDate(), '2026-12-02')
  assert.equal(consumeReflectCompareDate(), null)

  assert.deepEqual(parseTimelineRef('matter:42'), { kind: 'matter', id: '42' })
  assert.deepEqual(parseTimelineRef('approval:ap_1'), { kind: 'approval', id: 'ap_1' })
  assert.equal(parseTimelineRef('javascript:alert(1)'), null)
  assert.equal(stripPlainExcerpt('<script>alert(1)</script> 纯文本'), '<script>alert(1)</script> 纯文本')
})

function readTree(entry: string, subdir?: string): string {
  const parts = [readFileSync(entry, 'utf8')]
  if (subdir && existsSync(subdir)) {
    for (const f of readdirSync(subdir).sort()) {
      if (f.endsWith('.ts') || f.endsWith('.tsx')) parts.push(readFileSync(path.join(subdir, f), 'utf8'))
    }
  }
  return parts.join('\n')
}

test('static guardrails: KPI wall removed, all #127 data-testids present, zero banned terms or unsafe HTML', () => {
  const files: readonly (readonly [string, string, string?])[] = [
    ['reflect-compare.ts', path.join(webSrc, 'lib/reflect-compare.ts')],
    ['DailyCompareCard.tsx', path.join(webSrc, 'components/DailyCompareCard.tsx')],
    ['ReflectView.tsx', path.join(webSrc, 'views/ReflectView.tsx'), path.join(webSrc, 'views/reflect')],
    ['MorningNoticeCard.tsx', path.join(webSrc, 'components/chat/MorningNoticeCard.tsx')],
  ]

  const sources = new Map<string, string>(files.map(([name, file, subdir]) => [name, readTree(file, subdir)]))

  // 1. Original 4-card BI KPI wall must be removed from ReflectView.tsx
  const reflectSrc = sources.get('ReflectView.tsx')!
  assert.equal(reflectSrc.includes('sm:grid-cols-4'), false, 'ReflectView must remove old 4-card KPI grid')
  assert.equal(reflectSrc.includes('text-[20px]'), false, 'ReflectView must remove oversized 20px KPI numbers')
  assert.ok(reflectSrc.includes("horizon: 'day'"), 'ReflectView must fetch historical day outlooks')

  // 2. Existing ReflectView data-testids must remain intact (zero regression)
  for (const keepId of [
    'reflect-reviews-section',
    'reflect-body-section',
    'body-record-form',
    'body-summary-input',
    'body-submit-btn',
    'quick-note-input',
  ]) {
    assert.ok(reflectSrc.includes(keepId), `ReflectView must retain existing testid: ${keepId}`)
  }

  // 3. Carbon §5.2 data-testid contract matrix for #127
  assert.ok(reflectSrc.includes('data-testid="reflect-fact-strip"'))
  assert.ok(reflectSrc.includes('data-testid={`reflect-window-${d}`}'))

  const cardSrc = sources.get('DailyCompareCard.tsx')!
  for (const tid of [
    'data-testid="daily-compare-card"',
    'data-testid="daily-compare-nav"',
    'data-testid="daily-compare-day-strip"',
    'data-testid="daily-compare-prev"',
    'data-testid="daily-compare-next"',
    'data-testid="daily-compare-today"',
    'data-testid="daily-compare-columns"',
    'data-testid="daily-compare-left"',
    'data-testid="daily-compare-right"',
    'data-testid="daily-compare-quiet-note"',
    'data-testid="daily-afterthought-bar"',
    'data-testid="daily-afterthought-input"',
    'data-testid="daily-afterthought-submit"',
  ]) {
    assert.ok(cardSrc.includes(tid), `DailyCompareCard must include ${tid}`)
  }
  assert.ok(cardSrc.includes('@[640px]:grid-cols-2'), 'DailyCompareCard must use @[640px]:grid-cols-2 responsive dual column')
  assert.match(cardSrc, /model\.hasReference\s*\?/, 'DailyCompareCard must omit left column when model.hasReference is false')

  const morningSrc = sources.get('MorningNoticeCard.tsx')!
  assert.ok(morningSrc.includes('data-testid="morning-jump-compare"'), 'MorningNoticeCard must expose morning-jump-compare')
  assert.ok(morningSrc.includes('openReflectCompare('), 'MorningNoticeCard must invoke openReflectCompare')

  // 4. Safety & tone red lines across all touched files
  const bannedWords = [
    '\u4e3b\u4eba', // owner honorific banned by tone rule
    '\u8fd0\u52bf', // horoscope/fortune
    '\u5409\u51f6', // auspicious/inauspicious
    '\u5b9c\u5fcc', // almanac dos/donts
    '\u9e21\u6c64', // motivational fluff
    '\u6253\u5361', // streak check-in
    '\u8fde\u7eed\u6253\u5361',
    '\u5b8c\u6210\u7387',
    '\u7b97\u4e00\u5366',
    '\u6bcf\u65e5\u8bed\u5f55',
  ]
  for (const [name, src] of sources.entries()) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<iframe[\s>]/i.test(src), false, `${name} must not embed iframes`)
    assert.equal(/<a[\s>]/.test(src), false, `${name} must not render raw <a> links`)
    assert.equal(/https?:\/\//.test(src), false, `${name} must not embed remote URLs`)
    for (const word of bannedWords) {
      assert.equal(src.includes(word), false, `${name} must not contain banned term: ${word}`)
    }
  }
})
