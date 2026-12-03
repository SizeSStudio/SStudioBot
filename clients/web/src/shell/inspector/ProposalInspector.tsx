import { useEffect, useState } from 'react'
import { ProposalDecideRes, ProposalRes } from '../../../../../protocol/api/itself.ts'
import { store, w5 } from '../../conn/client.ts'
import { proposalStatus } from '../../../../shared/src/w5/labels.ts'
import { useEntity } from '../../store/hooks.ts'
import { fmtTime, RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { useHubGet } from '../../lib/workbench.ts'
import { SectionLabel } from './SectionLabel.tsx'

export function ProposalInspector({ id }: { id: string }) {
  const stored = useEntity(store, 'proposal', id)?.data
  const { data: fetched } = useHubGet(
    stored ? null : `/api/v1/proposals/${encodeURIComponent(id)}`,
    undefined,
    (body) => ProposalRes.parse(body),
  )
  useEffect(() => {
    if (fetched?.proposal) store.current('proposal', fetched.proposal, fetched.seq)
  }, [fetched])
  const p = stored ?? fetched?.proposal ?? null
  const [note, setNote] = useState('')
  const { busy, refusal } = useTarget(`proposal:${id}`)

  if (!p) return <div className="text-xs text-[var(--ink-tertiary)]">正在加载提案…</div>

  const canDecide = p.status === 'proposed' || p.status === 'held'
  const decide = async (action: 'approve' | 'reject') => {
    const r = await w5.decideProposal(p.id, { action, ...(note.trim() ? { note: note.trim() } : {}) })
    const parsed = r.ok ? ProposalDecideRes.safeParse(r.body) : null
    if (parsed?.success) store.current('proposal', parsed.data.proposal)
    if (r.ok) setNote('')
  }

  return (
    <div data-testid="inspector-proposal" className="flex flex-col gap-3.5">
      <div>
        <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">
          {[`${p.tier} 级`, proposalStatus(p.status), p.ts ? fmtTime(p.ts) : null].filter(Boolean).join(' · ')}
        </div>
        <h3 className="text-[15px] font-semibold leading-snug break-words">{p.problem || p.target}</h3>
        <div className="text-[11px] font-mono text-[var(--ink-tertiary)] mt-1 break-all">{p.target}</div>
      </div>
      {p.held ? (
        <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-warn)]/8 border border-[var(--status-warn)]/25 flex flex-col gap-2">
          <SectionLabel>挂起原因：我说的和我做的不一样</SectionLabel>
          <div className="flex flex-col gap-1 text-xs">
            <div className="text-[11px] font-medium text-[var(--ink-secondary)]">我说（{p.held.said.length}）</div>
            {p.held.said.map((s, i) => <div key={`s${i}`} className="leading-relaxed break-words">· {s}</div>)}
          </div>
          <div className="flex flex-col gap-1 text-xs pt-1 border-t border-[var(--border-subtle)]">
            <div className="text-[11px] font-medium text-[var(--ink-secondary)]">我做（{p.held.used.length}）</div>
            {p.held.used.map((s, i) => <div key={`u${i}`} className="leading-relaxed break-words">· {s}</div>)}
          </div>
        </div>
      ) : null}
      {p.hypothesis ? (
        <div>
          <SectionLabel>判断依据</SectionLabel>
          <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{p.hypothesis}</div>
        </div>
      ) : null}
      {p.change ? (
        <div>
          <SectionLabel>拟议改动</SectionLabel>
          <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{p.change}</div>
        </div>
      ) : null}
      {p.evidence.length > 0 ? (
        <div>
          <SectionLabel>出处依据 ({p.evidence.length})</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {p.evidence.map((ev) => (
              <span key={ev} className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] font-mono text-[11px] text-[var(--ink-secondary)]">{ev}</span>
            ))}
          </div>
        </div>
      ) : null}
      {canDecide ? (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
          <SectionLabel>由你表态</SectionLabel>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="可选备注（如放行或拒绝的理由）…"
            className="w-full px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button type="button" disabled={Boolean(busy)} onClick={() => void decide('approve')} className="ut-btn-primary px-3 py-1.5 text-xs font-medium">
              {busy ? '提交中…' : '批准放行'}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void decide('reject')} className="px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]">
              不要了
            </button>
          </div>
        </div>
      ) : null}
      <RefusalBanner op={refusal} />
    </div>
  )
}
