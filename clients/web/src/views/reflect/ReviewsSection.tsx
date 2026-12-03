import { useMemo, useState } from 'react'
import type { z } from 'zod'
import type { Review } from '../../../../../protocol/api/entities.ts'
import type { ReviewsRes as ReviewsResSchema } from '../../../../../protocol/api/ledgers.ts'
import { fmtTime } from '../../lib/runtime.tsx'
import type { InspectorSelection } from '../../lib/workbench.ts'

type OpenReview = z.infer<typeof ReviewsResSchema>['open'][number]

const REVIEW_KIND_ZH: Record<string, string> = {
  day: '每日复盘',
  week: '每周复盘',
  month: '每月复盘',
  matter: '事项复盘',
}

export function ReviewsSection({
  allReviews,
  openReviews,
  selection,
  onSelect,
}: {
  allReviews: Review[]
  openReviews: OpenReview[]
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
}) {
  const [reviewKind, setReviewKind] = useState<'all' | 'day' | 'week' | 'month' | 'matter'>('all')

  const reviews = useMemo(
    () =>
      allReviews
        .filter((r) => reviewKind === 'all' || r.kind === reviewKind)
        .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0) || b.period.localeCompare(a.period)),
    [allReviews, reviewKind],
  )

  return (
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
  )
}
