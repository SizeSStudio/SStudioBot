import { useCallback, useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { Body, Crosscheck, Outlook, Reading, Review, SelfItem } from '../../../../protocol/api/entities.ts'
import type {
  BodyRes as BodyResSchema,
  DisagreementsRes as DisagreementsResSchema,
  LensesRes as LensesResSchema,
  ReviewsRes as ReviewsResSchema,
  SelfItemsRes as SelfItemsResSchema,
  TimelineRes,
} from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { useList } from '../../../app/src/store/hooks.ts'
import { DailyCompareCard } from '../components/DailyCompareCard.tsx'
import { DisagreementsSection } from '../components/DisagreementsSection.tsx'
import { KbWorkbenchPanel } from '../components/KbWorkbenchPanel.tsx'
import { Icon } from '../lib/icons.tsx'
import { MotionIndicator } from '../lib/motion.ts'
import {
  BODY_KIND_LABELS,
  buildDailyCompareModel,
  buildDayStrip,
  buildReflectFactSummary,
  consumeReflectCompareDate,
  countWindowReferences,
  diffLocalDays,
  formatBodyMetricChips,
  formatSleepDuration,
  isLocalDateStr,
  REFLECT_NAVIGATE_EVENT,
  REFLECT_WINDOWS,
  TIMELINE_KIND_LABELS,
  type ReflectWindowDays,
} from '../lib/reflect-compare.ts'
import { fmtTime, RefusalBanner, useTarget, useViewing } from '../lib/runtime.tsx'
import { localDateStr, useHubGet, type InspectorSelection, type SettingsPane } from '../lib/workbench.ts'

type LensesRes = z.infer<typeof LensesResSchema>
type ReviewsRes = z.infer<typeof ReviewsResSchema>
type BodyRes = z.infer<typeof BodyResSchema>
type DisagreementsRes = z.infer<typeof DisagreementsResSchema>
type SelfItemsRes = z.infer<typeof SelfItemsResSchema>
type OutlooksRes = { seq: number; outlooks: Outlook[] }
type CrosschecksRes = { seq: number; crosschecks: Crosscheck[] }
type ReadingsRes = { seq: number; readings: Reading[] }

const REVIEW_KIND_ZH: Record<string, string> = {
  day: '每日复盘',
  week: '每周复盘',
  month: '每月复盘',
  matter: '事项复盘',
}

const SOURCE_SLOT_ZH: Record<string, string> = {
  facts: '事实痕迹',
  lens: '镜头读盘',
  body: '身体节律',
  others: '他人反馈',
  mine: '我的原话',
}

function windowForTargetDate(target: string, today: string, current: ReflectWindowDays): ReflectWindowDays {
  const age = Math.max(0, diffLocalDays(today, target))
  if (age >= 14) return 30
  if (age >= 7 && current < 14) return 14
  return current
}

export function ReflectView({
  selection,
  onSelect,
  onOpenSettings,
}: {
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  useViewing('reflect')
  const [reflectTab, setReflectTab] = useState<'overview' | 'kb'>('overview')
  const [horizon, setHorizon] = useState<'all' | 'day' | 'week' | 'month'>('all')
  const [reviewKind, setReviewKind] = useState<'all' | 'day' | 'week' | 'month' | 'matter'>('all')
  const [initialTarget] = useState<string | null>(() => consumeReflectCompareDate())
  const [days, setDays] = useState<ReflectWindowDays>(() => {
    const today = localDateStr(0)
    return initialTarget ? windowForTargetDate(initialTarget, today, 7) : 7
  })
  const [selectedDate, setSelectedDate] = useState<string>(() => initialTarget ?? localDateStr(0))
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [askOpen, setAskOpen] = useState(false)
  const [askLens, setAskLens] = useState('')
  const [askQuestion, setAskQuestion] = useState('')
  const [noteText, setNoteText] = useState('')
  const [noteDomain, setNoteDomain] = useState<'work' | 'mind' | 'body' | 'family' | 'friends'>('mind')
  const [bodyKind, setBodyKind] = useState<'note' | 'symptom'>('note')
  const [bodyDate, setBodyDate] = useState(() => localDateStr(0))
  const [bodySummary, setBodySummary] = useState('')

  // Recomputed every render (cheap): the desktop app stays open past midnight, and a memoized
  // "today" would keep querying yesterday's window. The query key only changes when the date does.
  const fromDate = localDateStr(-(days - 1))
  const toDate = localDateStr(0)

  // Handle cross-view jump events (e.g. MorningNoticeCard -> ReflectView while already mounted).
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: string; date?: string }>).detail
      if (detail?.tab !== 'reflect') return
      const consumed = consumeReflectCompareDate()
      const target = isLocalDateStr(detail.date) ? detail.date : consumed
      setReflectTab('overview')
      if (target) {
        setSelectedDate(target)
        setDays((prev) => windowForTargetDate(target, localDateStr(0), prev))
      }
    }
    window.addEventListener(REFLECT_NAVIGATE_EVENT, onNavigate)
    return () => window.removeEventListener(REFLECT_NAVIGATE_EVENT, onNavigate)
  }, [])

  const handleChangeWindow = useCallback(
    (nextDays: ReflectWindowDays) => {
      setDays(nextDays)
      const nextFrom = localDateStr(-(nextDays - 1))
      const today = localDateStr(0)
      setSelectedDate((cur) => (cur < nextFrom || cur > today ? today : cur))
    },
    [],
  )

  const { data: reviewsRes } = useHubGet<ReviewsRes>('/api/v1/reviews')
  const { data: bodyRes, reload: reloadBody } = useHubGet<BodyRes>('/api/v1/body', {
    from: fromDate,
    to: toDate,
  })
  const { data: outlooksRes, reload: reloadOutlooks } = useHubGet<OutlooksRes>('/api/v1/outlooks')
  const { data: dayOutlooksRes, reload: reloadDayOutlooks } = useHubGet<OutlooksRes>('/api/v1/outlooks', {
    horizon: 'day',
  })
  const { data: crosschecksRes } = useHubGet<CrosschecksRes>('/api/v1/crosschecks')
  const { data: disagreementsRes, reload: reloadDisagreements } = useHubGet<DisagreementsRes>('/api/v1/disagreements')
  const { data: endorsedSelfItemsRes } = useHubGet<SelfItemsRes>('/api/v1/self/items', { status: 'endorsed' })
  const { data: readingsRes, reload: reloadReadings } = useHubGet<ReadingsRes>('/api/v1/readings')
  const { data: lensesRes } = useHubGet<LensesRes>('/api/v1/lenses')
  const { data: timelineRes, reload: reloadTimeline } = useHubGet<TimelineRes>('/api/v1/timeline', {
    from: fromDate,
    to: toDate,
  })

  useEffect(() => {
    if (reviewsRes?.reviews) for (const r of reviewsRes.reviews) store.current('review', r, reviewsRes.seq)
  }, [reviewsRes])
  useEffect(() => {
    if (bodyRes?.entries) for (const b of bodyRes.entries) store.current('body', b, bodyRes.seq)
  }, [bodyRes])
  useEffect(() => {
    if (outlooksRes?.outlooks) for (const o of outlooksRes.outlooks) store.current('outlook', o, outlooksRes.seq)
  }, [outlooksRes])
  useEffect(() => {
    if (dayOutlooksRes?.outlooks) {
      for (const o of dayOutlooksRes.outlooks) store.current('outlook', o, dayOutlooksRes.seq)
    }
  }, [dayOutlooksRes])
  useEffect(() => {
    if (crosschecksRes?.crosschecks) for (const c of crosschecksRes.crosschecks) store.current('crosscheck', c, crosschecksRes.seq)
  }, [crosschecksRes])
  useEffect(() => {
    if (!disagreementsRes) return
    for (const s of disagreementsRes.self_items) store.current('self_item', s, disagreementsRes.seq)
    for (const p of disagreementsRes.held) store.current('proposal', p, disagreementsRes.seq)
  }, [disagreementsRes])
  useEffect(() => {
    if (endorsedSelfItemsRes?.items) for (const s of endorsedSelfItemsRes.items) store.current('self_item', s, endorsedSelfItemsRes.seq)
  }, [endorsedSelfItemsRes])
  useEffect(() => {
    if (readingsRes?.readings) for (const r of readingsRes.readings) store.current('reading', r, readingsRes.seq)
  }, [readingsRes])

  const storeReviews = useList(store, 'review')
  const storeBody = useList(store, 'body')
  const storeOutlooks = useList(store, 'outlook')
  const storeCrosschecks = useList(store, 'crosscheck')
  const storeReadings = useList(store, 'reading')
  const storeSelfItems = useList(store, 'self_item')
  const storeProposals = useList(store, 'proposal')

  const endorsedById = useMemo(() => {
    const m = new Map<string, SelfItem>()
    for (const r of storeSelfItems) {
      if (r.data.status === 'endorsed') m.set(r.data.id, r.data)
    }
    for (const s of endorsedSelfItemsRes?.items ?? []) m.set(s.id, s)
    return m
  }, [storeSelfItems, endorsedSelfItemsRes])

  const endorsedSelfItems = useMemo(() => [...endorsedById.values()], [endorsedById])

  const liveDisagreements = useMemo<DisagreementsRes | null>(() => {
    if (!disagreementsRes) return null
    const ccMap = new Map(storeCrosschecks.map((r) => [r.data.id, r.data]))
    const siMap = new Map(storeSelfItems.map((r) => [r.data.id, r.data]))
    const prMap = new Map(storeProposals.map((r) => [r.data.id, r.data]))
    return {
      ...disagreementsRes,
      self_items: disagreementsRes.self_items
        .map((s) => siMap.get(s.id) ?? s)
        .filter((s) => s.mismatch.length > 0 && (s.status === 'candidate' || s.status === 'endorsed' || s.status === 'seeing_off')),
      held: disagreementsRes.held
        .map((p) => prMap.get(p.id) ?? p)
        .filter((p) => p.status === 'held'),
      disputes: disagreementsRes.disputes.filter((d) => ccMap.get(d.crosscheck_id)?.status !== 'revisited'),
    }
  }, [disagreementsRes, storeCrosschecks, storeSelfItems, storeProposals])

  const reviews: Review[] = useMemo(() => {
    const list = storeReviews.map((r) => r.data)
    return list
      .filter((r) => reviewKind === 'all' || r.kind === reviewKind)
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0) || b.period.localeCompare(a.period))
  }, [storeReviews, reviewKind])

  const openReviews = reviewsRes?.open ?? []

  const bodyEntries: Body[] = useMemo(() => {
    const byId = new Map<string, Body>()
    for (const b of bodyRes?.entries ?? []) byId.set(b.id, b)
    for (const r of storeBody) {
      if (r.data.date >= fromDate && r.data.date <= toDate) byId.set(r.data.id, r.data)
    }
    return [...byId.values()].sort((a, b) => b.ts - a.ts || b.date.localeCompare(a.date))
  }, [bodyRes, storeBody, fromDate, toDate])

  const bodyStats = useMemo(() => {
    let sleepMin: number | null = null
    let steps: number | null = null
    let hrRest: number | null = null
    for (const e of bodyEntries) {
      const m = e.metrics
      if (!m) continue
      if (sleepMin === null && typeof m.sleep_min === 'number' && m.sleep_min > 0) sleepMin = m.sleep_min
      if (steps === null && typeof m.steps === 'number' && m.steps >= 0) steps = m.steps
      if (hrRest === null && typeof m.hr_rest === 'number' && m.hr_rest > 0) hrRest = m.hr_rest
      if (sleepMin !== null && steps !== null && hrRest !== null) break
    }
    return { sleepMin, steps, hrRest }
  }, [bodyEntries])

  const allOutlooks = useMemo(() => {
    const byId = new Map<string, Outlook>()
    for (const o of dayOutlooksRes?.outlooks ?? []) byId.set(o.id, o)
    for (const o of outlooksRes?.outlooks ?? []) byId.set(o.id, o)
    for (const r of storeOutlooks) byId.set(r.data.id, r.data)
    return [...byId.values()].sort((a, b) => b.ts - a.ts)
  }, [dayOutlooksRes, outlooksRes, storeOutlooks])

  const outlooks = useMemo(
    () => allOutlooks.filter((o) => horizon === 'all' || o.horizon === horizon),
    [allOutlooks, horizon],
  )

  const crosschecks = useMemo(
    () => [...storeCrosschecks.map((r) => r.data)].sort((a, b) => b.ts - a.ts),
    [storeCrosschecks],
  )
  const readings = useMemo(
    () => [...storeReadings.map((r) => r.data)].sort((a, b) => b.ts - a.ts),
    [storeReadings],
  )

  const lenses = lensesRes?.lenses ?? []
  const enabledLenses = useMemo(() => lenses.filter((l) => l.on && !l.unavailable), [lenses])
  const allTimelineLines = timelineRes?.lines ?? []
  const timelineLines = useMemo(
    () => (kindFilter === 'all' ? allTimelineLines : allTimelineLines.filter((l) => l.kind === kindFilter)),
    [allTimelineLines, kindFilter],
  )

  const dailyCompareModel = useMemo(
    () =>
      buildDailyCompareModel({
        date: selectedDate,
        outlooks: allOutlooks,
        readings,
        crosschecks,
        bodyEntries,
        timelineLines: allTimelineLines,
      }),
    [selectedDate, allOutlooks, readings, crosschecks, bodyEntries, allTimelineLines],
  )

  const dayStrip = useMemo(
    () =>
      buildDayStrip(toDate, days, {
        outlooks: allOutlooks,
        readings,
        crosschecks,
        bodyEntries,
        timelineLines: allTimelineLines,
      }),
    [toDate, days, allOutlooks, readings, crosschecks, bodyEntries, allTimelineLines],
  )

  const factSummary = useMemo(() => {
    const refCount = countWindowReferences(fromDate, toDate, allOutlooks, readings, crosschecks)
    return buildReflectFactSummary({
      days,
      timelineCount: allTimelineLines.length,
      bodyCount: bodyEntries.length,
      recentSleep: formatSleepDuration(bodyStats.sleepMin),
      refCount,
      openReviewCount: openReviews.length,
    })
  }, [days, fromDate, toDate, allOutlooks, readings, crosschecks, allTimelineLines.length, bodyEntries.length, bodyStats.sleepMin, openReviews.length])

  const handleCompareRecorded = useCallback(() => {
    reloadTimeline()
    reloadOutlooks()
    reloadDayOutlooks()
    reloadReadings()
  }, [reloadTimeline, reloadOutlooks, reloadDayOutlooks, reloadReadings])

  const { busy: askBusy, refusal: askRefusal } = useTarget('reading-ask')
  const { busy: noteBusy, refusal: noteRefusal } = useTarget('notes')
  const { busy: bodyBusy, refusal: bodyRefusal } = useTarget('body')

  const submitAsk = async () => {
    // Same guard as the button: Enter must not start a second (costly) reading run while one is in flight.
    if (askBusy || !askLens || !askQuestion.trim()) return
    const r = await w5.askReading({ lens: askLens, question: askQuestion.trim() })
    if (r.ok) {
      setAskQuestion('')
      setAskOpen(false)
      reloadReadings()
    }
  }

  const submitNote = async () => {
    const t = noteText.trim()
    if (!t) return
    const r = await w5.addNote({ text: t, domain: noteDomain })
    if (r.ok) {
      setNoteText('')
      reloadTimeline()
    }
  }

  const submitBody = async () => {
    const s = bodySummary.trim()
    if (!s) return
    const r = await w5.bodyNote({ kind: bodyKind, summary: s, date: bodyDate || toDate }, toDate)
    if (r.ok) {
      setBodySummary('')
      reloadBody()
      reloadTimeline()
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="max-w-[960px] flex flex-col gap-6">
        {/* Header + Truthful Activity Summary Strip */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[var(--ink-primary)]">回看工作台</h1>
            <p className="text-xs text-[var(--ink-tertiary)] mt-0.5">
              冻结的前瞻、多视角互参对照与近期事实时间线 · 所有结论以你事后的真实感受为准
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div data-motion-group role="tablist" aria-label="回看分区" className="flex items-center gap-1 p-1 rounded-[var(--r-card)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
              <button
                type="button"
                role="tab"
                aria-selected={reflectTab === 'overview'}
                data-testid="reflect-tab-overview"
                onClick={() => setReflectTab('overview')}
                className={`relative isolate px-3 py-1 rounded-[var(--r-inset)] text-xs font-medium transition-colors ${
                  reflectTab === 'overview'
                    ? 'text-[var(--ink-primary)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {reflectTab === 'overview' ? (
                  <MotionIndicator className="rounded-[var(--r-inset)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]" />
                ) : null}
                回看与互参
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={reflectTab === 'kb'}
                data-testid="reflect-tab-kb"
                onClick={() => setReflectTab('kb')}
                className={`relative isolate px-3 py-1 rounded-[var(--r-inset)] text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  reflectTab === 'kb'
                    ? 'text-[var(--ink-primary)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {reflectTab === 'kb' ? (
                  <MotionIndicator className="rounded-[var(--r-inset)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]" />
                ) : null}
                <Icon name="book" size={12} />
                <span>联邦知识库 KB</span>
              </button>
            </div>
            {reflectTab === 'overview' ? (
              <button
                type="button"
                onClick={() => {
                  setAskOpen((v) => !v)
                  if (!askLens && enabledLenses[0]) setAskLens(enabledLenses[0].id)
                }}
                className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
              >
                <Icon name="sparkle" size={13} />
                <span>问一个视角</span>
              </button>
            ) : null}
          </div>
        </div>

        {reflectTab === 'kb' ? (
          <KbWorkbenchPanel />
        ) : (
          <>

        {/* Restrained Single-Line Factual Summary + Window Switcher (US-26, replaces 4-card KPI wall) */}
        <div
          data-testid="reflect-fact-strip"
          className="px-3.5 py-2.5 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3 flex-wrap"
        >
          <p className="text-xs text-[var(--ink-secondary)] leading-relaxed ut-num">{factSummary}</p>
          <div className="flex items-center gap-1 shrink-0" role="group" aria-label="回看时间窗口">
            {REFLECT_WINDOWS.map((d) => (
              <button
                key={d}
                type="button"
                data-testid={`reflect-window-${d}`}
                aria-pressed={days === d}
                onClick={() => handleChangeWindow(d)}
                className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                  days === d
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                    : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                近 {d} 天
              </button>
            ))}
          </div>
        </div>

        {/* Primary Focal Area: Daily Compare (Frozen Morning Outlooks/Readings <-> Actual Daily Trajectory) */}
        <DailyCompareCard
          today={toDate}
          days={days}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          strip={dayStrip}
          model={dailyCompareModel}
          selection={selection}
          onSelect={onSelect}
          endorsedSelfItems={endorsedSelfItems}
          onRecorded={handleCompareRecorded}
        />

        {/* Ask a Lens inline drawer */}
        {askOpen ? (
          <div className="ut-reveal ut-card p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--ink-primary)]">发起一次视角参考</div>
              <button
                type="button"
                onClick={() => onOpenSettings('profile')}
                className="text-[11.5px] text-[var(--accent)] hover:underline"
              >
                去配置出生信息与视角 →
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {lenses.length === 0 ? (
                <span className="text-xs text-[var(--ink-tertiary)]">主节点尚未发现可用视角插件</span>
              ) : (
                lenses.map((l) => {
                  const usable = l.on && !l.unavailable
                  return (
                    <button
                      key={l.id}
                      type="button"
                      disabled={!usable}
                      title={l.unavailable || (!l.on ? '尚未开启（前往 个人资料与初始化 开启）' : l.name)}
                      onClick={() => { if (usable) setAskLens(l.id) }}
                      className={`px-2.5 py-1 rounded-[var(--r-inset)] border text-xs transition-colors ${
                        !usable
                          ? 'border-[var(--border-subtle)] text-[var(--ink-tertiary)] opacity-55 cursor-not-allowed'
                          : askLens === l.id
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                            : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {l.name || l.id}
                      {l.unavailable ? `（${l.unavailable}）` : !l.on ? '（未开）' : ''}
                    </button>
                  )
                })
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={askQuestion}
                onChange={(e) => setAskQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submitAsk()
                }}
                placeholder="写下你当下想对照看清楚的一个具体问题…"
                className="flex-1 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={Boolean(askBusy) || !askLens || !askQuestion.trim()}
                onClick={() => void submitAsk()}
                className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium shrink-0"
              >
                {askBusy ? '起盘中…' : '开始参考'}
              </button>
            </div>
            <RefusalBanner op={askRefusal} />
          </div>
        ) : null}

        {/* Section 00: Disagreements (对不上 · US-17，空态克制不占位) */}
        <DisagreementsSection
          data={liveDisagreements}
          selection={selection}
          onSelect={onSelect}
          endorsedById={endorsedById}
          onReload={reloadDisagreements}
        />

        {/* Section 0A: Daily / Weekly Reviews */}
        <section data-testid="reflect-reviews-section" className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">每日 / 每周复盘</h2>
              <p className="text-[11.5px] text-[var(--ink-tertiary)]">
                点击任意复盘条目在右侧检查器查看完整事实、你的原话与对照记录
              </p>
            </div>
            <div className="flex gap-1 flex-wrap">
              {[
                { id: 'all', label: '全部' },
                { id: 'day', label: '每日' },
                { id: 'week', label: '每周' },
                { id: 'month', label: '每月' },
                { id: 'matter', label: '事项' },
              ].map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => setReviewKind(k.id as typeof reviewKind)}
                  className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                    reviewKind === k.id
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
          </div>

          {openReviews.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {openReviews.map((op) => (
                <div
                  key={`${op.kind}-${op.period}`}
                  className="px-3.5 py-2.5 rounded-[var(--r-inset)] border border-[var(--accent)]/30 bg-[var(--accent-soft)]/35 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium text-[11px] shrink-0">
                      待聊 · {REVIEW_KIND_ZH[op.kind] ?? op.kind}
                    </span>
                    <span className="font-mono text-[var(--ink-primary)]">{op.period}</span>
                  </div>
                  <span className="text-[11px] text-[var(--ink-tertiary)] ut-num shrink-0">
                    截止 {fmtTime(op.deadline)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {reviews.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">
              暂无复盘留档。开启「每日复盘 (review_day)」或「每周复盘」后，每次复盘对话与事实都会沉淀于此。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {reviews.slice(0, 8).map((rv) => {
                const selected = selection?.kind === 'review' && selection.id === rv.id
                const excerpt = rv.owner_words[0] || rv.facts || rv.agent_notes || '点击查看复盘详情'
                return (
                  <button
                    key={rv.id}
                    type="button"
                    data-testid={`review-card-${rv.id}`}
                    onClick={() => onSelect({ kind: 'review', id: rv.id })}
                    className={`ut-card ut-card-hover p-4 text-left flex flex-col gap-2 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                          {REVIEW_KIND_ZH[rv.kind] ?? rv.kind}
                        </span>
                        <span className="font-mono text-[var(--ink-secondary)]">{rv.period}</span>
                      </div>
                      <span className="text-[var(--ink-tertiary)]">
                        {rv.status === 'chatted' ? '已聊' : '未聊'}
                      </span>
                    </div>
                    <div className="text-[13px] text-[var(--ink-primary)] line-clamp-2 leading-relaxed">
                      {excerpt}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
                      <span>你的原话 {rv.owner_words.length} 句</span>
                      <span className="ut-num">{rv.ts ? fmtTime(rv.ts) : rv.period}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 0B: Structured Body & Energy Overview */}
        <section data-testid="reflect-body-section" className="flex flex-col gap-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">身体与精力概况</h2>
              <p className="text-[11.5px] text-[var(--ink-tertiary)]">
                结构化记录睡眠、步数、精力与身体信号，仅本人客户端与私聊可见（§读5.2）
              </p>
            </div>
            <span className="text-[11px] px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]">
              Health Connect：{bodyRes?.sync?.on ? `已开启${bodyRes.sync.last_date ? ` · 至 ${bodyRes.sync.last_date}` : ''}` : '仅手动记录'}
            </span>
          </div>

          {/* Structured Body Metrics Summary */}
          <div className="grid grid-cols-3 gap-3">
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">最近睡眠</div>
              <div className="text-[18px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
                {formatSleepDuration(bodyStats.sleepMin) ?? '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-tertiary)]">来自近期身体指标</div>
            </div>
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">最近步数</div>
              <div className="text-[18px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
                {bodyStats.steps !== null ? Math.round(bodyStats.steps).toLocaleString() : '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-tertiary)]">每日活动量</div>
            </div>
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">静息心率</div>
              <div className="text-[18px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
                {bodyStats.hrRest !== null ? `${Math.round(bodyStats.hrRest)} bpm` : '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-tertiary)]">近 {days} 天 {bodyEntries.length} 条记录</div>
            </div>
          </div>

          {/* Structured Body Recording Form */}
          <div data-testid="body-record-form" className="ut-card p-3 flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <select
              aria-label="身体记录类型"
              value={bodyKind}
              onChange={(e) => setBodyKind(e.target.value as 'note' | 'symptom')}
              className="px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]"
            >
              <option value="note">身体状态</option>
              <option value="symptom">不适症状</option>
            </select>
            <input
              type="date"
              aria-label="记录日期"
              value={bodyDate}
              onChange={(e) => setBodyDate(e.target.value)}
              className="px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--ink-secondary)]"
            />
            <input
              type="text"
              data-testid="body-summary-input"
              value={bodySummary}
              onChange={(e) => setBodySummary(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submitBody()
              }}
              placeholder="记录睡眠质量、精力起伏、运动或身体信号（写入 /api/v1/body）…"
              className="flex-1 min-w-[200px] bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
            <button
              type="button"
              data-testid="body-submit-btn"
              disabled={Boolean(bodyBusy) || !bodySummary.trim()}
              onClick={() => void submitBody()}
              className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
            >
              {bodyBusy ? '记录中…' : '记入身体账'}
            </button>
          </div>
          <RefusalBanner op={bodyRefusal} />

          {bodyEntries.length === 0 ? (
            <div className="ut-card p-5 text-center text-xs text-[var(--ink-tertiary)]">
              近 {days} 天暂无身体状态记录。在上方输入一句睡眠、精力或体感状态即可结构化入账。
            </div>
          ) : (
            <div className="ut-card divide-y divide-[var(--border-subtle)]">
              {bodyEntries.slice(0, 8).map((entry) => {
                const metricChips = formatBodyMetricChips(entry.metrics)
                return (
                  <div key={entry.id} className="px-4 py-2.5 flex items-start gap-3 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[10.5px] font-medium shrink-0 mt-0.5 ${
                        entry.kind === 'symptom'
                          ? 'bg-[var(--status-warn)]/12 text-[var(--status-warn)]'
                          : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      }`}
                    >
                      {BODY_KIND_LABELS[entry.kind] ?? entry.kind}
                    </span>
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      <div className="text-[var(--ink-primary)] leading-relaxed break-words">{entry.summary}</div>
                      {metricChips.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {metricChips.map((chip) => (
                            <span
                              key={chip}
                              className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[10.5px] font-mono text-[var(--ink-secondary)]"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <span className="text-[11px] font-mono text-[var(--ink-tertiary)] shrink-0">{entry.date}</span>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 1: Frozen Outlooks */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">前瞻与事后对照</h2>
            <div className="flex gap-1">
              {[
                { id: 'all', label: '全部' },
                { id: 'day', label: '今日' },
                { id: 'week', label: '本周' },
                { id: 'month', label: '本月' },
              ].map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHorizon(h.id as typeof horizon)}
                  className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                    horizon === h.id
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>

          {outlooks.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">
              暂无冻结前瞻记录。写下或生成前瞻后，会原样封存在这里供事后核对。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {outlooks.slice(0, 8).map((o) => {
                const selected = selection?.kind === 'outlook' && selection.id === o.id
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => onSelect({ kind: 'outlook', id: o.id })}
                    className={`ut-card ut-card-hover p-4 text-left flex flex-col gap-2 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
                      <span className="font-mono">{o.period} · {o.horizon}</span>
                      <span>{o.revisits.length > 0 ? `已回看 ${o.revisits.length}` : '待回看'}</span>
                    </div>
                    <div className="text-[13.5px] font-medium text-[var(--ink-primary)] line-clamp-3 leading-relaxed">
                      {o.text}
                    </div>
                    {o.look_for ? (
                      <div className="text-xs text-[var(--ink-secondary)] line-clamp-1">留意：{o.look_for}</div>
                    ) : null}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 2: Crosschecks & Readings */}
        <section className="flex flex-col gap-2.5">
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">多视角互参 & 读盘档案</h2>
          {crosschecks.length === 0 && readings.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">
              暂无互参或读盘记录。点击右上角「问一个视角」即可发起。
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {crosschecks.slice(0, 6).map((c) => {
                const selected = selection?.kind === 'crosscheck' && selection.id === c.id
                const hasComparison = Boolean(c.agreements || c.divergences || c.blind_spots)
                return (
                  <button
                    key={`cc-${c.id}`}
                    type="button"
                    data-testid={`crosscheck-card-${c.id}`}
                    onClick={() => onSelect({ kind: 'crosscheck', id: c.id })}
                    className={`ut-card ut-card-hover p-4 text-left flex flex-col gap-2.5 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                      <span className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                        多视角互参
                      </span>
                      {c.sources.map((s) => (
                        <span
                          key={s.slot}
                          className="px-1.5 py-0.5 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 text-[10.5px] text-[var(--ink-secondary)]"
                        >
                          {SOURCE_SLOT_ZH[s.slot] ?? s.slot}
                          {s.refs.length > 0 ? ` (${s.refs.length})` : ''}
                        </span>
                      ))}
                      {c.disputes.length > 0 ? (
                        <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--status-pending-bg)] text-[var(--status-warn)] text-[10.5px] font-medium">
                          待取信分歧 {c.disputes.length}
                        </span>
                      ) : null}
                      <span className="ml-auto text-[var(--ink-tertiary)] ut-num">{fmtTime(c.ts)}</span>
                    </div>

                    <div className="text-[14.5px] font-semibold text-[var(--ink-primary)] leading-snug">
                      {c.question || `互参对照 #${c.id}`}
                    </div>

                    {hasComparison ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                        <div className="p-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)]/60 border border-[var(--status-ok)]/20 flex flex-col gap-1">
                          <div className="text-[10.5px] font-semibold text-[var(--status-ok)]">对得上（多源印证）</div>
                          <div className="text-[var(--ink-primary)] leading-relaxed line-clamp-3">
                            {c.agreements || '暂无明显重合点'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)]/60 border border-[var(--status-warn)]/25 flex flex-col gap-1">
                          <div className="text-[10.5px] font-semibold text-[var(--status-warn)]">
                            对不上 & 盲点
                          </div>
                          <div className="text-[var(--ink-primary)] leading-relaxed line-clamp-3">
                            {[c.divergences, c.blind_spots ? `盲点：${c.blind_spots}` : null].filter(Boolean).join(' · ') || '暂无明显分歧'}
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {c.suggestion ? (
                      <div className="text-xs text-[var(--ink-secondary)] line-clamp-2 leading-relaxed">
                        <span className="text-[var(--ink-tertiary)] mr-1">建议：</span>
                        {c.suggestion}
                      </div>
                    ) : null}
                    {c.owner_words || c.feeling ? (
                      <div className="pt-1 border-t border-[var(--border-subtle)] flex items-center gap-2 text-[11px] text-[var(--ink-tertiary)]">
                        {c.feeling ? <span className="text-[var(--accent)] font-medium">我的感受：{c.feeling}</span> : null}
                        {c.owner_words ? <span className="truncate">「{c.owner_words}」</span> : null}
                      </div>
                    ) : null}
                  </button>
                )
              })}

              {readings.slice(0, 8).map((r) => {
                const selected = selection?.kind === 'reading' && selection.id === r.id
                return (
                  <button
                    key={`rd-${r.id}`}
                    type="button"
                    onClick={() => onSelect({ kind: 'reading', id: r.id })}
                    className={`ut-card ut-card-hover p-3.5 text-left flex items-center justify-between gap-3 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] text-[var(--ink-tertiary)]">
                        <span className="font-medium text-[var(--ink-secondary)]">{r.lens_name || r.lens}</span>
                        <span>· {r.status}</span>
                        <span className="ut-num">{fmtTime(r.ts)}</span>
                      </div>
                      <div className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate mt-0.5">
                        {r.question || r.period || `读盘 #${r.id}`}
                      </div>
                    </div>
                    <Icon name="chevron" size={14} className="text-[var(--ink-tertiary)] shrink-0" />
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 3: Timeline + Quick Life Note */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">近期事实时间线</h2>
            <span className="text-[11px] text-[var(--ink-tertiary)] ut-num">当前窗口：近 {days} 天</span>
          </div>

          {/* Quick Life Note */}
          <div className="ut-card p-3 flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <select
              value={noteDomain}
              onChange={(e) => setNoteDomain(e.target.value as typeof noteDomain)}
              className="px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]"
            >
              <option value="mind">心境</option>
              <option value="work">工作</option>
              <option value="body">身体</option>
              <option value="family">家人</option>
              <option value="friends">朋友</option>
            </select>
            <input
              type="text"
              data-testid="quick-note-input"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submitNote()
              }}
              placeholder="随手记一句此刻的感受或事实，落进你的私人时间线…"
              className="flex-1 min-w-[200px] bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
            <button
              type="button"
              disabled={Boolean(noteBusy) || !noteText.trim()}
              onClick={() => void submitNote()}
              className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
            >
              记下来
            </button>
          </div>
          <RefusalBanner op={noteRefusal} />

          {/* Kind Filter Pills */}
          {timelineRes?.kinds && Object.keys(timelineRes.kinds).length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] border ${
                  kindFilter === 'all'
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--ink-tertiary)]'
                }`}
              >
                全部 ({timelineRes.lines.length})
              </button>
              {Object.entries(timelineRes.kinds).map(([k, count]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] border ${
                    kindFilter === k
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] text-[var(--ink-tertiary)]'
                  }`}
                >
                  {TIMELINE_KIND_LABELS[k] ?? k} ({count})
                </button>
              ))}
            </div>
          ) : null}

          {timelineLines.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">这 {days} 天暂无时间线记录</div>
          ) : (
            <div className="ut-card divide-y divide-[var(--border-subtle)]">
              {timelineLines.slice(0, 40).map((line, i) => (
                <div key={`${line.ref}-${i}`} className="px-4 py-2.5 flex items-start gap-3 text-xs">
                  <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[10.5px] text-[var(--ink-secondary)] shrink-0 mt-0.5">
                    {TIMELINE_KIND_LABELS[line.kind] ?? line.kind}
                  </span>
                  <div className="flex-1 min-w-0 text-[var(--ink-primary)] leading-relaxed break-words">
                    {line.text}
                  </div>
                  <span className="text-[11px] text-[var(--ink-tertiary)] ut-num shrink-0">{fmtTime(line.ts)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
          </>
        )}
      </div>
    </div>
  )
}
