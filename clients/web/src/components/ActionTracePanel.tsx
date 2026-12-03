// Reusable glue-layer Action Trace list + Inspector drill-down timeline (#117).
// Pure React text rendering only: zero raw HTML injection, zero remote resources.
import { useMemo, useState } from 'react'
import type { ActionTraceStep, ActionTraceSummary, TraceDetailRes, TracesRes } from '../../../../protocol/api/traces.ts'
import { Icon } from '../lib/icons.tsx'
import { fmtTime } from '../lib/runtime.tsx'
import {
  categoryLabel,
  formatDurationMs,
  isIssueStatus,
  parseActionHint,
  partitionTraces,
  stageLabel,
  statusMeta,
  TRACE_CATEGORIES,
  TRACE_STATUS_FILTERS,
  type TraceCategoryFilter,
  type TraceStatusFilter,
} from '../lib/traces.ts'
import { useHubGet, type InspectorSelection, type OpenSettingsHandler } from '../lib/workbench.ts'
import { refToInspectorSelection } from './DisagreementsSection.tsx'
import { StatusPill } from './ui.tsx'

function TraceRow({
  trace,
  selected,
  onSelect,
  onOpenSettings,
}: {
  trace: ActionTraceSummary
  selected: boolean
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings?: OpenSettingsHandler
}) {
  const st = statusMeta(trace.status)
  const issue = isIssueStatus(trace.status)
  const hint = parseActionHint(trace.action_hint)
  const dur = formatDurationMs(trace.duration_ms)

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`trace-row-${trace.trace_id}`}
      onClick={() => onSelect({ kind: 'trace', id: trace.trace_id })}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect({ kind: 'trace', id: trace.trace_id })
        }
      }}
      className={`ut-card ut-card-hover p-3 text-left flex flex-col gap-1.5 cursor-pointer transition-colors ${
        selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
      } ${
        trace.status === 'failed'
          ? 'border-l-[3px] border-l-[var(--status-danger)] bg-[var(--status-danger-bg)]/35'
          : trace.status === 'blocked'
            ? 'border-l-[3px] border-l-[var(--status-warn)] bg-[var(--status-pending-bg)]/45'
            : ''
      }`}
    >
      <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
        <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] font-medium text-[var(--ink-secondary)]">
          {categoryLabel(trace.category)}
        </span>
        <StatusPill tone={st.tone} dot>
          {st.label}
        </StatusPill>
        <span className="text-[var(--ink-tertiary)]">{stageLabel(trace.stage)}</span>
        {trace.actor ? (
          <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)]/80 text-[var(--ink-secondary)]">
            {trace.actor}
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-2 text-[10.5px] text-[var(--ink-tertiary)] ut-num shrink-0">
          {dur ? <span>{dur}</span> : null}
          <span>{trace.step_count} 步</span>
          <span>{fmtTime(trace.updated_at)}</span>
        </span>
      </div>

      <div className="text-[12.5px] font-medium text-[var(--ink-primary)] leading-snug break-words">
        {trace.summary}
      </div>

      {trace.blocker_reason ? (
        <div
          className={`mt-0.5 px-2.5 py-1.5 rounded-[var(--r-inset)] text-[11.5px] leading-relaxed flex items-start justify-between gap-2 flex-wrap ${
            trace.status === 'failed'
              ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger)] border border-[var(--status-danger)]/20'
              : issue
                ? 'bg-[var(--status-pending-bg)] text-[var(--status-warn)] border border-[var(--status-warn)]/25'
                : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border border-[var(--border-subtle)]'
          }`}
        >
          <span className="min-w-0 flex-1 break-words">{trace.blocker_reason}</span>
          {hint && onOpenSettings ? (
            <button
              type="button"
              data-testid={`trace-action-${trace.trace_id}`}
              onClick={(e) => {
                e.stopPropagation()
                onOpenSettings(hint.pane, hint.configFile ? { configFile: hint.configFile } : undefined)
              }}
              className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-surface)] border border-current/25 text-[11px] font-medium hover:opacity-90 shrink-0"
            >
              {hint.label} →
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function ActionTracePanel({
  selection,
  onSelect,
  onOpenSettings,
  initialStatus = 'all',
}: {
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings?: OpenSettingsHandler
  initialStatus?: TraceStatusFilter
}) {
  const [category, setCategory] = useState<TraceCategoryFilter>('all')
  const [statusFilter, setStatusFilter] = useState<TraceStatusFilter>(initialStatus)
  const [showDone, setShowDone] = useState(false)

  const query = useMemo(() => {
    const q: Record<string, string> = { limit: '80' }
    if (category !== 'all') q.category = category
    if (statusFilter !== 'all') q.status = statusFilter
    return q
  }, [category, statusFilter])

  const { data, loading, error, reload } = useHubGet<TracesRes>('/api/v1/traces', query)
  const traces = data?.traces ?? []
  const { issues, active, done } = useMemo(() => partitionTraces(traces), [traces])
  const blockedCount = data?.blocked_count ?? 0
  const failedCount = data?.failed_count ?? 0
  const totalIssues = blockedCount + failedCount
  const topIssue = issues[0]
  const topHint = parseActionHint(topIssue?.action_hint)

  // In 'all' mode, completed rows fold by default when issues or active traces exist;
  // when user explicitly selects 'done', show completed rows directly.
  const doneVisible = statusFilter === 'done' || showDone || (issues.length === 0 && active.length === 0)

  return (
    <div data-testid="trace-panel" className="flex flex-col gap-3">
      {/* Blocker & Failure Summary Banner */}
      {totalIssues > 0 ? (
        <div
          data-testid="trace-blocker-banner"
          className="rounded-[var(--r-card)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)]/55 px-3.5 py-2.5 flex items-start justify-between gap-3 flex-wrap"
        >
          <div className="min-w-0 flex-1 flex flex-col gap-0.5">
            <div className="flex items-center gap-2 flex-wrap text-xs font-semibold text-[var(--ink-primary)]">
              <Icon name="alert" size={13} className="text-[var(--status-warn)] shrink-0" />
              <span>
                当前有 {blockedCount > 0 ? `${blockedCount} 处阻塞` : ''}
                {blockedCount > 0 && failedCount > 0 ? ' · ' : ''}
                {failedCount > 0 ? `${failedCount} 处失败` : ''}
              </span>
            </div>
            {topIssue?.blocker_reason ? (
              <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed break-words">
                最近阻断（{categoryLabel(topIssue.category)}）：{topIssue.blocker_reason}
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {topHint && onOpenSettings ? (
              <button
                type="button"
                onClick={() => onOpenSettings(topHint.pane, topHint.configFile ? { configFile: topHint.configFile } : undefined)}
                className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium"
              >
                去处理（{topHint.label}）
              </button>
            ) : null}
            {statusFilter !== 'issues' ? (
              <button
                type="button"
                onClick={() => setStatusFilter('issues')}
                className="ut-btn-sec px-2.5 py-1 text-[11px]"
              >
                仅看异常
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div data-testid="trace-filter-category" className="flex items-center gap-1 flex-wrap">
          {TRACE_CATEGORIES.map((c) => {
            const activeCat = category === c.id
            const catCount = c.id === 'all' ? undefined : data?.counts.by_category[c.id]
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={activeCat}
                onClick={() => setCategory(c.id)}
                className={`px-2 py-1 rounded-[var(--r-inset)] text-[11.5px] border transition-colors inline-flex items-center gap-1 ${
                  activeCat
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                    : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span>{c.label}</span>
                {catCount != null && catCount > 0 ? (
                  <span className="text-[10px] opacity-75 ut-num">{catCount}</span>
                ) : null}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div
            data-testid="trace-filter-status"
            className="inline-flex items-center p-0.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]"
          >
            {TRACE_STATUS_FILTERS.map((s) => {
              const activeSt = statusFilter === s.id
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={activeSt}
                  onClick={() => setStatusFilter(s.id)}
                  className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium transition-colors inline-flex items-center gap-1 ${
                    activeSt
                      ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>{s.label}</span>
                  {s.id === 'issues' && totalIssues > 0 ? (
                    <span className="px-1 rounded-full text-[10px] bg-[var(--status-warn)] text-white ut-num">
                      {totalIssues}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            onClick={reload}
            title="刷新行为轨迹"
            className="ut-btn-ghost px-2 py-1 text-[11px] inline-flex items-center gap-1"
          >
            <Icon name="refresh" size={11} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {/* Body */}
      {loading && !data ? (
        <div className="text-xs text-[var(--ink-tertiary)] py-4">加载行为轨迹…</div>
      ) : error ? (
        <div className="px-3 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
          读取行为轨迹失败：{error}
        </div>
      ) : traces.length === 0 ? (
        <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">
          {statusFilter === 'issues'
            ? '当前没有阻塞或失败的胶水层链路，运行清净。'
            : '暂无匹配的行为轨迹记录。分拣、推送、审批、镜头解读、任务派发或守卫检查发生后会自动留痕。'}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Blocked & Failed Priority Section */}
          {issues.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="text-[11px] font-semibold text-[var(--status-warn)]">
                需要关注 · 阻塞与失败（{issues.length}）
              </div>
              {issues.map((t) => (
                <TraceRow
                  key={t.trace_id}
                  trace={t}
                  selected={selection?.kind === 'trace' && selection.id === t.trace_id}
                  onSelect={onSelect}
                  onOpenSettings={onOpenSettings}
                />
              ))}
            </div>
          ) : null}

          {/* Running / Queued Section */}
          {active.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="text-[11px] font-medium text-[var(--ink-secondary)]">
                进行中与排队（{active.length}）
              </div>
              {active.map((t) => (
                <TraceRow
                  key={t.trace_id}
                  trace={t}
                  selected={selection?.kind === 'trace' && selection.id === t.trace_id}
                  onSelect={onSelect}
                  onOpenSettings={onOpenSettings}
                />
              ))}
            </div>
          ) : null}

          {/* Completed Section (collapsed by default when issues/active exist) */}
          {done.length > 0 ? (
            <div className="flex flex-col gap-2">
              {statusFilter !== 'done' && (issues.length > 0 || active.length > 0) ? (
                <button
                  type="button"
                  data-testid="trace-toggle-done"
                  onClick={() => setShowDone((v) => !v)}
                  className="w-full px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 hover:bg-[var(--bg-subtle)] text-[11.5px] text-[var(--ink-secondary)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name={doneVisible ? 'chevronDown' : 'chevron'} size={12} />
                    <span>正常已完成轨迹（{done.length}）</span>
                  </span>
                  <span className="text-[10.5px] text-[var(--ink-tertiary)]">
                    {doneVisible ? '点击折叠' : '默认折叠 · 点击展开'}
                  </span>
                </button>
              ) : (
                <div className="text-[11px] font-medium text-[var(--ink-tertiary)]">
                  已完成（{done.length}）
                </div>
              )}
              {doneVisible ? (
                <div className="flex flex-col gap-1.5">
                  {done.map((t) => (
                    <TraceRow
                      key={t.trace_id}
                      trace={t}
                      selected={selection?.kind === 'trace' && selection.id === t.trace_id}
                      onSelect={onSelect}
                      onOpenSettings={onOpenSettings}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

function StepDetailKv({ detail }: { detail: Record<string, unknown> }) {
  const entries = Object.entries(detail).filter(([, v]) => v !== null && v !== undefined && v !== '')
  if (entries.length === 0) return null
  return (
    <div className="mt-1.5 pt-1.5 border-t border-[var(--border-subtle)]/70 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-[var(--ink-tertiary)]">
      {entries.map(([k, v]) => (
        <span key={k} className="font-mono break-all">
          {k}={typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v)}
        </span>
      ))}
    </div>
  )
}

function TraceTimelineStep({
  step,
  index,
  forceExpanded,
  onOpenSettings,
}: {
  step: ActionTraceStep
  index: number
  forceExpanded: boolean | null
  onOpenSettings?: OpenSettingsHandler
}) {
  const issue = isIssueStatus(step.status)
  const [localOpen, setLocalOpen] = useState(issue)
  const expanded = forceExpanded !== null ? forceExpanded : localOpen
  const st = statusMeta(step.status)
  const dur = formatDurationMs(step.duration_ms)
  const hint = parseActionHint(step.action_hint)

  return (
    <div
      data-testid={`trace-step-${index}`}
      className={`rounded-[var(--r-inset)] border p-2.5 text-xs transition-colors ${
        step.status === 'failed'
          ? 'border-[var(--status-danger)]/35 bg-[var(--status-danger-bg)]/45'
          : step.status === 'blocked'
            ? 'border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)]/55'
            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
      }`}
    >
      <button
        type="button"
        onClick={() => setLocalOpen((v) => !v)}
        className="w-full text-left flex items-start gap-2"
      >
        <Icon name={expanded ? 'chevronDown' : 'chevron'} size={12} className="mt-0.5 text-[var(--ink-tertiary)] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="font-mono text-[10px] text-[var(--ink-tertiary)] ut-num">#{index + 1}</span>
            <span className="font-medium text-[var(--ink-primary)]">{stageLabel(step.stage)}</span>
            <StatusPill tone={st.tone}>{st.label}</StatusPill>
            {step.actor ? <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">{step.actor}</span> : null}
            <span className="ml-auto flex items-center gap-1.5 text-[10px] text-[var(--ink-tertiary)] ut-num shrink-0">
              {dur ? <span>{dur}</span> : null}
              <span>{fmtTime(step.ts)}</span>
            </span>
          </div>
          <div className="text-[12px] text-[var(--ink-primary)] mt-1 leading-snug break-words">{step.summary}</div>
        </div>
      </button>

      {expanded ? (
        <div className="mt-2 pl-5 flex flex-col gap-1.5">
          {step.blocker_reason ? (
            <div
              className={`px-2.5 py-1.5 rounded-[var(--r-micro)] text-[11.5px] leading-relaxed break-words ${
                step.status === 'failed'
                  ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger)]'
                  : issue
                    ? 'bg-[var(--status-pending-bg)] text-[var(--status-warn)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
              }`}
            >
              阻断/原因：{step.blocker_reason}
            </div>
          ) : null}
          {step.reason && step.reason !== step.blocker_reason ? (
            <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed break-words">
              依据：{step.reason}
            </div>
          ) : null}
          {hint && onOpenSettings ? (
            <div>
              <button
                type="button"
                onClick={() => onOpenSettings(hint.pane, hint.configFile ? { configFile: hint.configFile } : undefined)}
                className="ut-btn-sec px-2 py-0.5 text-[11px]"
              >
                前往处理：{hint.label} →
              </button>
            </div>
          ) : null}
          {step.detail ? <StepDetailKv detail={step.detail} /> : null}
        </div>
      ) : null}
    </div>
  )
}

export function TraceInspector({
  id,
  onSelect,
  onOpenSettings,
}: {
  id: string
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings?: OpenSettingsHandler
}) {
  // Raw path segment (no %-encoding): Hub roleCheck forbids `%` in paths, and trace_id is canonicalized without `/%?`.
  const { data, loading, error, reload } = useHubGet<TraceDetailRes>(`/api/v1/traces/${id}`)
  const [expandAll, setExpandAll] = useState<boolean | null>(null)

  if (loading && !data) return <div className="p-2 text-xs text-[var(--ink-tertiary)]">加载行为轨迹时间线…</div>
  if (error) {
    return (
      <div data-testid="trace-inspector" className="p-2 flex flex-col gap-2 text-xs text-[var(--status-danger)]">
        <div>读取行为轨迹失败：{error}</div>
        <button type="button" onClick={reload} className="ut-btn-ghost self-start px-2.5 py-1 text-xs">
          重试
        </button>
      </div>
    )
  }
  if (!data) return <div data-testid="trace-inspector" className="p-2 text-xs text-[var(--ink-tertiary)]">未找到轨迹 {id}</div>

  const { trace, steps } = data
  const st = statusMeta(trace.status)
  const hint = parseActionHint(trace.action_hint)
  const totalDur = formatDurationMs(trace.duration_ms)

  return (
    <div data-testid="trace-inspector" className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
            {categoryLabel(trace.category)}
          </span>
          <StatusPill tone={st.tone} dot>
            {st.label}
          </StatusPill>
          {totalDur ? <span className="text-[11px] font-mono text-[var(--ink-tertiary)] ut-num">{totalDur}</span> : null}
          <button
            type="button"
            onClick={reload}
            title="刷新时间线"
            className="ml-auto p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Icon name="refresh" size={12} />
          </button>
        </div>
        <h3 className="text-[14px] font-semibold leading-snug text-[var(--ink-primary)] break-words">
          {trace.summary}
        </h3>
        <div className="font-mono text-[10.5px] text-[var(--ink-tertiary)] break-all">{trace.trace_id}</div>
      </div>

      {/* Blocker Callout */}
      {trace.blocker_reason ? (
        <div
          className={`p-3 rounded-[var(--r-inset)] border flex flex-col gap-2 text-xs ${
            trace.status === 'failed'
              ? 'border-[var(--status-danger)]/35 bg-[var(--status-danger-bg)]/55 text-[var(--status-danger)]'
              : 'border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] text-[var(--status-warn)]'
          }`}
        >
          <div className="font-semibold flex items-center gap-1.5">
            <Icon name="alert" size={13} />
            <span>{trace.status === 'failed' ? '失败原因' : '当前阻断原因'}</span>
          </div>
          <div className="leading-relaxed break-words text-[var(--ink-primary)]">{trace.blocker_reason}</div>
          {hint && onOpenSettings ? (
            <div>
              <button
                type="button"
                onClick={() => onOpenSettings(hint.pane, hint.configFile ? { configFile: hint.configFile } : undefined)}
                className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium"
              >
                前往处理：{hint.label} →
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Structured 3-Part Flow Summary: Input -> Route/Executor -> Receipt */}
      <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-col gap-2 text-xs">
        <div>
          <div className="text-[10.5px] font-medium text-[var(--ink-tertiary)]">输入摘要</div>
          <div className="text-[var(--ink-primary)] mt-0.5 break-words">{trace.input_summary || trace.summary}</div>
        </div>
        <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div>
            <div className="text-[10.5px] font-medium text-[var(--ink-tertiary)]">路由 / 执行器</div>
            <div className="font-mono text-[11.5px] text-[var(--ink-primary)] mt-0.5">{trace.actor || 'hub'}</div>
          </div>
          <div className="text-right">
            <div className="text-[10.5px] font-medium text-[var(--ink-tertiary)]">当前阶段 / 回执</div>
            <div className="text-[11.5px] text-[var(--ink-primary)] mt-0.5">
              {stageLabel(trace.stage)} · {st.label}
            </div>
          </div>
        </div>
      </div>

      {/* Related Entities */}
      {trace.refs.length > 0 ? (
        <div>
          <div className="text-[11px] font-medium text-[var(--ink-tertiary)] mb-1.5">关联条目 ({trace.refs.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {trace.refs.map((ref) => {
              const target = refToInspectorSelection(ref)
              return target ? (
                <button
                  key={ref}
                  type="button"
                  onClick={() => onSelect(target)}
                  className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[11px] hover:underline"
                >
                  {ref}
                </button>
              ) : (
                <span
                  key={ref}
                  className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] font-mono text-[11px] break-all"
                >
                  {ref}
                </span>
              )
            })}
          </div>
        </div>
      ) : null}

      {/* Ordered Step Timeline */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-medium text-[var(--ink-tertiary)]">
            过程时间线（{steps.length} 步）
          </span>
          <button
            type="button"
            onClick={() => setExpandAll((v) => (v === true ? false : true))}
            className="text-[11px] text-[var(--accent)] hover:underline"
          >
            {expandAll === true ? '折叠正常步骤' : '展开全部步骤'}
          </button>
        </div>
        <div className="flex flex-col gap-2">
          {steps.map((step, i) => (
            <TraceTimelineStep
              key={step.id}
              step={step}
              index={i}
              forceExpanded={expandAll}
              onOpenSettings={onOpenSettings}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
