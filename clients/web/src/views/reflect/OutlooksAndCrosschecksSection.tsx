import { useMemo, useState } from 'react'
import type { Crosscheck, Outlook, Reading } from '../../../../../protocol/api/entities.ts'
import { Icon } from '../../lib/icons.tsx'
import { fmtTime } from '../../lib/runtime.tsx'
import type { InspectorSelection } from '../../lib/workbench.ts'

const SOURCE_SLOT_ZH: Record<string, string> = {
  facts: '事实痕迹',
  lens: '镜头读盘',
  body: '身体节律',
  others: '他人反馈',
  mine: '我的原话',
}

export function OutlooksAndCrosschecksSection({
  allOutlooks,
  crosschecks,
  readings,
  selection,
  onSelect,
}: {
  allOutlooks: Outlook[]
  crosschecks: Crosscheck[]
  readings: Reading[]
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
}) {
  const [horizon, setHorizon] = useState<'all' | 'day' | 'week' | 'month'>('all')

  const outlooks = useMemo(
    () => allOutlooks.filter((o) => horizon === 'all' || o.horizon === horizon),
    [allOutlooks, horizon],
  )

  return (
    <>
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
    </>
  )
}
