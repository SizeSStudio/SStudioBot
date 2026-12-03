import { useMemo, useState } from 'react'
import {
  EmptyCard,
  ModalSheet,
  SegmentedControl,
  SettingsRow,
  StatusPill,
} from '../../../components/ui.tsx'
import { w5, writes } from '../../../conn/client.ts'
import { Icon } from '../../../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../../../lib/runtime.tsx'
import { GROUP_MODE_OPTS, type GroupItem } from './helpers.ts'

function GroupPolicyRow({
  group,
  onUpdated,
}: {
  group: GroupItem
  onUpdated: () => void
}) {
  const { busy, refusal } = useTarget(`group:${group.id}`)
  const [confirmMode, setConfirmMode] = useState<'off' | 'mention' | 'always' | null>(null)
  const currentMode = (group.mode === 'always' || group.mode === 'mention' ? group.mode : 'off') as
    | 'off'
    | 'mention'
    | 'always'

  const applyMode = async (mode: 'off' | 'mention' | 'always', ack = false) => {
    const r = await w5.setGroupMode(group.id, mode, ack)
    if (r.ok) {
      const stale = writes.refusal(`group:${group.id}`)
      if (stale) writes.dismiss(stale.id)
      setConfirmMode(null)
      onUpdated()
    } else if (r.status === 409) {
      const stale = writes.refusal(`group:${group.id}`)
      if (stale) writes.dismiss(stale.id)
      setConfirmMode(mode)
    }
  }

  return (
    <SettingsRow
      title={group.name}
      badge={
        <div className="flex items-center gap-1.5">
          {group.external ? <StatusPill tone="warn">外部群</StatusPill> : null}
          {group.sensitive ? <StatusPill tone="danger">敏感词</StatusPill> : null}
        </div>
      }
      description={
        <span>
          通道 {group.channel}
          {group.last_msg_at ? ` · 最近消息 ${fmtTime(group.last_msg_at)}` : ' · 暂无近期消息'}
        </span>
      }
      control={
        <SegmentedControl
          size="xs"
          disabled={Boolean(busy)}
          value={currentMode}
          options={GROUP_MODE_OPTS}
          onChange={(m) => {
            if (m !== currentMode) void applyMode(m, false)
          }}
        />
      }
    >
      {confirmMode ? (
        <div className="p-3 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex items-center justify-between gap-3 text-xs">
          <span className="text-[var(--ink-primary)]">
            调高群监听级别属于<strong>放宽边界</strong>（群消息将送入分拣模型），确认放宽吗？
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={() => setConfirmMode(null)} className="ut-btn-ghost px-2.5 py-1 text-xs">
              取消
            </button>
            <button
              type="button"
              onClick={() => void applyMode(confirmMode, true)}
              className="ut-btn-primary px-3 py-1 text-xs font-medium"
            >
              确认放宽
            </button>
          </div>
        </div>
      ) : null}
      <RefusalBanner op={refusal} />
    </SettingsRow>
  )
}

export function GroupPolicySheet({
  channel,
  groups,
  query,
  setQuery,
  onClose,
  onUpdated,
}: {
  channel: string | null
  groups: GroupItem[]
  query: string
  setQuery: (v: string) => void
  onClose: () => void
  onUpdated: () => void
}) {
  const sheetGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    return groups
      .filter((g) => !channel || g.channel === channel)
      .filter((g) => !q || g.name.toLowerCase().includes(q))
  }, [groups, channel, query])

  return (
    <ModalSheet
      open={channel !== null}
      title={channel === 'feishu' ? '飞书群监听策略' : '群聊监听策略'}
      subtitle="关闭：不读取 · 仅 @我：只在被 @ 时响应 · 全监听：消息进分拣账本（敏感词与外部群默认保护）"
      width="740px"
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50">
          <Icon name="search" size={14} className="text-[var(--ink-tertiary)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="按群名筛选…"
            className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          <span className="text-[11px] text-[var(--ink-tertiary)] ut-num">{sheetGroups.length} 个群</span>
        </div>

        {sheetGroups.length === 0 ? (
          <EmptyCard
            icon="plug"
            title="暂无匹配的群聊"
            description="主节点从对应通道拉取群列表后，会自动出现在这里供你逐群配置监听档位。"
          />
        ) : (
          <div className="ut-card divide-y divide-[var(--border-subtle)] overflow-hidden">
            {sheetGroups.map((g) => (
              <GroupPolicyRow key={g.id} group={g} onUpdated={onUpdated} />
            ))}
          </div>
        )}
      </div>
    </ModalSheet>
  )
}
