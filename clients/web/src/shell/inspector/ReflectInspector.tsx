import { useMemo, useState } from 'react'
import { store, w5 } from '../../conn/client.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { parseMarkdown } from '../../../../shared/src/render/md.ts'
import { describe } from '../../../../shared/src/w5/describe.ts'
import { disputeOf, sideLabel } from '../../../../shared/src/w5/disagree.ts'
import { useEntity } from '../../store/hooks.ts'
import { refToInspectorSelection } from '../../components/DisagreementsSection.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import type { InspectorSelection } from '../../lib/workbench.ts'
import { Markdown } from '../../render/Markdown.tsx'
import { SectionLabel } from './SectionLabel.tsx'

function RevisitBox({
  feeling,
  setFeeling,
  note,
  setNote,
  busy,
  onSubmit,
  allowEmptyNote = false,
}: {
  feeling: 'resonant' | 'neutral' | 'not_yet'
  setFeeling: (f: 'resonant' | 'neutral' | 'not_yet') => void
  note: string
  setNote: (s: string) => void
  busy: boolean
  onSubmit: () => void
  allowEmptyNote?: boolean
}) {
  const opts: { id: 'resonant' | 'neutral' | 'not_yet'; label: string }[] = [
    { id: 'resonant', label: '对上了' },
    { id: 'neutral', label: '一般' },
    { id: 'not_yet', label: '还没应验' },
  ]
  return (
    <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
      <SectionLabel>记一句事后感受</SectionLabel>
      <div className="flex gap-1.5">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setFeeling(o.id)}
            className={`px-2.5 py-1 rounded-[var(--r-inset)] border text-xs transition-colors ${
              feeling === o.id
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) onSubmit()
          }}
          placeholder="用自己的话记一句实际发生了什么…"
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
        />
        <button
          type="button"
          disabled={busy || (!allowEmptyNote && !note.trim())}
          onClick={onSubmit}
          className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
        >
          记录
        </button>
      </div>
    </div>
  )
}

export function ReflectInspector({
  kind,
  id,
  onSelect,
}: {
  kind: 'crosscheck' | 'reading' | 'outlook' | 'review'
  id: string
  onSelect: (sel: InspectorSelection) => void
}) {
  const cc = useEntity(store, 'crosscheck', kind === 'crosscheck' ? id : undefined)?.data
  const rd = useEntity(store, 'reading', kind === 'reading' ? id : undefined)?.data
  const ol = useEntity(store, 'outlook', kind === 'outlook' ? id : undefined)?.data
  const rv = useEntity(store, 'review', kind === 'review' ? id : undefined)?.data

  const [feeling, setFeeling] = useState<'resonant' | 'neutral' | 'not_yet'>('resonant')
  const [note, setNote] = useState('')
  const { busy, refusal } = useTarget(`${kind}:${id}`)

  const submitFeeling = async () => {
    if (kind === 'crosscheck' && cc) {
      const r = await w5.reviseCrosscheck(cc.id, { feeling, ...(note.trim() ? { text: note.trim() } : {}) })
      if (r.ok) setNote('')
    } else if (kind === 'reading' && rd) {
      if (!note.trim()) return
      const r = await w5.reviseReading(rd.id, { text: note.trim(), feeling })
      if (r.ok) setNote('')
    } else if (kind === 'outlook' && ol) {
      if (!note.trim()) return
      const r = await w5.reviseOutlook(ol.id, { text: note.trim(), feeling })
      if (r.ok) setNote('')
    }
  }

  const mdTree = useMemo(() => {
    if (rd?.reading) return parseMarkdown(rd.reading)
    if (rv?.agent_notes) return parseMarkdown(rv.agent_notes)
    return null
  }, [rd?.reading, rv?.agent_notes])

  if (kind === 'crosscheck' && cc) {
    return (
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">多视角互参 · {fmtTime(cc.ts)}</div>
          <h3 className="text-[15px] font-semibold leading-snug">{cc.question || `互参 #${cc.id}`}</h3>
        </div>
        {cc.agreements ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-ok)]/8 border border-[var(--status-ok)]/20">
            <SectionLabel>共识处</SectionLabel>
            <div className="text-xs leading-relaxed whitespace-pre-wrap">{cc.agreements}</div>
          </div>
        ) : null}
        {cc.divergences ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-warn)]/8 border border-[var(--status-warn)]/20">
            <SectionLabel>分歧点</SectionLabel>
            <div className="text-xs leading-relaxed whitespace-pre-wrap">{cc.divergences}</div>
          </div>
        ) : null}
        {cc.blind_spots ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            <SectionLabel>盲区提醒</SectionLabel>
            <div className="text-xs leading-relaxed whitespace-pre-wrap">{cc.blind_spots}</div>
          </div>
        ) : null}
        {cc.suggestion ? (
          <div>
            <SectionLabel>当下建议</SectionLabel>
            <div className="text-xs leading-relaxed text-[var(--ink-primary)] whitespace-pre-wrap">{cc.suggestion}</div>
          </div>
        ) : null}
        {cc.disputes.length ? (
          <div data-testid="inspector-crosscheck-disputes">
            <SectionLabel>待取信分歧 ({cc.disputes.length})</SectionLabel>
            <div className="flex flex-col gap-2">
              {cc.disputes.map((raw, i) => {
                const d = disputeOf(raw)
                if (!d) {
                  return (
                    <div key={i} className="p-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]">
                      {describe(raw, 4).map((l, k) => <div key={k} className="break-words">{l}</div>)}
                    </div>
                  )
                }
                const renderSide = (tag: string, s: typeof d.a) => {
                  if (!s) return <div className="text-[11.5px] text-[var(--ink-tertiary)]">{tag}：（未注明出处）</div>
                  const sel = refToInspectorSelection(s.ref)
                  const lbl = sideLabel(s)
                  return (
                    <div className="text-[11.5px] text-[var(--ink-primary)]">
                      <span className="text-[var(--ink-secondary)] font-medium">{tag}：</span>
                      {sel ? (
                        <button type="button" onClick={() => onSelect(sel)} className="font-mono text-[11px] text-[var(--accent)] hover:underline break-all text-left">
                          {lbl}
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] break-all">{lbl}</span>
                      )}
                    </div>
                  )
                }
                return (
                  <div key={i} className="p-2.5 rounded-[var(--r-inset)] bg-[var(--status-warn)]/8 border border-[var(--status-warn)]/25 flex flex-col gap-1">
                    {renderSide('一方', d.a)}
                    {renderSide('另一方', d.b)}
                    {d.note ? <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed break-words pt-0.5">{d.note}</div> : null}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}
        {cc.sources.length ? (
          <div>
            <SectionLabel>参考槽位</SectionLabel>
            <div className="flex flex-wrap gap-1.5">
              {cc.sources.map((s) => (
                <span key={s.slot} className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[11px] text-[var(--ink-secondary)]">
                  {s.slot} ({s.refs.length})
                </span>
              ))}
            </div>
          </div>
        ) : null}
        <RevisitBox feeling={feeling} setFeeling={setFeeling} note={note} setNote={setNote} busy={Boolean(busy)} onSubmit={() => void submitFeeling()} allowEmptyNote />
        <RefusalBanner op={refusal} />
      </div>
    )
  }

  if (kind === 'reading' && rd) {
    return (
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">
            {rd.lens_name || rd.lens} · {rd.period || fmtTime(rd.ts)}
          </div>
          <h3 className="text-[15px] font-semibold leading-snug">{rd.question || '冻结读盘记录'}</h3>
        </div>
        {mdTree ? <Markdown tree={mdTree} /> : <div className="text-xs text-[var(--ink-tertiary)]">暂无正文</div>}
        {rd.claims.length ? (
          <div>
            <SectionLabel>待回验观察点 ({rd.claims.length})</SectionLabel>
            <div className="flex flex-col gap-1.5">
              {rd.claims.map((c, i) => (
                <div key={i} className="p-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs leading-relaxed">
                  <div>{c.claim}</div>
                  {c.revisit_at ? <div className="text-[10px] text-[var(--ink-tertiary)] mt-1">回看日：{c.revisit_at}</div> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <RevisitBox feeling={feeling} setFeeling={setFeeling} note={note} setNote={setNote} busy={Boolean(busy)} onSubmit={() => void submitFeeling()} />
        <RefusalBanner op={refusal} />
      </div>
    )
  }

  if (kind === 'outlook' && ol) {
    return (
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">冻结前瞻 · {ol.period}</div>
          <p className="text-[14px] leading-relaxed font-medium text-[var(--ink-primary)] whitespace-pre-wrap">{ol.text}</p>
        </div>
        {ol.look_for ? (
          <div className="p-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]">
            留意信号：{ol.look_for}
          </div>
        ) : null}
        {ol.revisits.length ? (
          <div>
            <SectionLabel>事后回看 ({ol.revisits.length})</SectionLabel>
            <div className="flex flex-col gap-1.5">
              {ol.revisits.map((r) => (
                <div key={r.id} className="p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
                  {r.text}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <RevisitBox feeling={feeling} setFeeling={setFeeling} note={note} setNote={setNote} busy={Boolean(busy)} onSubmit={() => void submitFeeling()} />
        <RefusalBanner op={refusal} />
      </div>
    )
  }

  if (kind === 'review' && rv) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">复盘 · {rv.kind} · {rv.period}</div>
          {rv.facts ? <p className="text-xs leading-relaxed text-[var(--ink-secondary)] whitespace-pre-wrap">{rv.facts}</p> : null}
        </div>
        {mdTree ? <Markdown tree={mdTree} /> : null}
      </div>
    )
  }

  return <div className="p-4 text-xs text-[var(--ink-tertiary)]">记录已更新或不存在</div>
}
