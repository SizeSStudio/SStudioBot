import { useState } from 'react'
import type { FeishuSyncLarkRes } from '../../../../../../protocol/api/itself.ts'
import { classifyLink } from '../../../../../shared/src/render/links.ts'
import { QrSvg } from '../../../components/QrSvg.tsx'
import {
  ModalSheet,
  SegmentedControl,
  SettingsRow,
  SettingsSection,
  StatusPill,
  Switch,
} from '../../../components/ui.tsx'
import { w5 } from '../../../conn/client.ts'
import { Icon } from '../../../lib/icons.tsx'
import { useLinkGate } from '../../../shell/LinkGate.tsx'
import type { FeishuStatusRes } from './helpers.ts'
import { useFeishuQr } from './useFeishuQr.ts'

export function FeishuSetupModal({
  open,
  onClose,
  feishuStatus,
  feishuSetupTab,
  onSelectTab,
  feishuMsg,
  feishuErr,
  onSetFeedback,
  hasAppId,
  hasAppSecret,
  syncBusy,
  syncAckKeys,
  syncRes,
  onCancelSyncAck,
  onSyncLark,
  onReloadFeishu,
  feishuDmOn,
  onToggleFeishuDm,
  feishuMode,
  onSwitchFeishuMode,
}: {
  open: boolean
  onClose: () => void
  feishuStatus: FeishuStatusRes | null
  feishuSetupTab: 'reuse' | 'qr' | 'manual'
  onSelectTab: (tab: 'reuse' | 'qr' | 'manual') => void
  feishuMsg: string | null
  feishuErr: string | null
  onSetFeedback: (msg: string | null, err: string | null) => void
  hasAppId: boolean
  hasAppSecret: boolean
  syncBusy: boolean
  syncAckKeys: string[] | null
  syncRes: FeishuSyncLarkRes | null
  onCancelSyncAck: () => void
  onSyncLark: (ack?: string[]) => void
  onReloadFeishu: () => void
  feishuDmOn: boolean
  onToggleFeishuDm: (next: boolean) => void
  feishuMode: 'live' | 'shadow'
  onSwitchFeishuMode: (mode: 'live' | 'shadow') => void
}) {
  const askLink = useLinkGate()
  const [appIdVal, setAppIdVal] = useState('')
  const [appSecretVal, setAppSecretVal] = useState('')
  const [feishuBusy, setFeishuBusy] = useState(false)

  const qr = useFeishuQr({
    open,
    onSuccess: (msg) => {
      onSetFeedback(msg, null)
      onReloadFeishu()
    },
    onError: (err) => onSetFeedback(null, err || null),
    onClearFeedback: () => onSetFeedback(null, null),
  })

  const saveFeishuCreds = async () => {
    const id = appIdVal.trim()
    const sec = appSecretVal.trim()
    if (!id && !sec) return
    setFeishuBusy(true)
    onSetFeedback(null, null)
    setAppIdVal('')
    setAppSecretVal('')
    if (id) {
      const r1 = await w5.setSecret('FEISHU_APP_ID', id)
      if (!r1.ok) {
        setFeishuBusy(false)
        onSetFeedback(null, `写入 FEISHU_APP_ID 失败：${r1.error}`)
        return
      }
    }
    if (sec) {
      const r2 = await w5.setSecret('FEISHU_APP_SECRET', sec)
      if (!r2.ok) {
        setFeishuBusy(false)
        onSetFeedback(null, `写入 FEISHU_APP_SECRET 失败：${r2.error}`)
        return
      }
    }
    setFeishuBusy(false)
    onSetFeedback('已安全写入飞书应用凭据，主节点已自动热重载长连接', null)
    onReloadFeishu()
  }

  return (
    <ModalSheet
      open={open}
      title="飞书通道插件 · 双轨接入配置"
      subtitle="支持桌面端直接扫码创建飞书 Bot 应用与主节点 lark-cli 授权，无需手动 SSH"
      width="660px"
      onClose={onClose}
    >
      <div className="flex flex-col gap-5">
        {feishuMsg ? (
          <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] text-xs text-[var(--status-ok)]">
            {feishuMsg}
          </div>
        ) : null}
        {feishuErr ? (
          <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
            {feishuErr}
          </div>
        ) : null}

        {feishuStatus?.lark_user_ready ? (
          <div
            data-testid="feishu-modal-lark-card"
            className="rounded-[var(--r-card)] border border-[var(--accent)]/35 bg-[var(--accent-soft)]/35 p-3.5 flex flex-col gap-2.5"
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
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--ink-secondary)]">
                  {feishuStatus.lark_user_name ? <span>用户：{feishuStatus.lark_user_name}</span> : null}
                  {feishuStatus.lark_open_id ? <span className="font-mono">open_id: {feishuStatus.lark_open_id}</span> : null}
                  {feishuStatus.lark_app_id_masked ? (
                    <span className="font-mono">App ID: {feishuStatus.lark_app_id_masked}</span>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                data-testid="feishu-modal-sync-lark-btn"
                disabled={syncBusy}
                onClick={() => onSyncLark()}
                className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
              >
                {syncBusy ? '同步中…' : '一键同步本机飞书身份'}
              </button>
            </div>

            {syncAckKeys?.length ? (
              <div className="p-2.5 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex flex-col gap-2">
                <div className="text-[11.5px] text-[var(--ink-primary)]">
                  绑定你的飞书 open_id 属于放宽认人边界，请二次确认：
                </div>
                <ul className="list-disc pl-4 font-mono text-[11px] text-[var(--ink-secondary)]">
                  {syncAckKeys.map((k) => <li key={k}>{k}</li>)}
                </ul>
                <div className="flex justify-end gap-1.5">
                  <button type="button" onClick={onCancelSyncAck} className="ut-btn-ghost px-2.5 py-1 text-xs">
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="feishu-modal-sync-ack-confirm"
                    disabled={syncBusy}
                    onClick={() => onSyncLark(syncAckKeys)}
                    className="ut-btn-primary px-3 py-1 text-xs font-medium"
                  >
                    确认并同步
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <SegmentedControl<'reuse' | 'qr' | 'manual'>
            value={feishuSetupTab}
            onChange={onSelectTab}
            options={
              feishuStatus?.lark_user_ready
                ? [
                    { value: 'reuse', label: '复用本机 lark-cli' },
                    { value: 'manual', label: '手动填入凭据' },
                    { value: 'qr', label: '扫码新建 / 重登' },
                  ]
                : [
                    { value: 'qr', label: '扫码一键接入 / lark-cli 授权' },
                    { value: 'manual', label: '手动填入凭据' },
                  ]
            }
          />
          {feishuStatus ? (
            <div className="flex items-center gap-1.5 text-[11px]">
              <StatusPill tone={feishuStatus.bot_connected ? 'ok' : hasAppId ? 'ok' : 'warn'} dot>
                Bot: {feishuStatus.bot_connected ? '已连' : hasAppId ? '凭据就绪' : '未配'}
              </StatusPill>
              <StatusPill tone={feishuStatus.lark_user_ready ? 'ok' : 'warn'} dot>
                User: {feishuStatus.lark_user_ready ? '已授权' : '未登录'}
              </StatusPill>
            </div>
          ) : null}
        </div>

        {feishuSetupTab === 'reuse' ? (
          <div
            data-testid="feishu-reuse-panel"
            className="p-4 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/35 flex flex-col gap-3.5 text-xs"
          >
            <div className="font-medium text-[var(--ink-primary)]">本机已有飞书登录，无需再扫码创建第二个应用</div>
            <p className="text-[var(--ink-secondary)] leading-relaxed">
              <strong>飞书邮箱、只读群分拣与个人身份工具已经可以直接使用</strong>。点击上方「一键同步本机飞书身份」会自动把你的个人 open_id 和 App ID 同步给主节点；若还想启用飞书机器人长连接实时收发消息，同步后只需切到「手动填入凭据」补充一次 <code className="font-mono">FEISHU_APP_SECRET</code> 即可，无需重扫创建第二个飞书应用。
            </p>
            {syncRes ? (
              <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap gap-3 text-[11px] text-[var(--ink-secondary)]">
                <span>App ID：{syncRes.app_id_masked ?? '未同步'}</span>
                <span>open_id：{syncRes.open_id ?? '未同步'}</span>
                <span>App Secret：{syncRes.needs_app_secret ? '待补充' : '已就绪'}</span>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => onSyncLark()}
                className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
              >
                {syncBusy ? '同步中…' : '一键同步本机飞书身份'}
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('manual')}
                className="ut-btn-sec px-3 py-1.5 text-xs"
              >
                去「手动填入凭据」补充 App Secret
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('qr')}
                className="ut-btn-ghost px-2.5 py-1.5 text-xs text-[var(--ink-tertiary)]"
              >
                仍要扫码新建应用
              </button>
            </div>
          </div>
        ) : feishuSetupTab === 'qr' ? (
          <div
            data-testid="feishu-qr-panel"
            className="p-4 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/35 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <SegmentedControl<'app-register' | 'lark-login'>
                size="xs"
                value={qr.qrMode}
                onChange={qr.changeMode}
                options={[
                  { value: 'app-register', label: '1. 扫码创建 Bot 应用' },
                  { value: 'lark-login', label: '2. 个人身份 lark-cli 登录' },
                ]}
              />
              <button
                type="button"
                data-testid="feishu-qr-start"
                disabled={qr.qrBusy}
                onClick={() => void qr.startQr(qr.qrMode)}
                className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
              >
                {qr.qrBusy ? '正在生成…' : qr.qrFlow ? '重新生成二维码' : '生成授权二维码'}
              </button>
            </div>

            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              {qr.qrMode === 'app-register'
                ? '使用飞书官方 OAuth Device-Code 注册个人机器人应用：用飞书手机端扫码确认后，凭据与你的 open_id 会直接安全写入主节点，不经过浏览器缓存。'
                : feishuStatus && !feishuStatus.lark_cli_installed
                  ? feishuStatus.lark_hint || '主节点未检测到 lark-cli，请先在主节点更新部署后重连，或点击右侧按钮检查。'
                  : '用于个人观察群与飞书邮箱只读授权；Token 仅保存在主节点隔离目录 $UT_HOME/lark 下并自动续期。'}
            </p>

            {qr.qrFlow ? (
              <div className="p-4 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col sm:flex-row items-center gap-5">
                <QrSvg value={qr.qrFlow.url} size={172} label="飞书授权二维码" />
                <div className="flex-1 min-w-0 flex flex-col gap-2 text-xs">
                  {qr.qrFlow.user_code ? (
                    <div>
                      <span className="text-[var(--ink-tertiary)]">授权码：</span>
                      <span className="font-mono font-semibold text-[14px] select-all text-[var(--ink-primary)]">
                        {qr.qrFlow.user_code}
                      </span>
                    </div>
                  ) : null}
                  <div className="text-[var(--ink-secondary)] ut-num">
                    {qr.qrPoll?.status === 'applied' ? (
                      <span className="text-[var(--status-ok)] font-medium">✓ 已写入主节点并生效</span>
                    ) : qr.qrPoll?.status === 'ready' ? (
                      <span className="text-[var(--status-ok)] font-medium">
                        ✓ 手机端已确认{qr.qrPoll.app_id_masked ? ` (${qr.qrPoll.app_id_masked})` : ''}，请点击下方确认写入主节点
                      </span>
                    ) : qr.qrPoll?.status === 'expired' || qr.qrSecondsLeft === 0 ? (
                      <span className="text-[var(--status-warn)]">二维码已过期，请点击重新生成</span>
                    ) : qr.qrPoll?.status === 'error' ? (
                      <span className="text-[var(--status-danger)]">{qr.qrPoll.error || '授权出错'}</span>
                    ) : (
                      <span>等待手机飞书扫码确认…（剩余 {qr.qrSecondsLeft}s）</span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => askLink(classifyLink(qr.qrFlow!.url), '飞书授权页')}
                      className="ut-btn-sec px-3 py-1.5 text-xs inline-flex items-center gap-1"
                    >
                      <Icon name="external" size={12} />
                      <span>在浏览器打开链接</span>
                    </button>
                    {qr.qrPoll?.status === 'ready' ? (
                      <button
                        type="button"
                        data-testid="feishu-qr-apply"
                        disabled={qr.qrBusy}
                        onClick={() => void qr.applyQr()}
                        className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                      >
                        {qr.qrBusy ? '写入中…' : '确认写入主节点'}
                      </button>
                    ) : null}
                  </div>

                  {qr.qrAckKeys?.length ? (
                    <div className="mt-1 p-2.5 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex flex-col gap-2">
                      <div className="text-[11.5px] text-[var(--ink-primary)]">
                        绑定你的飞书 open_id 属于放宽认人边界，请二次确认：
                      </div>
                      <ul className="list-disc pl-4 font-mono text-[11px] text-[var(--ink-secondary)]">
                        {qr.qrAckKeys.map((k) => <li key={k}>{k}</li>)}
                      </ul>
                      <div className="flex justify-end gap-1.5">
                        <button type="button" onClick={qr.clearQrAck} className="ut-btn-ghost px-2.5 py-1 text-xs">
                          取消
                        </button>
                        <button
                          type="button"
                          data-testid="feishu-qr-ack-confirm"
                          disabled={qr.qrBusy}
                          onClick={() => void qr.applyQr(qr.qrAckKeys!)}
                          className="ut-btn-primary px-3 py-1 text-xs font-medium"
                        >
                          确认并应用
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <SettingsSection
            title="1. Bot 身份（飞书官方 Node SDK 长连接）"
            description="用于接收 @bot 事件、发送审批卡片与流式回复。填入后直接写入主节点只写密钥库并自动热重载。"
          >
            <SettingsRow
              title="应用凭据状态"
              badge={
                <div className="flex gap-1.5">
                  <StatusPill tone={hasAppId ? 'ok' : 'warn'} dot>FEISHU_APP_ID {hasAppId ? '已设' : '未设'}</StatusPill>
                  <StatusPill tone={hasAppSecret ? 'ok' : 'warn'} dot>FEISHU_APP_SECRET {hasAppSecret ? '已设' : '未设'}</StatusPill>
                </div>
              }
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  autoComplete="off"
                  value={appIdVal}
                  onChange={(e) => setAppIdVal(e.target.value)}
                  placeholder="粘贴 FEISHU_APP_ID（cli_…）"
                  className="px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={appSecretVal}
                  onChange={(e) => setAppSecretVal(e.target.value)}
                  placeholder="粘贴 FEISHU_APP_SECRET"
                  className="px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  disabled={feishuBusy || (!appIdVal.trim() && !appSecretVal.trim())}
                  onClick={() => void saveFeishuCreds()}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  {feishuBusy ? '写入中…' : '保存飞书凭据'}
                </button>
              </div>
            </SettingsRow>
          </SettingsSection>
        )}

        <SettingsSection title="通道运行策略">
          <SettingsRow
            title="飞书单聊分拣（feishu.dm）"
            description="开启后，别人发给你的飞书单聊也会进入只读分拣并记账提醒（永不自动起草回复）。"
            control={<Switch checked={feishuDmOn} onChange={onToggleFeishuDm} label="飞书单聊分拣" />}
          />
          <SettingsRow
            title="通道运行模式（channels.yaml）"
            description="live 为正式收发；shadow 为影子模式（只读不连长连接、不对外发消息，适合测试实例）。"
            control={
              <SegmentedControl<'live' | 'shadow'>
                size="xs"
                value={feishuMode}
                onChange={onSwitchFeishuMode}
                options={[
                  { value: 'live', label: '正式 (live)' },
                  { value: 'shadow', label: '影子 (shadow)' },
                ]}
              />
            }
          />
        </SettingsSection>
      </div>
    </ModalSheet>
  )
}
