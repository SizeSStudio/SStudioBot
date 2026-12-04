import type { FeishuConnectorStatusRes } from '../../../../../protocol/api/itself.ts'
import type { TracesRes } from '../../../../../protocol/api/traces.ts'
import type { LocalHubState } from '../../../../shared/src/bridge.ts'
import type { useConn } from '../../conn/client.ts'
import { Icon } from '../../lib/icons.tsx'

export function WorkRuntimeStrip({
  connState,
  localStatus,
  onlineNodesCount,
  totalNodesCount,
  localOnly = false,
  localKbOnline,
  feishuStatus,
  feishuEventCount,
  traceSummary,
  showTraces,
  onOpenTasksTab,
  onOpenFeishuEvents,
  onToggleTraces,
}: {
  connState: ReturnType<typeof useConn>
  localStatus: LocalHubState | null
  onlineNodesCount: number
  totalNodesCount: number
  localOnly?: boolean
  localKbOnline: boolean
  feishuStatus: FeishuConnectorStatusRes | null
  feishuEventCount: number
  traceSummary: TracesRes | null
  showTraces: boolean
  onOpenTasksTab: () => void
  onOpenFeishuEvents: () => void
  onToggleTraces: () => void
}) {
  const blocked = traceSummary?.blocked_count ?? 0
  const failed = traceSummary?.failed_count ?? 0
  const issues = blocked + failed
  const total = traceSummary?.counts.total ?? 0

  return (
    <div
      data-testid="work-runtime-strip"
      className="mt-3 flex items-center gap-2 flex-wrap text-xs"
    >
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]">
        <span className={`w-1.5 h-1.5 rounded-full ${connState.s === 'live' ? 'bg-[var(--status-ok)]' : 'bg-[var(--status-warn)] animate-pulse'}`} />
        <span className="font-medium text-[var(--ink-primary)]">
          {localStatus?.managedBy === 'launchd'
            ? 'Mac launchd 常驻后端'
            : localStatus?.state === 'running'
              ? '本机内置后端'
              : '主节点'}
        </span>
        {localStatus?.port ? <span className="font-mono text-xs text-[var(--ink-tertiary)]">:{localStatus.port}</span> : null}
      </span>
      <button
        type="button"
        onClick={onOpenTasksTab}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 text-[var(--ink-secondary)] transition-colors"
      >
        <Icon name="server" size={11} className={onlineNodesCount > 0 ? 'text-[var(--status-ok)]' : 'text-[var(--ink-tertiary)]'} />
        <span>{localOnly ? '本机执行器在线' : `节点 ${onlineNodesCount}/${totalNodesCount} 在线`}</span>
        {localKbOnline ? <span className="text-xs text-[var(--accent)]">· KB 已挂载</span> : null}
      </button>
      <button
        type="button"
        onClick={onOpenFeishuEvents}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 text-[var(--ink-secondary)] transition-colors"
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            feishuStatus?.lark_user_ready && feishuStatus.groups?.reviewed
              ? 'bg-[var(--status-ok)]'
              : feishuStatus?.lark_user_ready
                ? 'bg-[var(--status-warn)]'
                : 'bg-[var(--ink-tertiary)]'
          }`}
        />
        <span>
          {feishuStatus?.lark_user_ready
            ? feishuStatus.groups?.reviewed
              ? `飞书监听中（${feishuStatus.groups.total} 群）`
              : '飞书待确认监听'
            : '飞书未接入'}
        </span>
        {feishuEventCount > 0 ? (
          <span className="px-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-xs ut-num">
            {feishuEventCount}
          </span>
        ) : null}
      </button>
      <button
        type="button"
        data-testid="work-trace-pill"
        aria-pressed={showTraces}
        onClick={onToggleTraces}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition-colors ${
          showTraces
            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
            : issues > 0
              ? 'border-[var(--status-warn)]/40 bg-[var(--status-pending-bg)] text-[var(--status-warn)] font-medium hover:border-[var(--status-warn)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 text-[var(--ink-secondary)]'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            failed > 0
              ? 'bg-[var(--status-danger)]'
              : blocked > 0
                ? 'bg-[var(--status-warn)]'
                : 'bg-[var(--status-ok)]'
          }`}
        />
        <span>{issues > 0 ? `行为轨迹 · ${issues} 处异常` : '行为轨迹'}</span>
        {issues > 0 ? (
          <span className="px-1.5 rounded-full bg-[var(--status-warn)] text-white text-xs ut-num">
            {issues}
          </span>
        ) : total > 0 ? (
          <span className="text-xs text-[var(--ink-tertiary)] ut-num">{total}</span>
        ) : null}
      </button>
    </div>
  )
}
