import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormFieldError, FormPayload } from '../../../../../protocol/api/config-form.ts'
import type { FeishuSyncLarkRes } from '../../../../../protocol/api/itself.ts'
import {
  ModalSheet,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  StatusPill,
} from '../../components/ui.tsx'
import { conn, reviewFeishuGroups, w5, writes } from '../../conn/client.ts'
import { Icon } from '../../lib/icons.tsx'
import { useHubGet } from '../../lib/workbench.ts'
import { FeishuChannelCard } from './connectors/FeishuChannelCard.tsx'
import { FeishuSetupModal } from './connectors/FeishuSetupModal.tsx'
import { GroupPolicySheet } from './connectors/GroupPolicySheet.tsx'
import {
  newClientOpId,
  type ConfigRefusedData,
  type FeishuStatusRes,
  type GroupsData,
  type OverviewData,
  type PendingConnectorAck,
  type SecretsData,
  type SourcesData,
} from './connectors/helpers.ts'
import { McpRegistrySection } from './connectors/McpRegistrySection.tsx'
import { SourcesSection } from './connectors/SourcesSection.tsx'

export function ConnectorsPane({
  onJumpSecret,
  onJumpConfig,
}: {
  onJumpSecret: (secretName: string) => void
  onJumpConfig: (file: string) => void
}) {
  const { data: sourcesRes, reload: reloadSources } = useHubGet<SourcesData>('/api/v1/sources')
  const { data: groupsRes, reload: reloadGroups } = useHubGet<GroupsData>('/api/v1/groups')
  const { data: ovRes, reload: reloadOv } = useHubGet<OverviewData>('/api/v1/overview')
  const { data: secretsRes, reload: reloadSecrets } = useHubGet<SecretsData>('/api/v1/secrets')
  const { data: sourcesForm, reload: reloadSourcesForm } = useHubGet<FormPayload>('/api/v1/config/sources.yaml/form')
  const { data: channelsForm, reload: reloadChannelsForm } = useHubGet<FormPayload>('/api/v1/config/channels.yaml/form')
  const { data: mcpForm, reload: reloadMcpForm } = useHubGet<FormPayload>('/api/v1/config/mcp.yaml/form')
  const { data: feishuStatus, reload: reloadFeishuStatus } = useHubGet<FeishuStatusRes>('/api/v1/connectors/feishu/status')

  const [groupSheetChannel, setGroupSheetChannel] = useState<string | null>(null)
  const [groupQuery, setGroupQuery] = useState('')
  const [feishuSetupOpen, setFeishuSetupOpen] = useState(false)
  const [feishuSetupTab, setFeishuSetupTab] = useState<'reuse' | 'qr' | 'manual'>('qr')
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncAckKeys, setSyncAckKeys] = useState<string[] | null>(null)
  const [syncRes, setSyncRes] = useState<FeishuSyncLarkRes | null>(null)
  const [observerBusy, setObserverBusy] = useState(false)
  const [observerMsg, setObserverMsg] = useState<string | null>(null)
  const [observerErr, setObserverErr] = useState<string | null>(null)
  const [feishuMsg, setFeishuMsg] = useState<string | null>(null)
  const [feishuErr, setFeishuErr] = useState<string | null>(null)

  // Structured sources.yaml FormFieldRenderer state
  const [sourcesDraft, setSourcesDraft] = useState<unknown>(null)
  const [sourcesErrors, setSourcesErrors] = useState<FormFieldError[]>([])
  const [sourcesSaveMsg, setSourcesSaveMsg] = useState<string | null>(null)
  const [wizardSignal, setWizardSignal] = useState(0)
  const [srcBusy, setSrcBusy] = useState(false)
  const [srcErr, setSrcErr] = useState<string | null>(null)
  const [pendingAck, setPendingAck] = useState<PendingConnectorAck | null>(null)
  const sourcesFormSectionRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (sourcesForm) {
      setSourcesDraft(sourcesForm.values)
      setSourcesErrors([])
    }
  }, [sourcesForm])

  const sources = sourcesRes?.sources ?? []
  const groups = groupsRes?.groups ?? []
  const feishuGroups = useMemo(() => groups.filter((g) => g.channel === 'feishu'), [groups])
  const feishuListening = useMemo(() => feishuGroups.filter((g) => g.mode !== 'off').length, [feishuGroups])
  const feishuHealth = useMemo(() => (ovRes?.health ?? []).find((h) => /feishu|lark/i.test(h.name)), [ovRes])
  const wechatGroups = useMemo(() => groups.filter((g) => g.channel === 'wechat'), [groups])
  const wechatHealth = useMemo(() => (ovRes?.health ?? []).find((h) => /wechat|wx/i.test(h.name)), [ovRes])

  const hasAppId = feishuStatus?.app_configured ?? (secretsRes?.secrets.find((s) => s.name === 'FEISHU_APP_ID')?.set === true)
  const hasAppSecret = feishuStatus?.app_configured ?? (secretsRes?.secrets.find((s) => s.name === 'FEISHU_APP_SECRET')?.set === true)

  const sourcesFormVal = (sourcesForm?.values && typeof sourcesForm.values === 'object' ? sourcesForm.values : {}) as {
    feishu?: { dm?: boolean }
    sources?: Record<string, unknown>[]
  }
  const channelsFormVal = (channelsForm?.values && typeof channelsForm.values === 'object' ? channelsForm.values : {}) as {
    feishu?: { mode?: 'live' | 'shadow'; admin_chat?: string; workbench_chat?: string }
  }
  const feishuDmOn = sourcesFormVal.feishu?.dm === true
  const feishuMode: 'live' | 'shadow' =
    feishuStatus?.mode === 'shadow'
      ? 'shadow'
      : feishuStatus?.mode === 'live'
        ? 'live'
        : channelsFormVal.feishu?.mode === 'shadow'
          ? 'shadow'
          : 'live'

  const missingSecretsCount = useMemo(
    () => sources.reduce((acc, s) => acc + s.missing.length, 0),
    [sources],
  )

  const reloadFeishu = () => {
    reloadSecrets()
    reloadOv()
    reloadFeishuStatus()
  }

  const syncLarkIdentity = async (ack?: string[]) => {
    setSyncBusy(true)
    setFeishuErr(null)
    setFeishuMsg(null)
    try {
      const res = await conn.request('POST', '/api/v1/connectors/feishu/sync-lark', {
        body: ack?.length ? { ack } : {},
        client_op_id: newClientOpId(),
      })
      if (res.status === 200) {
        const body = res.body as FeishuSyncLarkRes
        setSyncAckKeys(null)
        setSyncRes(body)
        setFeishuMsg(
          body.needs_app_secret
            ? '已同步本机飞书个人身份与 App ID；飞书邮箱与只读群已可直接使用。如需开启机器人长连接，切到「手动填入凭据」仅补充一次 App Secret 即可。'
            : '已同步本机飞书个人身份与应用凭据，飞书通道已就绪。',
        )
        reloadFeishu()
      } else if (res.status === 409) {
        const body = res.body as ConfigRefusedData | undefined
        if (body?.need_ack?.length) setSyncAckKeys(body.need_ack)
        else setFeishuErr(body?.error || '同步本机飞书身份需要确认（409）')
      } else if (res.status === 404 || res.status === 405) {
        setFeishuErr('当前主节点版本尚未支持一键同步 lark-cli 接口，请先升级主节点或手动填入凭据。')
      } else {
        setFeishuErr((res.body as { error?: string } | null)?.error || `同步本机飞书身份失败（HTTP ${res.status}）`)
      }
    } catch (e) {
      setFeishuErr(e instanceof Error ? e.message : '同步本机飞书身份失败')
    } finally {
      setSyncBusy(false)
    }
  }

  const confirmFeishuObserver = async (defaultAct: 'always' | 'when_mentioned') => {
    if (observerBusy) return
    setObserverBusy(true)
    setObserverErr(null)
    setObserverMsg(null)
    const r = await reviewFeishuGroups(defaultAct)
    setObserverBusy(false)
    if (!r.ok) {
      setObserverErr(r.error)
      return
    }
    setObserverMsg(
      defaultAct === 'always'
        ? '已开启飞书群与私聊自动观察（默认全部入分拣，仅监听确认后的新消息）'
        : '已开启飞书群与私聊自动观察（先只看 @我，仅监听确认后的新消息）',
    )
    reloadFeishuStatus()
    reloadGroups()
  }

  const saveConfigWithAck = async (file: string, values: unknown, hash: string, ack?: string[]) => {
    const r = await w5.saveConfigForm(file, values, hash, ack)
    const targetKey = `config:${file}`
    if (r.ok) {
      const stale = writes.refusal(targetKey)
      if (stale) writes.dismiss(stale.id)
      setPendingAck(null)
      reloadSources(); reloadSourcesForm(); reloadChannelsForm(); reloadOv(); reloadFeishuStatus()
      return { ok: true as const }
    }
    const body = r.body as ConfigRefusedData | undefined
    if (body?.need_ack?.length) {
      const stale = writes.refusal(targetKey)
      if (stale) writes.dismiss(stale.id)
      setPendingAck({ file, keys: body.need_ack, values, hash })
      return { ok: false as const, ack: true }
    }
    return {
      ok: false as const,
      error: body?.errors?.[0]?.message || body?.error || r.error,
      errors: body?.errors ?? [],
    }
  }

  const toggleFeishuDm = async (next: boolean) => {
    if (!sourcesForm) return
    const nextVal = { ...sourcesFormVal, feishu: { ...(sourcesFormVal.feishu ?? {}), dm: next } }
    const res = await saveConfigWithAck('sources.yaml', nextVal, sourcesForm.hash)
    if (!res.ok && res.error) setFeishuErr(res.error)
  }

  const switchFeishuMode = async (mode: 'live' | 'shadow') => {
    if (!channelsForm) return
    const nextVal = { ...channelsFormVal, feishu: { ...(channelsFormVal.feishu ?? {}), mode } }
    const res = await saveConfigWithAck('channels.yaml', nextVal, channelsForm.hash)
    if (!res.ok && res.error) setFeishuErr(res.error)
  }

  const openAddSource = () => {
    setSrcErr(null)
    setSourcesSaveMsg(null)
    setWizardSignal((n) => n + 1)
    sourcesFormSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const openEditSource = (id: string) => {
    const container = sourcesFormSectionRef.current
    if (!container) return
    for (const el of container.querySelectorAll<HTMLElement>('[data-entry-id]')) {
      if (el.dataset.entryId === id) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        return
      }
    }
    container.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const toggleSourceEnabled = async (id: string, enabled: boolean) => {
    if (!sourcesForm) return
    const list = (sourcesFormVal.sources ?? []).map((s) => (String(s.id ?? '') === id ? { ...s, enabled } : s))
    setSrcBusy(true)
    const res = await saveConfigWithAck('sources.yaml', { ...sourcesFormVal, sources: list }, sourcesForm.hash)
    setSrcBusy(false)
    if (!res.ok && res.error) setSrcErr(res.error)
  }

  const deleteSource = async (id: string) => {
    if (!sourcesForm) return
    const list = (sourcesFormVal.sources ?? []).filter((s) => String(s.id ?? '') !== id)
    setSrcBusy(true)
    const res = await saveConfigWithAck('sources.yaml', { ...sourcesFormVal, sources: list }, sourcesForm.hash)
    setSrcBusy(false)
    if (!res.ok && res.error) setSrcErr(res.error)
  }

  const saveSourcesDraft = async () => {
    if (!sourcesForm) return
    setSrcBusy(true)
    setSrcErr(null)
    setSourcesSaveMsg(null)
    setSourcesErrors([])
    const res = await saveConfigWithAck('sources.yaml', sourcesDraft, sourcesForm.hash)
    setSrcBusy(false)
    if (res.ok) {
      setSourcesErrors([])
      setSourcesSaveMsg('已保存信息源与观察规则配置（sources.yaml）')
    } else if (!('ack' in res && res.ack)) {
      const errs = 'errors' in res ? res.errors : undefined
      if (errs && errs.length > 0) setSourcesErrors(errs)
      if (res.error) setSrcErr(res.error)
    }
  }

  const resetSourcesDraft = () => {
    if (!sourcesForm) return
    setSourcesDraft(sourcesForm.values)
    setSourcesErrors([])
    setSrcErr(null)
    setSourcesSaveMsg(null)
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="接入源与通道插件"
        description="UnTread 保持渠道中立：主对话与审批由客户端独立承载；飞书、微信、飞书邮箱、Git 与自定义脚本均作为可插拔的「通道 / 信息源插件」按需接入。"
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                reloadSources()
                reloadGroups()
                reloadOv()
                reloadSecrets()
                reloadFeishuStatus()
                reloadMcpForm()
              }}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              <Icon name="refresh" size={12} />
              <span>刷新状态</span>
            </button>
            <button
              type="button"
              data-testid="add-source-btn"
              onClick={openAddSource}
              className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
            >
              <Icon name="plus" size={12} />
              <span>添加信息源</span>
            </button>
          </>
        }
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="ut-card p-3.5">
          <div className="text-[11px] text-[var(--ink-tertiary)]">已配置信息源</div>
          <div className="text-[20px] font-semibold ut-num mt-0.5">{sources.length}</div>
          <div className="text-[11px] text-[var(--ink-tertiary)]">启用 {sources.filter((s) => s.enabled).length} 个</div>
        </div>
        <div className="ut-card p-3.5">
          <div className="text-[11px] text-[var(--ink-tertiary)]">监听中群聊</div>
          <div className="text-[20px] font-semibold ut-num mt-0.5">{groups.filter((g) => g.mode !== 'off').length}</div>
          <div className="text-[11px] text-[var(--ink-tertiary)]">共发现 {groups.length} 个群</div>
        </div>
        <div className="ut-card p-3.5">
          <div className="text-[11px] text-[var(--ink-tertiary)]">飞书双轨状态</div>
          <div className="text-[15px] font-semibold mt-1">
            {feishuStatus
              ? (feishuStatus.bot_connected ? 'Bot 在线' : hasAppId ? '凭据就绪' : '待接入')
              : hasAppId && hasAppSecret ? 'SDK 凭据已备' : '待接入'}
          </div>
          <div className="text-[11px] text-[var(--ink-tertiary)]">
            {feishuStatus
              ? `个人身份：${feishuStatus.lark_user_ready ? '已授权' : feishuStatus.lark_cli_installed ? '待扫码登录' : '未装 lark-cli'}`
              : 'Bot: 官方 SDK · User: lark-cli'}
          </div>
        </div>
        <div className="ut-card p-3.5">
          <div className="text-[11px] text-[var(--ink-tertiary)]">密钥依赖检查</div>
          <div className={`text-[20px] font-semibold ut-num mt-0.5 ${missingSecretsCount > 0 ? 'text-[var(--status-warn)]' : 'text-[var(--status-ok)]'}`}>
            {missingSecretsCount === 0 ? '完备' : `缺 ${missingSecretsCount}`}
          </div>
          <div className="text-[11px] text-[var(--ink-tertiary)]">插件仅可访问声明密钥</div>
        </div>
      </div>

      {/* 1. Channel Plugins */}
      <SettingsSection
        title="对话通道插件（Channels）"
        description="通道负责把外部消息送入分拣并作为可选推送出口；所有以你名义对外的回复仍强制经过审批闸门。"
      >
        <FeishuChannelCard
          feishuStatus={feishuStatus}
          feishuHealthOk={Boolean(feishuHealth?.ok)}
          hasAppId={hasAppId}
          hasAppSecret={hasAppSecret}
          feishuListening={feishuListening}
          feishuGroupCount={feishuGroups.length}
          feishuSetupOpen={feishuSetupOpen}
          feishuMsg={feishuMsg}
          feishuErr={feishuErr}
          syncBusy={syncBusy}
          syncAckKeys={syncAckKeys}
          onCancelSyncAck={() => setSyncAckKeys(null)}
          onSyncLark={(ack) => void syncLarkIdentity(ack)}
          onOpenSetup={(tab) => {
            setFeishuErr(null)
            setFeishuMsg(null)
            setSyncAckKeys(null)
            setFeishuSetupTab(tab)
            setFeishuSetupOpen(true)
          }}
          onOpenGroups={() => {
            setGroupQuery('')
            setGroupSheetChannel('feishu')
          }}
          observerBusy={observerBusy}
          observerMsg={observerMsg}
          observerErr={observerErr}
          onConfirmObserver={(act) => void confirmFeishuObserver(act)}
        />

        <SettingsRow
          icon="plug"
          title="微信（WeChat 边缘节点插件）"
          badge={
            <div className="flex items-center gap-1.5">
              <StatusPill tone="neutral">可选渠道插件</StatusPill>
              <StatusPill tone={wechatHealth?.ok ? 'ok' : 'neutral'} dot>
                {wechatHealth?.ok ? '节点在线' : '未接入'}
              </StatusPill>
            </div>
          }
          description="通过独立边缘节点（wechat-reader / sender）按需接入；未安装时主对话与通知不受影响。"
          control={
            wechatGroups.length > 0 ? (
              <button
                type="button"
                onClick={() => { setGroupQuery(''); setGroupSheetChannel('wechat') }}
                className="ut-btn-sec px-2.5 py-1.5 text-xs"
              >
                群策略 ({wechatGroups.length})
              </button>
            ) : (
              <StatusPill tone="neutral">等待边缘节点</StatusPill>
            )
          }
        />
      </SettingsSection>

      {/* 1b. Unified MCP Tool Registry Entry (mcp.yaml) */}
      <McpRegistrySection mcpForm={mcpForm} onJumpConfig={onJumpConfig} />

      {/* 2 & 3. Read-only Information Source Plugins + Structured sources.yaml Editor */}
      <SourcesSection
        sources={sources}
        sourcesForm={sourcesForm}
        sourcesDraft={sourcesDraft}
        setSourcesDraft={setSourcesDraft}
        sourcesErrors={sourcesErrors}
        sourcesSaveMsg={sourcesSaveMsg}
        srcBusy={srcBusy}
        srcErr={srcErr}
        wizardSignal={wizardSignal}
        sectionRef={sourcesFormSectionRef}
        onJumpSecret={onJumpSecret}
        onJumpConfig={onJumpConfig}
        onReloadSources={reloadSources}
        onOpenAddSource={openAddSource}
        onOpenEditSource={openEditSource}
        onToggleSourceEnabled={(id, en) => void toggleSourceEnabled(id, en)}
        onDeleteSource={(id) => void deleteSource(id)}
        onSaveSourcesDraft={() => void saveSourcesDraft()}
        onResetSourcesDraft={resetSourcesDraft}
      />

      {/* Feishu Dual-Track Setup Drawer */}
      <FeishuSetupModal
        open={feishuSetupOpen}
        onClose={() => setFeishuSetupOpen(false)}
        feishuStatus={feishuStatus}
        feishuSetupTab={feishuSetupTab}
        onSelectTab={(t) => { setFeishuSetupTab(t); setFeishuErr(null) }}
        feishuMsg={feishuMsg}
        feishuErr={feishuErr}
        onSetFeedback={(msg, err) => { setFeishuMsg(msg); setFeishuErr(err) }}
        hasAppId={hasAppId}
        hasAppSecret={hasAppSecret}
        syncBusy={syncBusy}
        syncAckKeys={syncAckKeys}
        syncRes={syncRes}
        onCancelSyncAck={() => setSyncAckKeys(null)}
        onSyncLark={(ack) => void syncLarkIdentity(ack)}
        onReloadFeishu={reloadFeishu}
        feishuDmOn={feishuDmOn}
        onToggleFeishuDm={(v) => void toggleFeishuDm(v)}
        feishuMode={feishuMode}
        onSwitchFeishuMode={(m) => void switchFeishuMode(m)}
      />

      {/* Group Policy Drawer Sheet */}
      <GroupPolicySheet
        channel={groupSheetChannel}
        groups={groups}
        query={groupQuery}
        setQuery={setGroupQuery}
        onClose={() => setGroupSheetChannel(null)}
        onUpdated={reloadGroups}
      />

      {/* WidenAck Confirmation Modal */}
      <ModalSheet
        open={pendingAck !== null}
        title="确认放宽接入范围"
        subtitle="新增或修改信息源、开启飞书单聊分拣会扩大主节点读取范围，请二次确认"
        width="500px"
        onClose={() => setPendingAck(null)}
      >
        <div className="flex flex-col gap-4">
          <ul className="list-disc pl-5 text-xs text-[var(--ink-primary)] space-y-1">
            {(pendingAck?.keys ?? []).map((k) => <li key={k}>{k}</li>)}
          </ul>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setPendingAck(null)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                if (!pendingAck) return
                const targetFile = pendingAck.file
                void saveConfigWithAck(pendingAck.file, pendingAck.values, pendingAck.hash, pendingAck.keys).then((r) => {
                  const errs = !r.ok && 'errors' in r ? r.errors : undefined
                  if (r.ok && targetFile === 'sources.yaml') {
                    setSourcesErrors([])
                    setSrcErr(null)
                    setSourcesSaveMsg('已确认放宽并保存信息源配置（sources.yaml）')
                  } else if (errs && errs.length > 0) {
                    setSourcesErrors(errs)
                  }
                })
              }}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              确认放宽并保存
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  )
}
