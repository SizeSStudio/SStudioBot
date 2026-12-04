import { ModalSheet } from '../../../components/ui.tsx'
import type { PendingModelAck } from './helpers.ts'

export function WidenAckModal({
  pendingAck,
  saving,
  onClose,
  onConfirm,
}: {
  pendingAck: PendingModelAck | null
  saving: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <ModalSheet
      open={pendingAck !== null}
      title="需要二次确认"
      subtitle="主节点安全闸门要求你确认本次引擎切换或配置放宽"
      width="500px"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <ul className="list-disc pl-5 text-xs font-mono text-[var(--ink-primary)] space-y-1">
          {(pendingAck?.keys ?? []).map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <button type="button" onClick={onClose} className="ut-btn-ghost px-3 py-1.5 text-xs">
            取消
          </button>
          <button
            type="button"
            data-testid="widen-ack-confirm"
            disabled={saving}
            onClick={onConfirm}
            className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
          >
            {saving ? '保存中…' : '确认并保存'}
          </button>
        </div>
      </div>
    </ModalSheet>
  )
}
