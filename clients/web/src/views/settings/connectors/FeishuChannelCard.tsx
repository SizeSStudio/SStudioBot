import { SettingsRow, StatusPill } from '../../../components/ui.tsx'
import type { FeishuStatusRes } from './helpers.ts'

export function FeishuChannelCard({
  feishuStatus,
  feishuHealthOk,
  hasAppId,
  hasAppSecret,
  feishuListening,
  feishuGroupCount,
  feishuSetupOpen,
  feishuMsg,
  feishuErr,
  syncBusy,
  syncAckKeys,
  onCancelSyncAck,
  onSyncLark,
  onOpenSetup,
  onOpenGroups,
  observerBusy,
  observerMsg,
  observerErr,
  onConfirmObserver,
}: {
  feishuStatus: FeishuStatusRes | null
  feishuHealthOk: boolean
  hasAppId: boolean
  hasAppSecret: boolean
  feishuListening: number
  feishuGroupCount: number
  feishuSetupOpen: boolean
  feishuMsg: string | null
  feishuErr: string | null
  syncBusy: boolean
  syncAckKeys: string[] | null
  onCancelSyncAck: () => void
  onSyncLark: (ack?: string[]) => void
  onOpenSetup: (tab: 'reuse' | 'qr' | 'manual') => void
  onOpenGroups: () => void
  observerBusy: boolean
  observerMsg: string | null
  observerErr: string | null
  onConfirmObserver: (defaultAct: 'always' | 'when_mentioned') => void
}) {
  return (
    <SettingsRow
      icon="plug"
      title="飞书（Feishu / Lark）"
      badge={
        <div className="flex items-center gap-1.5 flex-wrap">
          <StatusPill tone="accent">渠道插件</StatusPill>
          <StatusPill
            tone={feishuStatus?.bot_connected || feishuHealthOk ? 'ok' : hasAppId && hasAppSecret ? 'ok' : 'neutral'}
            dot
          >
            {feishuStatus?.bot_connected || feishuHealthOk
              ? 'Bot 已连通'
              : hasAppId && hasAppSecret
                ? '已配凭据'
                : '未启用'}
          </StatusPill>
          {feishuStatus ? (
            <StatusPill tone={feishuStatus.lark_user_ready ? 'ok' : 'warn'} dot>
              {feishuStatus.lark_user_ready
                ? '个人身份已授权'
                : feishuStatus.lark_cli_installed
                  ? '个人身份待登录'
                  : '未检测到 lark-cli'}
            </StatusPill>
          ) : null}
        </div>
      }
      description={
        <span>
          双轨接入：<strong>Bot 身份</strong>走飞书官方 Node SDK（支持一键扫码建应用）；<strong>个人身份</strong>走主节点 <code className="font-mono">lark-cli</code>（观察群 / 飞书邮箱只读）· 监听 {feishuListening} / {feishuGroupCount} 个群
        </span>
      }
      control={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="configure-feishu-btn"
            onClick={() =>
              onOpenSetup(feishuStatus?.lark_user_ready && !feishuStatus.app_configured ? 'reuse' : 'qr')
            }
            className="ut-btn-primary px-2.5 py-1.5 text-xs font-medium"
          >
            接入与配置
          </button>
          <button
            type="button"
            data-testid="manage-feishu-groups"
            onClick={onOpenGroups}
            className="ut-btn-sec px-2.5 py-1.5 text-xs"
          >
            群策略 ({feishuGroupCount})
          </button>
        </div>
      }
    >
      {feishuStatus?.lark_user_ready ? (
        <div
          data-testid="feishu-lark-detected-card"
          className="rounded-[var(--r-inset)] border border-[var(--accent)]/30 bg-[var(--accent-soft)]/35 p-3.5 flex flex-col gap-2.5"
        >
          <div className="flex items-start justify-between gap-2.5 flex-wrap">
            <div className="min-w-0 flex flex-col gap-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-semibold text-[var(--ink-primary)]">
                  已自动识别本机 lark-cli 登录
                </span>
                <StatusPill tone="ok" dot>个人身份已就绪</StatusPill>
                <StatusPill tone={feishuStatus.bot_connected || feishuStatus.lark_bot_ready ? 'ok' : 'warn'} dot>
                  Bot {feishuStatus.bot_connected ? '已连通' : feishuStatus.lark_bot_ready ? '应用已就绪' : '待补 App Secret'}
                </StatusPill>
                {feishuStatus.lark_reused_host_home ? (
                  <StatusPill tone="accent">已复用 ~/.lark-cli</StatusPill>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--ink-secondary)]">
                {feishuStatus.lark_user_name ? <span>用户：{feishuStatus.lark_user_name}</span> : null}
                {feishuStatus.lark_open_id ? (
                  <span className="font-mono">open_id: {feishuStatus.lark_open_id}</span>
                ) : null}
                {feishuStatus.lark_app_id_masked ? (
                  <span className="font-mono">App ID: {feishuStatus.lark_app_id_masked}</span>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              <button
                type="button"
                data-testid="feishu-sync-lark-btn"
                disabled={syncBusy}
                onClick={() => onSyncLark()}
                className="ut-btn-primary px-3 py-1.5 text-xs font-medium"
              >
                {syncBusy ? '同步中…' : '一键同步本机飞书身份'}
              </button>
              {!feishuStatus.app_configured ? (
                <button
                  type="button"
                  onClick={() => onOpenSetup('manual')}
                  className="ut-btn-sec px-2.5 py-1.5 text-xs"
                >
                  补充 App Secret
                </button>
              ) : null}
            </div>
          </div>

          {!feishuStatus.app_configured ? (
            <p className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
              {feishuStatus.lark_hint ||
                '飞书邮箱、只读群分拣与个人身份工具已经可以直接使用；如需启用飞书机器人长连接实时收发消息，点「一键同步本机飞书身份」后再切到「手动填入凭据」仅补充一次 App Secret 即可，无需再扫码创建第二个飞书应用。'}
            </p>
          ) : null}

          {syncAckKeys?.length && !feishuSetupOpen ? (
            <div className="p-2.5 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex flex-col gap-2">
              <div className="text-[11.5px] text-[var(--ink-primary)]">
                绑定你的飞书 open_id 属于放宽认人边界，请确认后同步：
              </div>
              <div className="font-mono text-[11px] text-[var(--ink-secondary)]">{syncAckKeys.join(', ')}</div>
              <div className="flex justify-end gap-1.5">
                <button type="button" onClick={onCancelSyncAck} className="ut-btn-ghost px-2.5 py-1 text-xs">
                  取消
                </button>
                <button
                  type="button"
                  data-testid="feishu-sync-ack-confirm"
                  disabled={syncBusy}
                  onClick={() => onSyncLark(syncAckKeys)}
                  className="ut-btn-primary px-3 py-1 text-xs font-medium"
                >
                  确认并同步
                </button>
              </div>
            </div>
          ) : null}

          {!feishuSetupOpen && feishuMsg ? (
            <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] text-xs text-[var(--status-ok)]">
              {feishuMsg}
            </div>
          ) : null}
          {!feishuSetupOpen && feishuErr ? (
            <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
              {feishuErr}
            </div>
          ) : null}
        </div>
      ) : null}

      {feishuStatus && (feishuStatus.groups || feishuStatus.lark_user_ready) ? (
        <div
          data-testid="feishu-observer-card"
          className={`rounded-[var(--r-inset)] border p-3.5 flex flex-col gap-2.5 ${
            feishuStatus.groups?.reviewed
              ? 'border-[var(--status-ok)]/30 bg-[var(--status-online-bg)]/50'
              : 'border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)]'
          }`}
        >
          <div className="flex items-start justify-between gap-2.5 flex-wrap">
            <div className="min-w-0 flex flex-col gap-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-semibold text-[var(--ink-primary)]">
                  飞书群与私聊自动观察
                </span>
                {feishuStatus.groups?.reviewed ? (
                  <StatusPill tone="ok" dot>
                    监听中（默认：{feishuStatus.groups.default_act === 'when_mentioned' ? '只看 @我' : '全部'} · 已同步 {feishuStatus.groups.total} 个群，敏感词关闭 {feishuStatus.groups.disabled} 个）
                  </StatusPill>
                ) : (
                  <StatusPill tone="warn" dot>
                    待确认开启（发现 {feishuStatus.groups?.total ?? 0} 个群）
                  </StatusPill>
                )}
              </div>
              <p className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
                {feishuStatus.groups?.reviewed
                  ? `当前按规则自动分拣新消息：全部入分拣 ${feishuStatus.groups.always} 个 · 仅摘要 ${feishuStatus.groups.digest} 个 · 敏感词关闭 ${feishuStatus.groups.disabled} 个；可随时点上方「群策略」按群细调。`
                  : feishuStatus.groups && feishuStatus.groups.total > 0
                    ? `按默认规则：全部入分拣 ${feishuStatus.groups.always} 个 · 外部/免打扰仅摘要 ${feishuStatus.groups.digest} 个 · 敏感词自动关闭 ${feishuStatus.groups.disabled} 个（仅从确认后开始监听新消息，不回填历史）。`
                    : '正在同步你的飞书群列表，确认后立即开始监听新消息（仅监听确认后的新消息，不回填历史）。'}
              </p>
            </div>
            {!feishuStatus.groups?.reviewed && feishuStatus.lark_user_ready ? (
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                <button
                  type="button"
                  data-testid="connectors-feishu-review-always"
                  disabled={observerBusy}
                  onClick={() => onConfirmObserver('always')}
                  className="ut-btn-primary px-3 py-1.5 text-xs font-medium"
                >
                  {observerBusy ? '开启中…' : '按默认规则开始监听'}
                </button>
                <button
                  type="button"
                  data-testid="connectors-feishu-review-mention"
                  disabled={observerBusy}
                  onClick={() => onConfirmObserver('when_mentioned')}
                  className="ut-btn-sec px-2.5 py-1.5 text-xs"
                >
                  先只看 @我
                </button>
              </div>
            ) : null}
          </div>
          {observerMsg ? (
            <div className="px-3 py-1.5 rounded-[var(--r-micro)] bg-[var(--status-online-bg)] text-xs text-[var(--status-ok)]">
              {observerMsg}
            </div>
          ) : null}
          {observerErr ? (
            <div className="px-3 py-1.5 rounded-[var(--r-micro)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
              {observerErr}
            </div>
          ) : null}
        </div>
      ) : null}
    </SettingsRow>
  )
}
