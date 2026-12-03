// US-26: 「早间前瞻/读盘 ↔ 当日真实轨迹」双列日对照主卡片（Issue #127）
// - 有前瞻/读盘日呈 @[640px]:grid-cols-2 双列互参；无前瞻日彻底不渲染左列（零空框、不推诱导入口）
// - 底部提供轻量「写下今天的事后感受」闭环，保留「谁先看见」（owner@client）与可选习气/节律关联
// - 全程纯文本安全渲染（零原始 HTML、零远程资源），严守克制调性
import { useEffect, useMemo, useState } from 'react'
import type { SelfItem } from '../../../../protocol/api/entities.ts'
import { w5 } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { Icon } from '../lib/icons.tsx'
import {
  formatDayHeader,
  NOTE_DOMAIN_OPTIONS,
  REVISIT_FEELING_OPTIONS,
  shiftLocalDate,
  type DailyCompareModel,
  type DailyStripItem,
  type NoteDomain,
  type ReflectWindowDays,
  type RevisitFeeling,
} from '../lib/reflect-compare.ts'
import { RefusalBanner, useTarget } from '../lib/runtime.tsx'
import type { InspectorSelection } from '../lib/workbench.ts'

export type DailyCompareCardProps = {
  today: string
  days: ReflectWindowDays
  selectedDate: string
  onSelectDate: (date: string) => void
  strip: readonly DailyStripItem[]
  model: DailyCompareModel
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
  endorsedSelfItems: readonly SelfItem[]
  onRecorded: () => void
}

export function DailyCompareCard({
  today,
  days,
  selectedDate,
  onSelectDate,
  strip,
  model,
  selection,
  onSelect,
  endorsedSelfItems,
  onRecorded,
}: DailyCompareCardProps) {
  const [afterthought, setAfterthought] = useState('')
  const [feeling, setFeeling] = useState<RevisitFeeling | null>(null)
  const [noteDomain, setNoteDomain] = useState<NoteDomain>('mind')
  const [linkedSelfItemId, setLinkedSelfItemId] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Reset optional feeling pill when switching dates so selections never leak across days.
  useEffect(() => {
    setFeeling(null)
  }, [selectedDate])

  const earliestDate = strip.length > 0 ? strip[strip.length - 1]!.date : shiftLocalDate(today, -(days - 1))
  const isToday = selectedDate === today
  const canGoNext = selectedDate < today
  const canGoPrev = selectedDate > earliestDate
  const dayHeader = useMemo(() => formatDayHeader(selectedDate, today), [selectedDate, today])

  const primaryOutlookTarget = model.primaryOutlookId ? `outlook:${model.primaryOutlookId}` : 'notes'
  const { busy: outlookBusy, refusal: outlookRefusal } = useTarget(primaryOutlookTarget)
  const { busy: noteBusy, refusal: noteRefusal } = useTarget('notes')
  const busy = submitting || Boolean(outlookBusy) || Boolean(noteBusy)
  const activeRefusal = model.primaryOutlookId ? outlookRefusal ?? noteRefusal : noteRefusal

  const submitAfterthought = async () => {
    const text = afterthought.trim()
    if (!text || busy) return
    setSubmitting(true)
    try {
      let ok = false
      if (model.primaryOutlookId) {
        const res = await w5.reviseOutlook(model.primaryOutlookId, {
          text,
          ...(feeling ? { feeling } : {}),
        })
        ok = res.ok
      } else {
        if (model.primaryReadingId && feeling) {
          await w5.reviseReading(model.primaryReadingId, { text, feeling })
        }
        const res = await w5.addNote({ text, domain: noteDomain })
        ok = res.ok
      }

      if (ok) {
        if (linkedSelfItemId) {
          const selfNote = `${selectedDate} 自省：${text}`.slice(0, 300)
          await w5.patchSelfItem(linkedSelfItemId, { note: selfNote })
        }
        setAfterthought('')
        setFeeling(null)
        setLinkedSelfItemId('')
        onRecorded()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const renderRealityContent = () => (
    <div className="flex flex-col gap-3">
      {model.bodyEntries.length > 0 ? (
        <div
          data-testid="daily-compare-body-strip"
          className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 px-3 py-2.5 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
              <Icon name="heart" size={12} className="text-[var(--accent)]" />
              <span>身体节律</span>
            </span>
            {model.bodyMetrics.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {model.bodyMetrics.map((chip) => (
                  <span
                    key={chip}
                    className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] font-mono text-[var(--ink-secondary)] ut-num"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            {model.bodyEntries.map((entry) => (
              <div key={entry.id} className="flex items-baseline gap-2 text-xs">
                <span
                  className={`px-1.5 py-0.5 rounded-[var(--r-micro)] text-[10px] font-medium shrink-0 ${
                    entry.kind === 'symptom'
                      ? 'bg-[var(--status-warn)]/12 text-[var(--status-warn)]'
                      : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border border-[var(--border-subtle)]'
                  }`}
                >
                  {entry.kindLabel}
                </span>
                <span className="text-[var(--ink-primary)] leading-relaxed break-words flex-1 min-w-0">
                  {entry.summary}
                </span>
                <span className="text-[10.5px] font-mono text-[var(--ink-tertiary)] ut-num shrink-0">
                  {entry.timeLabel}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {model.timelineItems.length > 0 ? (
        <div className="divide-y divide-[var(--border-subtle)]/75 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {model.timelineItems.map((item) => {
            const target = item.inspectorTarget
            const isSelected = Boolean(target && selection?.kind === target.kind && selection.id === target.id)
            const rowClass = `w-full px-3 py-2 flex items-start gap-2.5 text-left text-xs transition-colors ${
              target
                ? isSelected
                  ? 'bg-[var(--accent-soft)]/50'
                  : 'hover:bg-[var(--bg-subtle)]/70 cursor-pointer'
                : ''
            }`
            const body = (
              <>
                <span className="text-[10.5px] font-mono text-[var(--ink-tertiary)] ut-num shrink-0 mt-0.5 w-[38px]">
                  {item.timeLabel}
                </span>
                <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[10px] text-[var(--ink-secondary)] shrink-0 mt-0.5">
                  {item.kindLabel}
                </span>
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <span className="text-[var(--ink-primary)] leading-relaxed break-words">{item.text}</span>
                  {item.place || item.people.length > 0 ? (
                    <span className="text-[10.5px] text-[var(--ink-tertiary)] truncate">
                      {[item.place, item.people.length > 0 ? item.people.join('、') : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  ) : null}
                </div>
                {target ? (
                  <Icon name="chevron" size={12} className="text-[var(--ink-tertiary)] shrink-0 mt-1" />
                ) : null}
              </>
            )
            return target ? (
              <button key={item.key} type="button" onClick={() => onSelect(target)} className={rowClass}>
                {body}
              </button>
            ) : (
              <div key={item.key} className={rowClass}>
                {body}
              </div>
            )
          })}
        </div>
      ) : model.bodyEntries.length === 0 ? (
        <div className="py-6 text-center text-xs text-[var(--ink-tertiary)]">
          {model.hasReference ? '这一天暂无真实轨迹记录' : '这一天暂无记录'}
        </div>
      ) : null}
    </div>
  )

  return (
    <section
      data-testid="daily-compare-card"
      aria-label="按日对照"
      className="@container ut-card overflow-hidden flex flex-col"
    >
      {/* Top Day Switcher */}
      <div
        data-testid="daily-compare-nav"
        className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            data-testid="daily-compare-prev"
            disabled={!canGoPrev}
            title={canGoPrev ? '查看前一天' : `当前为近 ${days} 天最早一天，切换更大窗口可继续回溯`}
            onClick={() => onSelectDate(shiftLocalDate(selectedDate, -1))}
            className="ut-btn-ghost px-2 py-1 text-xs"
          >
            ◀ 前一天
          </button>
          <div className="flex items-center gap-1.5 px-1">
            <span className="font-mono text-[13.5px] font-semibold text-[var(--ink-primary)] ut-num">
              {dayHeader.date}
            </span>
            {dayHeader.weekday ? (
              <span className="text-xs text-[var(--ink-secondary)]">{dayHeader.weekday}</span>
            ) : null}
            {dayHeader.relative ? (
              <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] font-medium">
                {dayHeader.relative}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            data-testid="daily-compare-next"
            disabled={!canGoNext}
            title={canGoNext ? '查看后一天' : '已是今天'}
            onClick={() => onSelectDate(shiftLocalDate(selectedDate, 1))}
            className="ut-btn-ghost px-2 py-1 text-xs"
          >
            后一天 ▶
          </button>
        </div>

        <div className="flex items-center gap-2">
          {!isToday ? (
            <button
              type="button"
              data-testid="daily-compare-today"
              onClick={() => onSelectDate(today)}
              className="ut-btn-sec px-2.5 py-1 text-xs"
            >
              回到今天
            </button>
          ) : null}
        </div>
      </div>

      {/* 7 / 14 / 30 Day Filmstrip (newest on the left, subtle neutral dot for recorded days) */}
      <div
        data-testid="daily-compare-day-strip"
        className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/35 overflow-x-auto"
      >
        <div className="flex items-center gap-1.5 min-w-max">
          {strip.map((d) => {
            const active = d.date === selectedDate
            return (
              <button
                key={d.date}
                type="button"
                data-testid={`daily-strip-day-${d.date}`}
                aria-pressed={active}
                onClick={() => onSelectDate(d.date)}
                className={`px-2 py-1 rounded-[var(--r-inset)] border text-[11px] flex flex-col items-center gap-0.5 transition-colors min-w-[46px] ${
                  active
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                    : 'bg-[var(--bg-surface)]/80 border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <span className="font-mono ut-num leading-tight">{d.monthDay}</span>
                <span className="text-[10px] opacity-80 leading-tight">{d.isToday ? '今天' : `周${d.weekdayShort}`}</span>
                <span
                  aria-hidden="true"
                  className={`w-1 h-1 rounded-full ${
                    d.hasAny
                      ? active
                        ? 'bg-[var(--accent)]'
                        : 'bg-[var(--ink-tertiary)]'
                      : 'bg-transparent'
                  }`}
                />
              </button>
            )
          })}
        </div>
      </div>

      {/* Adaptive Dual-Column (when reference exists) vs. Quiet Single-Column (when no reference) */}
      {model.hasReference ? (
        <div
          data-testid="daily-compare-columns"
          className="p-4 grid grid-cols-1 @[640px]:grid-cols-2 gap-4 items-start"
        >
          {/* Left Column: Frozen Morning Outlooks & Reference Perspectives */}
          <div
            data-testid="daily-compare-left"
            className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 p-3.5 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Icon name="sun" size={13} className="text-[var(--accent)]" />
                <h2 className="text-xs font-semibold text-[var(--ink-primary)]">早间前瞻与参考视角</h2>
              </div>
              <span className="text-[10.5px] text-[var(--ink-tertiary)] ut-num">
                {model.outlooks.length + model.readings.length + model.crosschecks.length} 条冻结参考
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              {model.outlooks.map((o) => {
                const selected = selection?.kind === 'outlook' && selection.id === o.id
                return (
                  <button
                    key={`ol-${o.id}`}
                    type="button"
                    onClick={() => onSelect({ kind: 'outlook', id: o.id })}
                    className={`w-full rounded-[var(--r-inset)] border bg-[var(--bg-surface)] p-3 text-left flex flex-col gap-1.5 transition-colors hover:border-[var(--border-strong)] ${
                      selected
                        ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30'
                        : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                        {o.sourceLabel}
                      </span>
                      <span className="font-mono text-[var(--ink-tertiary)] ut-num">{o.timeLabel}</span>
                    </div>
                    <p className="text-xs text-[var(--ink-primary)] leading-relaxed whitespace-pre-wrap break-words">
                      {o.text}
                    </p>
                    {o.lookFor ? (
                      <p className="text-[11px] text-[var(--ink-secondary)] leading-relaxed break-words">
                        留意信号：{o.lookFor}
                      </p>
                    ) : null}
                    {o.revisitsCount > 0 ? (
                      <div className="pt-1 border-t border-[var(--border-subtle)]/70 flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-tertiary)]">
                        <span className="truncate">
                          {o.latestRevisitText ? `已附回看：${o.latestRevisitText}` : `已附回看 ${o.revisitsCount} 条`}
                        </span>
                        <span className="shrink-0 ut-num">{o.revisitsCount} 条</span>
                      </div>
                    ) : null}
                  </button>
                )
              })}

              {model.readings.map((r) => {
                const selected = selection?.kind === 'reading' && selection.id === r.id
                return (
                  <button
                    key={`rd-${r.id}`}
                    type="button"
                    onClick={() => onSelect({ kind: 'reading', id: r.id })}
                    className={`w-full rounded-[var(--r-inset)] border bg-[var(--bg-surface)] p-3 text-left flex flex-col gap-1.5 transition-colors hover:border-[var(--border-strong)] ${
                      selected
                        ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30'
                        : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] font-medium">
                        {r.sourceLabel}
                      </span>
                      <span className="font-mono text-[var(--ink-tertiary)] ut-num">{r.timeLabel}</span>
                    </div>
                    {r.question ? (
                      <div className="text-xs font-medium text-[var(--ink-primary)] leading-snug break-words">
                        {r.question}
                      </div>
                    ) : null}
                    {r.excerpt ? (
                      <p className="text-xs text-[var(--ink-secondary)] leading-relaxed break-words">{r.excerpt}</p>
                    ) : null}
                    {r.claims.length > 0 ? (
                      <ul className="flex flex-col gap-1 pt-1 border-t border-[var(--border-subtle)]/70">
                        {r.claims.map((claim, idx) => (
                          <li
                            key={idx}
                            className="text-[11px] text-[var(--ink-secondary)] leading-relaxed flex items-start gap-1.5"
                          >
                            <span className="text-[var(--ink-tertiary)] shrink-0">·</span>
                            <span className="break-words">{claim}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </button>
                )
              })}

              {model.crosschecks.map((c) => {
                const selected = selection?.kind === 'crosscheck' && selection.id === c.id
                return (
                  <button
                    key={`cc-${c.id}`}
                    type="button"
                    onClick={() => onSelect({ kind: 'crosscheck', id: c.id })}
                    className={`w-full rounded-[var(--r-inset)] border bg-[var(--bg-surface)] p-3 text-left flex flex-col gap-1.5 transition-colors hover:border-[var(--border-strong)] ${
                      selected
                        ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30'
                        : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                        {c.sourceLabel}
                      </span>
                      <span className="font-mono text-[var(--ink-tertiary)] ut-num">{c.timeLabel}</span>
                    </div>
                    {c.question ? (
                      <div className="text-xs font-medium text-[var(--ink-primary)] leading-snug break-words">
                        {c.question}
                      </div>
                    ) : null}
                    {c.summary ? (
                      <p className="text-xs text-[var(--ink-secondary)] leading-relaxed break-words">{c.summary}</p>
                    ) : null}
                  </button>
                )
              })}
            </div>

            <p className="text-[11px] text-[var(--ink-tertiary)] leading-relaxed pt-1 border-t border-[var(--border-subtle)]/70">
              并排仅作互参，不自动打分、不判准否，以当天真实发生与你的感受为准
            </p>
          </div>

          {/* Right Column: Actual Daily Trajectory */}
          <div data-testid="daily-compare-right" className="flex flex-col gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Icon name="clock" size={13} className="text-[var(--ink-secondary)]" />
                <h2 className="text-xs font-semibold text-[var(--ink-primary)]">当日真实轨迹</h2>
              </div>
              <span className="text-[10.5px] text-[var(--ink-tertiary)] ut-num">
                {model.timelineItems.length + model.bodyEntries.length} 条记录
              </span>
            </div>
            {renderRealityContent()}
          </div>
        </div>
      ) : (
        /* Quiet day: zero left-column placeholder, reality column spans full card width naturally */
        <div data-testid="daily-compare-right" className="p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p data-testid="daily-compare-quiet-note" className="text-[11px] text-[var(--ink-tertiary)]">
              当日无冻结前瞻或读盘记录，以下为真实发生轨迹
            </p>
            <span className="text-[10.5px] text-[var(--ink-tertiary)] ut-num">
              {model.timelineItems.length + model.bodyEntries.length} 条记录
            </span>
          </div>
          {renderRealityContent()}
        </div>
      )}

      {/* Bottom Lightweight Afterthought Closure (preserves owner@client & optional self_item linkage) */}
      <div
        data-testid="daily-afterthought-bar"
        className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/35 flex flex-col gap-2"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
            {isToday ? '写下今天的事后感受' : `补记 ${selectedDate} 的事后感受`}
          </span>

          {model.hasReference ? (
            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="可选回验感受">
              <span className="text-[10.5px] text-[var(--ink-tertiary)]">可选标记：</span>
              {REVISIT_FEELING_OPTIONS.map((opt) => {
                const active = feeling === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFeeling((prev) => (prev === opt.id ? null : opt.id))}
                    className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] border transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="随手记归属域">
              {NOTE_DOMAIN_OPTIONS.map((opt) => {
                const active = noteDomain === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setNoteDomain(opt.id)}
                    className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] border transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          {endorsedSelfItems.length > 0 ? (
            <select
              aria-label="关联我先留意的习气或节律"
              data-testid="daily-afterthought-self-item"
              value={linkedSelfItemId}
              onChange={(e) => setLinkedSelfItemId(e.target.value)}
              className="max-w-[200px] px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11.5px] text-[var(--ink-secondary)]"
            >
              <option value="">不关联习气/节律</option>
              {endorsedSelfItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.kind === 'rhythm' ? '节律' : '习气'}：{item.text.slice(0, 24)}
                </option>
              ))}
            </select>
          ) : null}

          <input
            type="text"
            data-testid="daily-afterthought-input"
            value={afterthought}
            onChange={(e) => setAfterthought(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) {
                void submitAfterthought()
              }
            }}
            placeholder={
              model.primaryOutlookId
                ? '对照今天真实发生的事，写一句你自己的感受或观察（记为本人原话）…'
                : '写下一句今天的事后感受或真实观察，落入你的私人轨迹…'
            }
            className="flex-1 min-w-[200px] px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none focus:border-[var(--accent)]"
          />

          <button
            type="button"
            data-testid="daily-afterthought-submit"
            disabled={busy || !afterthought.trim()}
            onClick={() => void submitAfterthought()}
            className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
          >
            {busy ? '记录中…' : '记下感受'}
          </button>
        </div>

        <RefusalBanner op={activeRefusal} />
      </div>
    </section>
  )
}
