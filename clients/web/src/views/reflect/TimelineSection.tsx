import { useMemo, useState } from 'react'
import type { TimelineRes } from '../../../../../protocol/api/ledgers.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { w5 } from '../../conn/client.ts'
import { TIMELINE_KIND_LABELS, type ReflectWindowDays } from '../../lib/reflect-compare.ts'
import { fmtTime, RefusalBanner, useTarget } from '../../lib/runtime.tsx'

export function TimelineSection({
  days,
  timelineRes,
  onRecorded,
}: {
  days: ReflectWindowDays
  timelineRes: TimelineRes | null
  onRecorded: () => void
}) {
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [noteText, setNoteText] = useState('')
  const [noteDomain, setNoteDomain] = useState<'work' | 'mind' | 'body' | 'family' | 'friends'>('mind')
  const { busy: noteBusy, refusal: noteRefusal } = useTarget('notes')

  const allTimelineLines = timelineRes?.lines ?? []
  const timelineLines = useMemo(
    () => (kindFilter === 'all' ? allTimelineLines : allTimelineLines.filter((l) => l.kind === kindFilter)),
    [allTimelineLines, kindFilter],
  )

  const submitNote = async () => {
    const t = noteText.trim()
    if (!t) return
    const r = await w5.addNote({ text: t, domain: noteDomain })
    if (r.ok) {
      setNoteText('')
      onRecorded()
    }
  }

  return (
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
  )
}
