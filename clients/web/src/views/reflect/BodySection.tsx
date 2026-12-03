import { useState } from 'react'
import type { z } from 'zod'
import type { Body } from '../../../../../protocol/api/entities.ts'
import type { BodyRes as BodyResSchema } from '../../../../../protocol/api/ledgers.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { w5 } from '../../conn/client.ts'
import {
  BODY_KIND_LABELS,
  formatBodyMetricChips,
  formatSleepDuration,
  type ReflectWindowDays,
} from '../../lib/reflect-compare.ts'
import { RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { localDateStr } from '../../lib/workbench.ts'

type BodySync = z.infer<typeof BodyResSchema>['sync']

export function BodySection({
  days,
  toDate,
  bodyEntries,
  bodyStats,
  sync,
  onRecorded,
}: {
  days: ReflectWindowDays
  toDate: string
  bodyEntries: Body[]
  bodyStats: { sleepMin: number | null; steps: number | null; hrRest: number | null }
  sync: BodySync | undefined
  onRecorded: () => void
}) {
  const [bodyKind, setBodyKind] = useState<'note' | 'symptom'>('note')
  const [bodyDate, setBodyDate] = useState(() => localDateStr(0))
  const [bodySummary, setBodySummary] = useState('')
  const { busy: bodyBusy, refusal: bodyRefusal } = useTarget('body')

  const submitBody = async () => {
    const s = bodySummary.trim()
    if (!s) return
    const r = await w5.bodyNote({ kind: bodyKind, summary: s, date: bodyDate || toDate }, toDate)
    if (r.ok) {
      setBodySummary('')
      onRecorded()
    }
  }

  return (
    <section data-testid="reflect-body-section" className="flex flex-col gap-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">身体与精力概况</h2>
          <p className="text-[11.5px] text-[var(--ink-tertiary)]">
            结构化记录睡眠、步数、精力与身体信号，仅本人客户端与私聊可见（§读5.2）
          </p>
        </div>
        <span className="text-[11px] px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]">
          Health Connect：{sync?.on ? `已开启${sync.last_date ? ` · 至 ${sync.last_date}` : ''}` : '仅手动记录'}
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
  )
}
