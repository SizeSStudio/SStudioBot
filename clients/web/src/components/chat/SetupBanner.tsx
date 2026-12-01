import { Icon, type IconName } from '../../lib/icons.tsx'

export type SetupIssueKind = 'missing_models' | 'missing_profile' | 'hub_drift'

export type SetupBannerProps = {
  /** Missing model endpoints or chat tier not bound. */
  missingModels?: boolean
  /** Saved local Keychain model profile label available for one-click restore. */
  savedModelLabel?: string | null
  /** Whether one-click model restore is currently in flight. */
  restoringModels?: boolean
  /** Error message if one-click model restore failed. */
  restoreError?: string | null
  /** WidenAck keys if saving restored models.yaml requires explicit confirmation. */
  restoreAckKeys?: string[] | null
  /** Owner name/identity not initialized in people.yaml. */
  missingProfile?: boolean
  /** Connected Hub SHA lags behind desktop client expectations. */
  hubDrift?: { currentSha: string; expectedSha?: string | null } | null
  onRestoreModels?: () => void
  onConfirmRestoreAck?: () => void
  onCancelRestoreAck?: () => void
  onConfigureModels?: () => void
  onConfigureProfile?: () => void
  onUpgradeHub?: () => void
  onDismiss?: (kind: SetupIssueKind) => void
}

type BannerSpec = {
  kind: SetupIssueKind
  tone: 'warn' | 'info'
  icon: IconName
  title: string
  detail: string
  ctaLabel: string
  onAction?: () => void
}

/**
 * Proactive top-of-chat onboarding & Hub drift banner (Cindy ConnectProviderBanner pattern).
 * Renders at most one highest-priority actionable notice (Models > Hub Drift > Profile).
 */
export function SetupBanner({
  missingModels = false,
  savedModelLabel = null,
  restoringModels = false,
  restoreError = null,
  restoreAckKeys = null,
  missingProfile = false,
  hubDrift = null,
  onRestoreModels,
  onConfirmRestoreAck,
  onCancelRestoreAck,
  onConfigureModels,
  onConfigureProfile,
  onUpgradeHub,
  onDismiss,
}: SetupBannerProps) {
  let spec: BannerSpec | null = null

  if (missingModels) {
    spec = {
      kind: 'missing_models',
      tone: 'warn',
      icon: 'cpu',
      title: '尚未配置对话模型供应商',
      detail: savedModelLabel
        ? `检测到本机已加密保存的模型档案（${savedModelLabel}），可直接一键恢复，无需重新填写。`
        : '添加一个供应商端点并选定 chat 档模型后，即可开始对话。',
      ctaLabel: '去配置模型',
      onAction: onConfigureModels,
    }
  } else if (hubDrift) {
    spec = {
      kind: 'hub_drift',
      tone: 'warn',
      icon: 'server',
      title: `主节点版本偏旧（${hubDrift.currentSha.slice(0, 7)}）`,
      detail: '部分新桌面端能力（如模型热重载与云端探测）需升级并重启主节点后生效。',
      ctaLabel: '升级主节点',
      onAction: onUpgradeHub,
    }
  } else if (missingProfile) {
    spec = {
      kind: 'missing_profile',
      tone: 'info',
      icon: 'self',
      title: '完善你的称呼与身份信息',
      detail: '在个人资料中登记称呼与账号 ID，便于主节点在多通道里认出你本人。',
      ctaLabel: '去填写资料',
      onAction: onConfigureProfile,
    }
  }

  if (!spec) return null

  const active = spec
  const surfaceCls =
    active.tone === 'warn'
      ? 'bg-[var(--status-pending-bg)] border-[var(--status-warn)]/30'
      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
  const iconCls = active.tone === 'warn' ? 'text-[var(--status-warn)]' : 'text-[var(--accent)]'
  const showRestore = active.kind === 'missing_models' && Boolean(onRestoreModels && savedModelLabel)

  return (
    <div
      data-testid={`setup-banner-${active.kind}`}
      className={`mx-5 mt-3 shrink-0 rounded-[var(--r-card)] border px-3.5 py-2.5 flex flex-col gap-2 text-xs ${surfaceCls}`}
    >
      <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap">
        <Icon name={active.icon} size={15} className={`${iconCls} shrink-0`} />
        <div className="min-w-0 flex-1">
          <span className="font-medium text-[var(--ink-primary)]">{active.title}</span>
          <span className="ml-2 text-[var(--ink-secondary)]">{active.detail}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {showRestore ? (
            <button
              type="button"
              data-testid="setup-banner-restore-models"
              disabled={restoringModels}
              onClick={onRestoreModels}
              className="ut-btn-primary px-3 py-1 text-[11.5px] font-medium shrink-0"
            >
              {restoringModels ? '正在恢复…' : '一键恢复上次模型配置'}
            </button>
          ) : null}
          {active.onAction ? (
            <button
              type="button"
              data-testid={`setup-banner-cta-${active.kind}`}
              onClick={active.onAction}
              className={
                showRestore
                  ? 'ut-btn-sec px-2.5 py-1 text-[11.5px] shrink-0'
                  : 'ut-btn-primary px-3 py-1 text-[11.5px] font-medium shrink-0'
              }
            >
              {active.ctaLabel}
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              aria-label="暂时关闭提示"
              onClick={() => onDismiss(active.kind)}
              className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] shrink-0"
            >
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>
      </div>

      {active.kind === 'missing_models' && restoreAckKeys?.length ? (
        <div className="pt-2 border-t border-[var(--status-warn)]/25 flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] text-[var(--ink-primary)]">
            主节点安全闸门需要确认新增端点：<span className="font-mono">{restoreAckKeys.join(', ')}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onCancelRestoreAck}
              className="ut-btn-ghost px-2 py-0.5 text-[11px]"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="setup-banner-restore-ack"
              disabled={restoringModels}
              onClick={onConfirmRestoreAck}
              className="ut-btn-primary px-2.5 py-0.5 text-[11px] font-medium"
            >
              {restoringModels ? '恢复中…' : '确认并恢复'}
            </button>
          </div>
        </div>
      ) : null}

      {active.kind === 'missing_models' && restoreError ? (
        <div className="text-[11px] text-[var(--status-danger)]">{restoreError}</div>
      ) : null}
    </div>
  )
}
