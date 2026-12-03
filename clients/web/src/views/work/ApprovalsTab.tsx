import { useRef, useState } from 'react'
import type { Approval } from '../../../../../protocol/api/entities.ts'
import type { Rec } from '../../../../shared/src/store/store.ts'
import { ApprovalCard } from '../../components/ApprovalCard.tsx'
import { useFlipList } from '../../lib/motion.ts'
import type { InspectorSelection } from '../../lib/workbench.ts'

export function ApprovalsTab({
  pendingApprovals,
  historyApprovals,
  dismissStorageWarning,
  onDismissDelivery,
  onSelect,
}: {
  pendingApprovals: Rec<'approval'>[]
  historyApprovals: Rec<'approval'>[]
  dismissStorageWarning: string | null
  onDismissDelivery: (approval: Approval) => void
  onSelect: (sel: InspectorSelection) => void
}) {
  const [showHistoryApprovals, setShowHistoryApprovals] = useState(false)
  // Approve/reject removes a card: the rest glide up instead of snapping; new ones fade in.
  const approvalListRef = useRef<HTMLDivElement>(null)
  useFlipList(approvalListRef, pendingApprovals.map((r) => r.data.id).join('|'))

  return (
    <>
      <div className="flex items-center justify-between">
        <div className="text-xs font-medium text-[var(--ink-secondary)]">
          待处理审批（{pendingApprovals.length}）
        </div>
        {historyApprovals.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowHistoryApprovals((v) => !v)}
            className="text-xs text-[var(--accent)] hover:underline"
          >
            {showHistoryApprovals ? '隐藏历史记录' : `查看已处理记录（${historyApprovals.length}）`}
          </button>
        ) : null}
      </div>
      {dismissStorageWarning ? (
        <div className="px-3 py-2 rounded-[var(--r-inset)] border border-[var(--status-warn)]/30 bg-[var(--status-pending-bg)] text-xs text-[var(--status-warn)]">
          {dismissStorageWarning}
        </div>
      ) : null}
      {pendingApprovals.length === 0 ? (
        <div className="ut-card p-8 text-center">
          <div className="text-sm font-medium text-[var(--ink-primary)]">眼下没有等你点头的审批</div>
          <div className="text-xs text-[var(--ink-tertiary)] mt-1">
            涉及对外发消息、节点授权或方案改动时，审批卡会自动出现在这里和对话流里。
          </div>
        </div>
      ) : (
        // Same gap as the parent column, so the wrapper is layout-neutral; it scopes the FLIP.
        <div ref={approvalListRef} className="flex flex-col gap-4">
          {pendingApprovals.map((r) => (
            <div key={r.data.id} data-flip-key={r.data.id}>
              <ApprovalCard
                approval={r.data}
                onInspect={() => onSelect({ kind: 'approval', id: r.data.id })}
                onDismissDelivery={() => onDismissDelivery(r.data)}
              />
            </div>
          ))}
        </div>
      )}

      {showHistoryApprovals && historyApprovals.length > 0 ? (
        <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col gap-3">
          <div className="text-xs font-medium text-[var(--ink-tertiary)]">已处理审批</div>
          {historyApprovals.slice(0, 20).map((r) => (
            <ApprovalCard
              key={r.data.id}
              approval={r.data}
              compact
              onInspect={() => onSelect({ kind: 'approval', id: r.data.id })}
            />
          ))}
        </div>
      ) : null}
    </>
  )
}
