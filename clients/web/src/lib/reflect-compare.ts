// Pure view-model and cross-view navigation bridge for Issue #127 (US-26).
// Plain TypeScript so `node --test` executes it directly without a bundler.
// Design & tone guardrails:
// - Side-by-side comparison is strictly mutual reference (no auto scoring, no verdict).
// - Quiet when a day has no frozen outlook/reading/crosscheck: `hasReference === false`, zero placeholder.
// - Untrusted text stays plain text only; callers render via React text nodes, never raw HTML.
import type { Body, Crosscheck, Outlook, Reading } from '../../../../protocol/api/entities.ts'
import type { LifeLine } from '../../../../protocol/api/ledgers.ts'
import type { InspectorEntitySelection, InspectorSelection } from './workbench.ts'

export const REFLECT_COMPARE_DATE_KEY = 'ut.reflectCompareDate'
export const REFLECT_NAVIGATE_EVENT = 'ut:navigate'
export const REFLECT_WINDOWS = [7, 14, 30] as const
export type ReflectWindowDays = (typeof REFLECT_WINDOWS)[number]
export type RevisitFeeling = 'resonant' | 'neutral' | 'not_yet'
export type NoteDomain = 'work' | 'mind' | 'body' | 'family' | 'friends'

export const REVISIT_FEELING_OPTIONS: ReadonlyArray<{ id: RevisitFeeling; label: string }> = [
  { id: 'resonant', label: '对上了' },
  { id: 'neutral', label: '一般' },
  { id: 'not_yet', label: '还没应验' },
]

export const NOTE_DOMAIN_OPTIONS: ReadonlyArray<{ id: NoteDomain; label: string }> = [
  { id: 'mind', label: '心境' },
  { id: 'work', label: '工作' },
  { id: 'body', label: '身体' },
  { id: 'family', label: '家人' },
  { id: 'friends', label: '朋友' },
]

export const BODY_KIND_LABELS: Readonly<Record<string, string>> = {
  daily_summary: '每日指标',
  checkup: '体检报告',
  symptom: '不适症状',
  note: '身体状态',
}

export const TIMELINE_KIND_LABELS: Readonly<Record<string, string>> = {
  said: '我说',
  said_group: '群内发言',
  note: '随手记',
  sent: '发出',
  approval: '审批',
  task: '任务',
  matter: '事项',
  event: '事件',
  outlook: '前瞻',
  revisit: '回看',
  review: '复盘',
}

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const
const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'] as const
const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

let pendingCompareDate: string | null = null

export function isLocalDateStr(value: unknown): value is string {
  if (typeof value !== 'string' || !LOCAL_DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return false
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

/** Convert epoch ms to local YYYY-MM-DD, or '' if invalid. */
export function localDateFromMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Shift a valid local YYYY-MM-DD by deltaDays without timezone drift. */
export function shiftLocalDate(baseDate: string, deltaDays: number): string {
  if (!isLocalDateStr(baseDate)) return localDateFromMs(Date.now())
  const [y, m, d] = baseDate.split('-').map(Number)
  const dt = new Date(y!, m! - 1, d! + deltaDays)
  const ny = dt.getFullYear()
  const nm = String(dt.getMonth() + 1).padStart(2, '0')
  const nd = String(dt.getDate()).padStart(2, '0')
  return `${ny}-${nm}-${nd}`
}

/** Compute signed whole-day difference (a - b) between two local YYYY-MM-DD strings. */
export function diffLocalDays(a: string, b: string): number {
  if (!isLocalDateStr(a) || !isLocalDateStr(b)) return 0
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  const ua = Date.UTC(ay!, am! - 1, ad!)
  const ub = Date.UTC(by!, bm! - 1, bd!)
  return Math.round((ua - ub) / 86_400_000)
}

/** Build the descending date sequence (newest on the left) for a 7/14/30 day window. */
export function buildWindowDates(today: string, days: ReflectWindowDays): string[] {
  const anchor = isLocalDateStr(today) ? today : localDateFromMs(Date.now())
  const out: string[] = []
  for (let i = 0; i < days; i++) {
    out.push(shiftLocalDate(anchor, -i))
  }
  return out
}

export function formatClockHHMM(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '--:--'
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '--:--'
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatDayHeader(
  date: string,
  today: string,
): { date: string; weekday: string; relative: string | null } {
  if (!isLocalDateStr(date)) return { date, weekday: '', relative: null }
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(y!, m! - 1, d!)
  const weekday = WEEKDAY_ZH[dt.getDay()] ?? ''
  const delta = isLocalDateStr(today) ? diffLocalDays(date, today) : 999
  const relative = delta === 0 ? '今天' : delta === -1 ? '昨天' : delta === -2 ? '前天' : null
  return { date, weekday, relative }
}

export function formatShortMonthDay(date: string): { monthDay: string; weekdayShort: string } {
  if (!isLocalDateStr(date)) return { monthDay: date, weekdayShort: '' }
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(y!, m! - 1, d!)
  return {
    monthDay: `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`,
    weekdayShort: WEEKDAY_SHORT[dt.getDay()] ?? '',
  }
}

export function formatSleepDuration(v: unknown): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null
  const h = Math.floor(v / 60)
  const m = Math.round(v % 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

export function formatBodyMetricChips(metrics: Record<string, unknown> | null): string[] {
  if (!metrics) return []
  const out: string[] = []
  const sleep = formatSleepDuration(metrics.sleep_min)
  if (sleep) out.push(`睡眠 ${sleep}`)
  if (typeof metrics.steps === 'number' && Number.isFinite(metrics.steps)) {
    out.push(`步数 ${Math.round(metrics.steps).toLocaleString()}`)
  }
  if (typeof metrics.hr_rest === 'number' && Number.isFinite(metrics.hr_rest)) {
    out.push(`静息心率 ${Math.round(metrics.hr_rest)} bpm`)
  }
  for (const [k, v] of Object.entries(metrics)) {
    if (k === 'sleep_min' || k === 'steps' || k === 'hr_rest') continue
    if (typeof v === 'number' || typeof v === 'string') out.push(`${k}: ${v}`)
    if (out.length >= 5) break
  }
  return out
}

/** Extract clean plain-text excerpt from untrusted markdown/text without parsing HTML. */
export function stripPlainExcerpt(raw: string | null | undefined, maxLen = 140): string | null {
  if (!raw) return null
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length === 0) return null
  const bodyLines = lines.filter((line) => !/^#{1,6}\s+/.test(line))
  const joined = (bodyLines.length > 0 ? bodyLines : lines)
    .slice(0, 3)
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s*/, '')
        .replace(/^[-*•]\s+/, '')
        .replace(/^\d+\.\s+/, '')
        .replace(/(\*\*|__|`)([^`]*?)\1/g, '$2')
        .replace(/\*\*|__|`/g, ''),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!joined) return null
  if (joined.length > maxLen) {
    return `${joined.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`
  }
  return joined
}

/** Parse a timeline `ref` (e.g. "matter:3", "task:t1") into a supported InspectorSelection. */
export function parseTimelineRef(ref: string | null | undefined): InspectorSelection {
  if (!ref) return null
  const m = ref
    .trim()
    .match(/^(matter|task|approval|outlook|review|event|reading|crosscheck):(\S+)$/)
  if (!m) return null
  return {
    kind: m[1] as InspectorEntitySelection['kind'],
    id: m[2]!,
  }
}

export interface DailyOutlookRef {
  id: string
  sourceLabel: string
  timeLabel: string
  text: string
  lookFor: string | null
  revisitsCount: number
  latestRevisitText: string | null
  ts: number
}

export interface DailyReadingRef {
  id: string
  sourceLabel: string
  timeLabel: string
  question: string | null
  excerpt: string | null
  claims: string[]
  ts: number
}

export interface DailyCrosscheckRef {
  id: string
  sourceLabel: string
  timeLabel: string
  question: string | null
  summary: string | null
  ts: number
}

export type RealityCategory = 'progress' | 'comms' | 'notes'

export interface DailyBodyItem {
  id: string
  kind: string
  kindLabel: string
  summary: string
  metricChips: string[]
  timeLabel: string
  ts: number
}

export interface DailyRealityItem {
  key: string
  kind: string
  kindLabel: string
  category: RealityCategory
  text: string
  timeLabel: string
  ts: number
  ref: string
  inspectorTarget: InspectorSelection
  place: string | null
  people: string[]
}

export interface DailyCompareModel {
  date: string
  hasReference: boolean
  outlooks: DailyOutlookRef[]
  readings: DailyReadingRef[]
  crosschecks: DailyCrosscheckRef[]
  primaryOutlookId: string | null
  primaryReadingId: string | null
  bodyEntries: DailyBodyItem[]
  bodyMetrics: string[]
  timelineItems: DailyRealityItem[]
  hasReality: boolean
}

export interface DailyCompareInput {
  date: string
  outlooks: readonly Outlook[]
  readings: readonly Reading[]
  crosschecks: readonly Crosscheck[]
  bodyEntries: readonly Body[]
  timelineLines: readonly LifeLine[]
}

function outlookBelongsToDate(o: Outlook, date: string): boolean {
  if (o.horizon !== 'day') return false
  if (!o.text.trim()) return false
  if (isLocalDateStr(o.period)) return o.period === date
  return localDateFromMs(o.ts) === date
}

function readingBelongsToDate(r: Reading, date: string): boolean {
  if (r.status !== 'done') return false
  if (r.horizon === 'day' && isLocalDateStr(r.period)) return r.period === date
  return localDateFromMs(r.done_at ?? r.ts) === date
}

function crosscheckBelongsToDate(c: Crosscheck, date: string): boolean {
  if (localDateFromMs(c.ts) !== date) return false
  return Boolean(c.question?.trim() || c.agreements?.trim() || c.divergences?.trim() || c.suggestion?.trim())
}

function classifyRealityKind(kind: string): RealityCategory {
  if (kind === 'matter' || kind === 'task' || kind === 'event' || kind === 'approval') return 'progress'
  if (kind === 'said' || kind === 'said_group' || kind === 'sent') return 'comms'
  return 'notes'
}

export function buildDailyCompareModel(input: DailyCompareInput): DailyCompareModel {
  const { date } = input

  const dayOutlooks = input.outlooks
    .filter((o) => outlookBelongsToDate(o, date))
    .sort((a, b) => a.ts - b.ts)
    .map<DailyOutlookRef>((o) => {
      const latest = o.revisits.length > 0 ? o.revisits[o.revisits.length - 1] : null
      return {
        id: o.id,
        sourceLabel: '日级前瞻',
        timeLabel: `${formatClockHHMM(o.ts)} 冻结`,
        text: o.text.trim(),
        lookFor: o.look_for?.trim() || null,
        revisitsCount: o.revisits.length,
        latestRevisitText: latest?.text?.trim() || null,
        ts: o.ts,
      }
    })

  const dayReadings = input.readings
    .filter((r) => readingBelongsToDate(r, date))
    .sort((a, b) => (a.done_at ?? a.ts) - (b.done_at ?? b.ts))
    .map<DailyReadingRef>((r) => {
      const lensLabel = r.lens_name?.trim() || (r.lens === 'agent' ? '事实视角' : r.lens.trim() || '未标注')
      const excerpt =
        stripPlainExcerpt(r.reading) ??
        r.notice.map((n) => stripPlainExcerpt(n)).find((s): s is string => Boolean(s)) ??
        null
      const claims = r.claims
        .map((c) => stripPlainExcerpt(c.claim, 96))
        .filter((s): s is string => Boolean(s))
        .slice(0, 3)
      const ts = r.done_at ?? r.ts
      return {
        id: r.id,
        sourceLabel: `参考视角 · ${lensLabel}`,
        timeLabel: formatClockHHMM(ts),
        question: r.question?.trim() || null,
        excerpt,
        claims,
        ts,
      }
    })

  const dayCrosschecks = input.crosschecks
    .filter((c) => crosscheckBelongsToDate(c, date))
    .sort((a, b) => a.ts - b.ts)
    .map<DailyCrosscheckRef>((c) => ({
      id: c.id,
      sourceLabel: '多视角互参',
      timeLabel: formatClockHHMM(c.ts),
      question: c.question?.trim() || null,
      summary: stripPlainExcerpt(c.agreements || c.divergences || c.suggestion, 120),
      ts: c.ts,
    }))

  const dayBody = input.bodyEntries
    .filter((b) => b.date === date)
    .sort((a, b) => a.ts - b.ts)
    .map<DailyBodyItem>((b) => ({
      id: b.id,
      kind: b.kind,
      kindLabel: BODY_KIND_LABELS[b.kind] ?? b.kind,
      summary: b.summary.trim(),
      metricChips: formatBodyMetricChips(b.metrics),
      timeLabel: formatClockHHMM(b.ts),
      ts: b.ts,
    }))

  const metricSet = new Set<string>()
  for (const item of dayBody) {
    for (const chip of item.metricChips) metricSet.add(chip)
  }

  // Exclude `outlook` from the reality column so frozen morning outlooks are not duplicated on both sides.
  const dayLines = input.timelineLines
    .filter((l) => l.kind !== 'outlook' && localDateFromMs(l.ts) === date)
    .sort((a, b) => a.ts - b.ts)
    .map<DailyRealityItem>((l, idx) => ({
      key: `${l.ref}-${l.ts}-${idx}`,
      kind: l.kind,
      kindLabel: TIMELINE_KIND_LABELS[l.kind] ?? l.kind,
      category: classifyRealityKind(l.kind),
      text: l.text.trim(),
      timeLabel: formatClockHHMM(l.ts),
      ts: l.ts,
      ref: l.ref,
      inspectorTarget: parseTimelineRef(l.ref),
      place: l.place?.trim() || null,
      people: l.people,
    }))
    .filter((item) => item.text.length > 0)

  const hasReference = dayOutlooks.length > 0 || dayReadings.length > 0 || dayCrosschecks.length > 0
  const hasReality = dayBody.length > 0 || dayLines.length > 0

  return {
    date,
    hasReference,
    outlooks: dayOutlooks,
    readings: dayReadings,
    crosschecks: dayCrosschecks,
    primaryOutlookId: dayOutlooks[0]?.id ?? null,
    primaryReadingId: dayReadings[0]?.id ?? null,
    bodyEntries: dayBody,
    bodyMetrics: [...metricSet],
    timelineItems: dayLines,
    hasReality,
  }
}

export interface DailyStripItem {
  date: string
  monthDay: string
  weekdayShort: string
  isToday: boolean
  hasReference: boolean
  hasReality: boolean
  hasAny: boolean
}

export function buildDayStrip(
  today: string,
  days: ReflectWindowDays,
  data: Omit<DailyCompareInput, 'date'>,
): DailyStripItem[] {
  const dates = buildWindowDates(today, days)
  const refDates = new Set<string>()
  const realityDates = new Set<string>()

  for (const o of data.outlooks) {
    if (o.horizon !== 'day' || !o.text.trim()) continue
    const d = isLocalDateStr(o.period) ? o.period : localDateFromMs(o.ts)
    if (d) refDates.add(d)
  }
  for (const r of data.readings) {
    if (r.status !== 'done') continue
    const d = r.horizon === 'day' && isLocalDateStr(r.period) ? r.period : localDateFromMs(r.done_at ?? r.ts)
    if (d) refDates.add(d)
  }
  for (const c of data.crosschecks) {
    const d = localDateFromMs(c.ts)
    if (d) refDates.add(d)
  }
  for (const b of data.bodyEntries) {
    if (isLocalDateStr(b.date)) realityDates.add(b.date)
  }
  for (const l of data.timelineLines) {
    if (l.kind === 'outlook') continue
    const d = localDateFromMs(l.ts)
    if (d) realityDates.add(d)
  }

  return dates.map((date) => {
    const { monthDay, weekdayShort } = formatShortMonthDay(date)
    const hasReference = refDates.has(date)
    const hasReality = realityDates.has(date)
    return {
      date,
      monthDay,
      weekdayShort,
      isToday: date === today,
      hasReference,
      hasReality,
      hasAny: hasReference || hasReality,
    }
  })
}

export interface ReflectFactSummaryInput {
  days: ReflectWindowDays
  timelineCount: number
  bodyCount: number
  recentSleep: string | null
  refCount: number
  openReviewCount: number
}

/** Build the restrained single-line factual summary that replaces the old 4-card KPI wall. */
export function buildReflectFactSummary(input: ReflectFactSummaryInput): string {
  const parts: string[] = [
    `近 ${input.days} 天`,
    `事实轨迹 ${input.timelineCount} 条`,
    `身体记录 ${input.bodyCount} 条${input.recentSleep ? `（最近睡眠 ${input.recentSleep}）` : ''}`,
    `冻结前瞻/读盘 ${input.refCount} 份`,
  ]
  if (input.openReviewCount > 0) {
    parts.push(`待聊复盘 ${input.openReviewCount} 份`)
  }
  return parts.join(' · ')
}

/** Count frozen daily outlooks, completed readings, and crosschecks within [fromDate, toDate]. */
export function countWindowReferences(
  fromDate: string,
  toDate: string,
  outlooks: readonly Outlook[],
  readings: readonly Reading[],
  crosschecks: readonly Crosscheck[],
): number {
  let count = 0
  for (const o of outlooks) {
    if (!o.text.trim()) continue
    const d = o.horizon === 'day' && isLocalDateStr(o.period) ? o.period : localDateFromMs(o.ts)
    if (d && d >= fromDate && d <= toDate) count += 1
  }
  for (const r of readings) {
    if (r.status !== 'done') continue
    const d = r.horizon === 'day' && isLocalDateStr(r.period) ? r.period : localDateFromMs(r.done_at ?? r.ts)
    if (d && d >= fromDate && d <= toDate) count += 1
  }
  for (const c of crosschecks) {
    const d = localDateFromMs(c.ts)
    if (d && d >= fromDate && d <= toDate) count += 1
  }
  return count
}

/**
 * Decoupled jump helper from MorningNoticeCard (or anywhere) to ReflectView's daily compare card.
 * Persists target date in memory + sessionStorage, emits `ut:navigate`, and falls back to clicking
 * `[data-testid="nav-reflect"]` or dispatching Cmd+3 so App.tsx / ChatView.tsx need zero edits.
 */
export function openReflectCompare(date?: string | null): string {
  const target = isLocalDateStr(date) ? date : localDateFromMs(Date.now())
  pendingCompareDate = target
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(REFLECT_COMPARE_DATE_KEY, target)
    }
  } catch {
    // ignore storage errors in restricted contexts
  }

  if (typeof window !== 'undefined') {
    if (typeof CustomEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(REFLECT_NAVIGATE_EVENT, {
          detail: { tab: 'reflect', date: target },
        }),
      )
    }
    if (typeof document !== 'undefined') {
      const navBtn = document.querySelector<HTMLButtonElement>('[data-testid="nav-reflect"]')
      if (navBtn) {
        if (navBtn.getAttribute('aria-current') !== 'page') {
          navBtn.click()
        }
      } else if (typeof KeyboardEvent === 'function') {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '3', metaKey: true, bubbles: true, cancelable: true }),
        )
      }
    }
  }

  return target
}

/** Read and clear the pending target date when ReflectView mounts or activates. */
export function consumeReflectCompareDate(): string | null {
  let found: string | null = pendingCompareDate
  pendingCompareDate = null
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (!found) found = sessionStorage.getItem(REFLECT_COMPARE_DATE_KEY)
      sessionStorage.removeItem(REFLECT_COMPARE_DATE_KEY)
    }
  } catch {
    // ignore storage errors
  }
  return isLocalDateStr(found) ? found : null
}

export function peekReflectCompareDate(): string | null {
  if (isLocalDateStr(pendingCompareDate)) return pendingCompareDate
  try {
    if (typeof sessionStorage !== 'undefined') {
      const stored = sessionStorage.getItem(REFLECT_COMPARE_DATE_KEY)
      if (isLocalDateStr(stored)) return stored
    }
  } catch {
    // ignore storage errors
  }
  return null
}

export function clearReflectCompareDate(): void {
  pendingCompareDate = null
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(REFLECT_COMPARE_DATE_KEY)
    }
  } catch {
    // ignore storage errors
  }
}
