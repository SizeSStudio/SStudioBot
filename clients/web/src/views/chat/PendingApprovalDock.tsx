import { useEffect, useState } from 'react'
import type { Approval } from '../../../../../protocol/api/entities.ts'
import { ApprovalCard } from '../../components/ApprovalCard.tsx'
import { isInFlightDelivery } from '../../lib/approvals.ts'
import type { InspectorSelection } from '../../lib/workbench.ts'

export function PendingApprovalDock({
  approvals,
  onSelect,
  onDismissDelivery,
}: {
  approvals: Approval[]
  onSelect: (sel: InspectorSelection) => void
  onDismissDelivery: (approval: Approval) => void
}) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (approvals.length === 0 && open) setOpen(false)
  }, [approvals.length, open])

  if (approvals.length === 0) return null

  const hasFail = approvals.some(
    (a) => a.status === 'approved' && a.kind === 'send' && (a.delivery?.status === 'failed' || a.delivery?.status === 'unrouted'),
  )
  const hasUnknown = approvals.some(
    (a) => a.status === 'approved' && a.kind === 'send' && a.delivery?.status === 'unknown',
  )
  const hasPending = approvals.some((a) => a.status === 'pending')
  const onlyInFlight = approvals.every((a) => isInFlightDelivery(a))
  const n = approvals.length
  const dockTitle = hasFail
    ? (hasPending ? `等你点头 · 含外发异常（${n}）` : `外发失败待处理（${n}）`)
    : hasUnknown
      ? (hasPending ? `等你点头 · 含外发异常（${n}）` : `外发回执待核实（${n}）`)
      : onlyInFlight
        ? `正在对外发送（${n}）`
        : `等你点头（${n}）`
  const dockTone = hasFail
    ? {
        box: 'border-[var(--status-danger)]/35 bg-[var(--status-danger-bg)]/85',
        dot: 'bg-[var(--status-danger)]',
        sep: 'border-[var(--status-danger)]/20',
        btn: open ? '收起' : '立即处理',
      }
    : onlyInFlight
      ? {
          box: 'border-[var(--accent)]/30 bg-[var(--accent-soft)]/70',
          dot: 'bg-[var(--accent)] animate-pulse',
          sep: 'border-[var(--accent)]/20',
          btn: open ? '收起' : '查看进度',
        }
      : {
          box: 'border-[var(--status-warn)]/30 bg-[var(--status-pending-bg)]/75',
          dot: 'bg-[var(--status-warn)]',
          sep: 'border-[var(--status-warn)]/20',
          btn: open ? '收起' : '就地处理',
        }

  return (
    <div
      data-testid="chat-pending-approval-dock"
      className={`mx-5 mt-2.5 shrink-0 rounded-[var(--r-card)] border overflow-hidden ${dockTone.box}`}
    >
      <div className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${dockTone.dot}`} />
          <span className="font-medium text-[var(--ink-primary)] shrink-0">{dockTitle}</span>
          <span className="text-[var(--ink-secondary)] truncate">
            {approvals[0]!.title || '待确认事项'}
          </span>
        </div>
        <button
          type="button"
          data-testid="toggle-approval-dock"
          onClick={() => setOpen((v) => !v)}
          className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium shrink-0"
        >
          {dockTone.btn}
        </button>
      </div>
      {open ? (
        <div className={`px-3 pb-3 pt-1 max-h-[340px] overflow-y-auto flex flex-col gap-2 border-t ${dockTone.sep} bg-[var(--bg-canvas)]/95`}>
          {approvals.slice(0, 3).map((a) => (
            <ApprovalCard
              key={a.id}
              approval={a}
              compact
              onInspect={() => onSelect({ kind: 'approval', id: a.id })}
              onDismissDelivery={() => onDismissDelivery(a)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
