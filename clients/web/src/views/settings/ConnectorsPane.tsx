import { useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { FormPayload } from '../../../../../protocol/api/config-form.ts'
import type {
  ConfigRefused,
  FeishuConnectorStatusRes,
  FeishuSyncLarkRes,
  GroupsRes,
  OverviewRes,
  SecretsRes,
  SourcesRes,
} from '../../../../../protocol/api/itself.ts'
import { conn, reviewFeishuGroups, w5, writes } from '../../../../app/src/conn/client.ts'
import { classifyLink } from '../../../../app/src/render/links.ts'
import { QrSvg } from '../../components/QrSvg.tsx'
import {
  EmptyCard,
  ModalSheet,
  SegmentedControl,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  StatusPill,
  Switch,
} from '../../components/ui.tsx'
import { Icon, type IconName } from '../../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { useHubGet } from '../../lib/workbench.ts'
import { useLinkGate } from '../../shell/LinkGate.tsx'

type SourcesData = z.infer<typeof SourcesRes>
type GroupsData = z.infer<typeof GroupsRes>
type OverviewData = z.infer<typeof OverviewRes>
type SecretsData = z.infer<typeof SecretsRes>
type ConfigRefusedData = z.infer<typeof ConfigRefused>
type GroupItem = GroupsData['groups'][number]
type FeishuStatusRes = FeishuConnectorStatusRes

type FeishuQrStartRes = {
  flow_id: string
  url: string
  user_code?: string
  expires_at: number
  mode: 'lark-login' | 'app-register'
}

type FeishuQrPollRes = {
  status: 'pending' | 'ready' | 'applied' | 'expired' | 'error'
  app_id_masked?: string
  open_id?: string
  error?: string
}

const SOURCE_KIND_META: Record<string, { label: string; icon: IconName }> = {
  'feishu-mail': { label: '飞书邮箱（只读）', icon: 'mail' },
  git: { label: 'Git 仓库动态', icon: 'git' },
  fetch: { label: '网页追踪', icon: 'globe' },
  command: { label: 'Command 插件', icon: 'terminal' },
}

const GROUP_MODE_OPTS: { value: 'off' | 'mention' | 'always'; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'mention', label: '仅 @我' },
  { value: 'always', label: '全监听' },
]

function newClientOpId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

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

function SourcePluginRow({
  source,
  busyWrite,
  onJumpSecret,
  onRunDone,
  onToggleEnabled,
  onEdit,
  onDelete,
}: {
  source: SourcesData['sources'][number]
  busyWrite: boolean
  onJumpSecret: (name: string) => void
  onRunDone: () => void
  onToggleEnabled: (enabled: boolean) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { busy, refusal } = useTarget(`source:${source.id}`)
  const meta = SOURCE_KIND_META[source.kind] ?? { label: source.kind, icon: 'plug' as IconName }

  const runNow = async () => {
    const r = await w5.runSource(source.id)
    if (r.ok) onRunDone()
  }

  return (
    <SettingsRow
      icon={meta.icon}
      title={source.title || source.id}
      badge={
        <div className="flex items-center gap-1.5">
          <StatusPill tone="neutral">{meta.label}</StatusPill>
          <StatusPill tone={source.enabled ? (source.last && !source.last.ok ? 'danger' : 'ok') : 'neutral'} dot>
            {!source.enabled ? '已停用' : source.last && !source.last.ok ? '上次拉取失败' : '运行正常'}
          </StatusPill>
        </div>
      }
      description={
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="font-mono">{source.id}</span>
          {source.every ? <span>· 周期 {source.every}</span> : null}
          {source.last ? (
            <span>
              · 上次 {fmtTime(source.last.at)}（拉取 {source.last.n} 条）
            </span>
          ) : (
            <span>· 尚未拉取</span>
          )}
          {source.next ? <span>· 下次 {fmtTime(source.next)}</span> : null}
        </div>
      }
      control={
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          <Switch
            checked={source.enabled}
            disabled={busyWrite}
            onChange={onToggleEnabled}
            label={`启用 ${source.id}`}
          />
          <button
            type="button"
            disabled={Boolean(busy) || !source.enabled}
            onClick={() => void runNow()}
            className="ut-btn-sec px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
          >
            <Icon name="play" size={11} />
            <span>{busy ? '拉取中…' : '立即拉取'}</span>
          </button>
          <button
            type="button"
            data-testid={`edit-source-${source.id}`}
            disabled={busyWrite}
            onClick={onEdit}
            className="ut-btn-ghost px-2 py-1 text-xs"
          >
            编辑
          </button>
          <button
            type="button"
            data-testid={`delete-source-${source.id}`}
            disabled={busyWrite}
            onClick={onDelete}
            className="ut-btn-ghost px-2 py-1 text-xs text-[var(--status-danger)]"
          >
            删除
          </button>
        </div>
      }
    >
      {source.last?.err ? (
        <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)] font-mono break-all">
          {source.last.err}
        </div>
      ) : null}
      {source.missing.length > 0 ? (
        <div className="flex items-center flex-wrap gap-1.5 text-xs">
          <span className="text-[var(--status-warn)]">缺少密钥：</span>
          {source.missing.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => onJumpSecret(sec)}
              className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--status-pending-bg)] text-[var(--status-warn)] font-mono text-[11px] hover:underline"
            >
              {sec} → 去配置
            </button>
          ))}
        </div>
      ) : null}
      <RefusalBanner op={refusal} />
    </SettingsRow>
  )
}

export function ConnectorsPane({
  onJumpSecret,
  onJumpConfig,
}: {
  onJumpSecret: (secretName: string) => void
  onJumpConfig: (file: string) => void
}) {
  const askLink = useLinkGate()
  const { data: sourcesRes, reload: reloadSources } = useHubGet<SourcesData>('/api/v1/sources')
  const { data: groupsRes, reload: reloadGroups } = useHubGet<GroupsData>('/api/v1/groups')
  const { data: ovRes, reload: reloadOv } = useHubGet<OverviewData>('/api/v1/overview')
  const { data: secretsRes, reload: reloadSecrets } = useHubGet<SecretsData>('/api/v1/secrets')
  const { data: sourcesForm, reload: reloadSourcesForm } = useHubGet<FormPayload>('/api/v1/config/sources.yaml/form')
  const { data: channelsForm, reload: reloadChannelsForm } = useHubGet<FormPayload>('/api/v1/config/channels.yaml/form')
  const { data: feishuStatus, reload: reloadFeishuStatus } = useHubGet<FeishuStatusRes>('/api/v1/connectors/feishu/status')

  const [groupSheetChannel, setGroupSheetChannel] = useState<string | null>(null)
  const [groupQuery, setGroupQuery] = useState('')
  const [feishuSetupOpen, setFeishuSetupOpen] = useState(false)
  const [feishuSetupTab, setFeishuSetupTab] = useState<'reuse' | 'qr' | 'manual'>('qr')
  const [qrMode, setQrMode] = useState<'app-register' | 'lark-login'>('app-register')
  const [qrFlow, setQrFlow] = useState<FeishuQrStartRes | null>(null)
  const [qrPoll, setQrPoll] = useState<FeishuQrPollRes | null>(null)
  const [qrBusy, setQrBusy] = useState(false)
  const [qrAckKeys, setQrAckKeys] = useState<string[] | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncAckKeys, setSyncAckKeys] = useState<string[] | null>(null)
  const [syncRes, setSyncRes] = useState<FeishuSyncLarkRes | null>(null)
  const [observerBusy, setObserverBusy] = useState(false)
  const [observerMsg, setObserverMsg] = useState<string | null>(null)
  const [observerErr, setObserverErr] = useState<string | null>(null)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  const [appIdVal, setAppIdVal] = useState('')
  const [appSecretVal, setAppSecretVal] = useState('')
  const [feishuBusy, setFeishuBusy] = useState(false)
  const [feishuMsg, setFeishuMsg] = useState<string | null>(null)
  const [feishuErr, setFeishuErr] = useState<string | null>(null)

  // Add / Edit Source Modal
  const [sourceModalMode, setSourceModalMode] = useState<'closed' | 'add' | string>('closed')
  const [srcKind, setSrcKind] = useState<'feishu-mail' | 'git' | 'fetch' | 'command'>('feishu-mail')
  const [srcId, setSrcId] = useState('mail')
  const [srcEvery, setSrcEvery] = useState('10m')
  const [srcTarget, setSrcTarget] = useState('')
  const [srcEnabled, setSrcEnabled] = useState(true)
  const [srcBusy, setSrcBusy] = useState(false)
  const [srcErr, setSrcErr] = useState<string | null>(null)
  const [pendingAck, setPendingAck] = useState<{ file: string; keys: string[]; values: unknown; hash: string } | null>(null)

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

  const sheetGroups = useMemo(() => {
    const q = groupQuery.trim().toLowerCase()
    return groups
      .filter((g) => !groupSheetChannel || g.channel === groupSheetChannel)
      .filter((g) => !q || g.name.toLowerCase().includes(q))
  }, [groups, groupSheetChannel, groupQuery])

  // Poll active Feishu QR flow while pending
  useEffect(() => {
    if (!feishuSetupOpen || !qrFlow) return
    if (qrPoll && qrPoll.status !== 'pending') return

    let active = true
    const pollOnce = async () => {
      try {
        const res = await conn.request('GET', `/api/v1/connectors/feishu/qr/${encodeURIComponent(qrFlow.flow_id)}`)
        if (!active) return
        if (res.status === 200) {
          const body = res.body as FeishuQrPollRes
          setQrPoll(body)
        } else {
          const msg = (res.body as { error?: string } | null)?.error
          setQrPoll({ status: 'error', error: msg || `轮询失败（HTTP ${res.status}）` })
        }
      } catch (e) {
        if (active) setQrPoll({ status: 'error', error: e instanceof Error ? e.message : '轮询中断' })
      }
    }

    const pollTimer = window.setInterval(() => void pollOnce(), 2500)
    const tickTimer = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000)
    return () => {
      active = false
      window.clearInterval(pollTimer)
      window.clearInterval(tickTimer)
    }
  }, [feishuSetupOpen, qrFlow, qrPoll])

  const startFeishuQr = async (mode: 'app-register' | 'lark-login') => {
    setQrMode(mode)
    setQrBusy(true)
    setFeishuErr(null)
    setFeishuMsg(null)
    setQrAckKeys(null)
    setQrPoll(null)
    try {
      const res = await conn.request('POST', '/api/v1/connectors/feishu/qr/start', {
        body: { mode },
        client_op_id: newClientOpId(),
      })
      if (res.status === 200) {
        setQrFlow(res.body as FeishuQrStartRes)
        setQrPoll({ status: 'pending' })
        setNowSec(Math.floor(Date.now() / 1000))
      } else if (res.status === 404 || res.status === 405) {
        setFeishuErr('当前主节点版本尚未支持扫码授权接口，请先在「设备、节点与配对」升级主节点，或切换到「手动填入凭据」。')
      } else {
        setFeishuErr((res.body as { error?: string } | null)?.error || `发起扫码授权失败（HTTP ${res.status}）`)
      }
    } catch (e) {
      setFeishuErr(e instanceof Error ? e.message : '无法连接主节点')
    } finally {
      setQrBusy(false)
    }
  }

  const applyFeishuQr = async (ack?: string[]) => {
    if (!qrFlow) return
    setQrBusy(true)
    setFeishuErr(null)
    try {
      const res = await conn.request('POST', `/api/v1/connectors/feishu/qr/${encodeURIComponent(qrFlow.flow_id)}/apply`, {
        body: ack?.length ? { ack } : {},
        client_op_id: newClientOpId(),
      })
      if (res.status === 200) {
        setQrAckKeys(null)
        setQrPoll((prev) => (prev ? { ...prev, status: 'applied' } : { status: 'applied' }))
        setFeishuMsg(
          qrFlow.mode === 'app-register'
            ? '已完成飞书应用凭据写入并热重载长连接'
            : '已完成个人身份（lark-cli）登录授权',
        )
        reloadSecrets()
        reloadOv()
        reloadFeishuStatus()
      } else if (res.status === 409) {
        const body = res.body as ConfigRefusedData | undefined
        if (body?.need_ack?.length) setQrAckKeys(body.need_ack)
        else setFeishuErr(body?.error || '确认应用授权失败（409）')
      } else {
        setFeishuErr((res.body as { error?: string } | null)?.error || `应用授权失败（HTTP ${res.status}）`)
      }
    } catch (e) {
      setFeishuErr(e instanceof Error ? e.message : '应用授权失败')
    } finally {
      setQrBusy(false)
    }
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
        reloadSecrets()
        reloadOv()
        reloadFeishuStatus()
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

  const saveFeishuCreds = async () => {
    const id = appIdVal.trim()
    const sec = appSecretVal.trim()
    if (!id && !sec) return
    setFeishuBusy(true)
    setFeishuErr(null)
    setFeishuMsg(null)
    setAppIdVal('')
    setAppSecretVal('')
    if (id) {
      const r1 = await w5.setSecret('FEISHU_APP_ID', id)
      if (!r1.ok) { setFeishuBusy(false); setFeishuErr(`写入 FEISHU_APP_ID 失败：${r1.error}`); return }
    }
    if (sec) {
      const r2 = await w5.setSecret('FEISHU_APP_SECRET', sec)
      if (!r2.ok) { setFeishuBusy(false); setFeishuErr(`写入 FEISHU_APP_SECRET 失败：${r2.error}`); return }
    }
    setFeishuBusy(false)
    setFeishuMsg('已安全写入飞书应用凭据，主节点已自动热重载长连接')
    reloadSecrets()
    reloadOv()
    reloadFeishuStatus()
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
    return { ok: false as const, error: body?.errors?.[0]?.message || body?.error || r.error }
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
    setSrcKind('feishu-mail')
    setSrcId('mail')
    setSrcEvery('10m')
    setSrcTarget('')
    setSrcEnabled(true)
    setSourceModalMode('add')
  }

  const openEditSource = (id: string) => {
    const raw = (sourcesFormVal.sources ?? []).find((s) => String(s.id ?? '') === id)
    if (!raw) return
    const k = String(raw.kind ?? 'feishu-mail') as typeof srcKind
    setSrcErr(null)
    setSrcKind(k === 'git' || k === 'fetch' || k === 'command' ? k : 'feishu-mail')
    setSrcId(String(raw.id ?? id))
    setSrcEvery(String(raw.every ?? '10m'))
    setSrcTarget(k === 'git' ? String(raw.repo ?? '') : k === 'fetch' ? String(raw.url ?? '') : k === 'command' ? String(raw.run ?? '') : '')
    setSrcEnabled(raw.enabled !== false)
    setSourceModalMode(id)
  }

  const toggleSourceEnabled = async (id: string, enabled: boolean) => {
    if (!sourcesForm) return
    const list = (sourcesFormVal.sources ?? []).map((s) =>
      String(s.id ?? '') === id ? { ...s, enabled } : s,
    )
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

  const submitSourceModal = async () => {
    if (!sourcesForm) return
    const id = srcId.trim().toLowerCase()
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(id)) {
      setSrcErr('信息源 ID 须以小写字母开头，2–32 位（字母/数字/_/-）')
      return
    }
    const entry: Record<string, unknown> = {
      id,
      kind: srcKind,
      every: srcEvery.trim() || '15m',
      enabled: srcEnabled,
    }
    if (srcKind === 'git') {
      if (!srcTarget.trim()) { setSrcErr('请填写 repos.yaml 中登记的仓库名'); return }
      entry.repo = srcTarget.trim()
    } else if (srcKind === 'fetch') {
      if (!/^https?:\/\//i.test(srcTarget.trim())) { setSrcErr('请填写有效的 http(s) 网页地址'); return }
      entry.url = srcTarget.trim()
    } else if (srcKind === 'command') {
      if (!srcTarget.trim()) { setSrcErr('请填写插件命令目录名（位于 $UT_PLUGINS/sources/<name>/run）'); return }
      entry.run = srcTarget.trim()
    }

    const prevList = sourcesFormVal.sources ?? []
    const nextList =
      sourceModalMode === 'add'
        ? [...prevList, entry]
        : prevList.map((s) => (String(s.id ?? '') === sourceModalMode ? { ...s, ...entry } : s))

    setSrcBusy(true)
    setSrcErr(null)
    const res = await saveConfigWithAck('sources.yaml', { ...sourcesFormVal, sources: nextList }, sourcesForm.hash)
    setSrcBusy(false)
    if (res.ok) {
      setSourceModalMode('closed')
      setSrcTarget('')
    } else if (res.error) {
      setSrcErr(res.error)
    }
  }

  const qrSecondsLeft = qrFlow ? Math.max(0, Math.floor(qrFlow.expires_at / 1000) - nowSec) : 0

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="接入源与通道插件"
        description="UnTread 保持渠道中立：主对话与审批由客户端独立承载；飞书、微信、飞书邮箱、Git 与自定义脚本均作为可插拔的「通道 / 信息源插件」按需接入。"
        actions={
          <>
            <button
              type="button"
              onClick={() => { reloadSources(); reloadGroups(); reloadOv(); reloadSecrets(); reloadFeishuStatus() }}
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
        <SettingsRow
          icon="plug"
          title="飞书（Feishu / Lark）"
          badge={
            <div className="flex items-center gap-1.5 flex-wrap">
              <StatusPill tone="accent">渠道插件</StatusPill>
              <StatusPill
                tone={feishuStatus?.bot_connected || feishuHealth?.ok ? 'ok' : hasAppId && hasAppSecret ? 'ok' : 'neutral'}
                dot
              >
                {feishuStatus?.bot_connected || feishuHealth?.ok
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
              双轨接入：<strong>Bot 身份</strong>走飞书官方 Node SDK（支持一键扫码建应用）；<strong>个人身份</strong>走主节点 <code className="font-mono">lark-cli</code>（观察群 / 飞书邮箱只读）· 监听 {feishuListening} / {feishuGroups.length} 个群
            </span>
          }
          control={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="configure-feishu-btn"
                onClick={() => {
                  setFeishuErr(null)
                  setFeishuMsg(null)
                  setSyncAckKeys(null)
                  setFeishuSetupTab(
                    feishuStatus?.lark_user_ready && !feishuStatus.app_configured ? 'reuse' : 'qr',
                  )
                  setFeishuSetupOpen(true)
                }}
                className="ut-btn-primary px-2.5 py-1.5 text-xs font-medium"
              >
                接入与配置
              </button>
              <button
                type="button"
                data-testid="manage-feishu-groups"
                onClick={() => { setGroupQuery(''); setGroupSheetChannel('feishu') }}
                className="ut-btn-sec px-2.5 py-1.5 text-xs"
              >
                群策略 ({feishuGroups.length})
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
                    onClick={() => void syncLarkIdentity()}
                    className="ut-btn-primary px-3 py-1.5 text-xs font-medium"
                  >
                    {syncBusy ? '同步中…' : '一键同步本机飞书身份'}
                  </button>
                  {!feishuStatus.app_configured ? (
                    <button
                      type="button"
                      onClick={() => {
                        setFeishuErr(null)
                        setFeishuSetupTab('manual')
                        setFeishuSetupOpen(true)
                      }}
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
                    绑定主人飞书 open_id 属于放宽认人边界，请确认后同步：
                  </div>
                  <div className="font-mono text-[11px] text-[var(--ink-secondary)]">{syncAckKeys.join(', ')}</div>
                  <div className="flex justify-end gap-1.5">
                    <button type="button" onClick={() => setSyncAckKeys(null)} className="ut-btn-ghost px-2.5 py-1 text-xs">
                      取消
                    </button>
                    <button
                      type="button"
                      data-testid="feishu-sync-ack-confirm"
                      disabled={syncBusy}
                      onClick={() => void syncLarkIdentity(syncAckKeys)}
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
                      onClick={() => void confirmFeishuObserver('always')}
                      className="ut-btn-primary px-3 py-1.5 text-xs font-medium"
                    >
                      {observerBusy ? '开启中…' : '按默认规则开始监听'}
                    </button>
                    <button
                      type="button"
                      data-testid="connectors-feishu-review-mention"
                      disabled={observerBusy}
                      onClick={() => void confirmFeishuObserver('when_mentioned')}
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

      {/* 2. Read-only Information Source Plugins */}
      <SettingsSection
        title="信息源插件（Read-only Sources）"
        description="只读采集外部事实并打上不可信标签后送入分拣账本，支持启停、编辑与删除。"
        actions={
          <button type="button" onClick={() => onJumpConfig('sources.yaml')} className="ut-btn-ghost px-2.5 py-1 text-xs">
            打开 sources.yaml
          </button>
        }
      >
        {sources.length === 0 ? (
          <div className="p-5">
            <EmptyCard
              icon="plug"
              title="还没有配置信息源插件"
              description="可直接一键添加飞书邮箱（feishu-mail）、Git 仓库提交、网页追踪，或挂载遵循 JSON 行协议的自定义 Command 插件。"
              action={
                <button
                  type="button"
                  onClick={openAddSource}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  + 添加第一个信息源
                </button>
              }
            />
          </div>
        ) : (
          sources.map((s) => (
            <SourcePluginRow
              key={s.id}
              source={s}
              busyWrite={srcBusy}
              onJumpSecret={onJumpSecret}
              onRunDone={reloadSources}
              onToggleEnabled={(en) => void toggleSourceEnabled(s.id, en)}
              onEdit={() => openEditSource(s.id)}
              onDelete={() => void deleteSource(s.id)}
            />
          ))
        )}
      </SettingsSection>

      {/* Feishu Dual-Track Setup Drawer (QR Code + Manual) */}
      <ModalSheet
        open={feishuSetupOpen}
        title="飞书通道插件 · 双轨接入配置"
        subtitle="支持桌面端直接扫码创建飞书 Bot 应用与主节点 lark-cli 授权，无需手动 SSH"
        width="660px"
        onClose={() => setFeishuSetupOpen(false)}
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
                  onClick={() => void syncLarkIdentity()}
                  className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
                >
                  {syncBusy ? '同步中…' : '一键同步本机飞书身份'}
                </button>
              </div>

              {syncAckKeys?.length ? (
                <div className="p-2.5 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex flex-col gap-2">
                  <div className="text-[11.5px] text-[var(--ink-primary)]">
                    绑定主人飞书 open_id 属于放宽认人边界，请二次确认：
                  </div>
                  <ul className="list-disc pl-4 font-mono text-[11px] text-[var(--ink-secondary)]">
                    {syncAckKeys.map((k) => <li key={k}>{k}</li>)}
                  </ul>
                  <div className="flex justify-end gap-1.5">
                    <button type="button" onClick={() => setSyncAckKeys(null)} className="ut-btn-ghost px-2.5 py-1 text-xs">
                      取消
                    </button>
                    <button
                      type="button"
                      data-testid="feishu-modal-sync-ack-confirm"
                      disabled={syncBusy}
                      onClick={() => void syncLarkIdentity(syncAckKeys)}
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
              onChange={(t) => { setFeishuSetupTab(t); setFeishuErr(null) }}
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
                  onClick={() => void syncLarkIdentity()}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  {syncBusy ? '同步中…' : '一键同步本机飞书身份'}
                </button>
                <button
                  type="button"
                  onClick={() => setFeishuSetupTab('manual')}
                  className="ut-btn-sec px-3 py-1.5 text-xs"
                >
                  去「手动填入凭据」补充 App Secret
                </button>
                <button
                  type="button"
                  onClick={() => setFeishuSetupTab('qr')}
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
                  value={qrMode}
                  onChange={(m) => {
                    setQrMode(m)
                    setQrFlow(null)
                    setQrPoll(null)
                    setQrAckKeys(null)
                  }}
                  options={[
                    { value: 'app-register', label: '1. 扫码创建 Bot 应用' },
                    { value: 'lark-login', label: '2. 个人身份 lark-cli 登录' },
                  ]}
                />
                <button
                  type="button"
                  data-testid="feishu-qr-start"
                  disabled={qrBusy}
                  onClick={() => void startFeishuQr(qrMode)}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  {qrBusy ? '正在生成…' : qrFlow ? '重新生成二维码' : '生成授权二维码'}
                </button>
              </div>

              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                {qrMode === 'app-register'
                  ? '使用飞书官方 OAuth Device-Code 注册个人机器人应用：用飞书手机端扫码确认后，凭据与你的 open_id 会直接安全写入主节点，不经过浏览器缓存。'
                  : feishuStatus && !feishuStatus.lark_cli_installed
                    ? feishuStatus.lark_hint || '主节点未检测到 lark-cli，请先在主节点更新部署后重连，或点击右侧按钮检查。'
                    : '用于个人观察群与飞书邮箱只读授权；Token 仅保存在主节点隔离目录 $UT_HOME/lark 下并自动续期。'}
              </p>

              {qrFlow ? (
                <div className="p-4 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col sm:flex-row items-center gap-5">
                  <QrSvg value={qrFlow.url} size={172} label="飞书授权二维码" />
                  <div className="flex-1 min-w-0 flex flex-col gap-2 text-xs">
                    {qrFlow.user_code ? (
                      <div>
                        <span className="text-[var(--ink-tertiary)]">授权码：</span>
                        <span className="font-mono font-semibold text-[14px] select-all text-[var(--ink-primary)]">
                          {qrFlow.user_code}
                        </span>
                      </div>
                    ) : null}
                    <div className="text-[var(--ink-secondary)] ut-num">
                      {qrPoll?.status === 'applied' ? (
                        <span className="text-[var(--status-ok)] font-medium">✓ 已写入主节点并生效</span>
                      ) : qrPoll?.status === 'ready' ? (
                        <span className="text-[var(--status-ok)] font-medium">
                          ✓ 手机端已确认{qrPoll.app_id_masked ? ` (${qrPoll.app_id_masked})` : ''}，请点击下方确认写入主节点
                        </span>
                      ) : qrPoll?.status === 'expired' || qrSecondsLeft === 0 ? (
                        <span className="text-[var(--status-warn)]">二维码已过期，请点击重新生成</span>
                      ) : qrPoll?.status === 'error' ? (
                        <span className="text-[var(--status-danger)]">{qrPoll.error || '授权出错'}</span>
                      ) : (
                        <span>等待手机飞书扫码确认…（剩余 {qrSecondsLeft}s）</span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => askLink(classifyLink(qrFlow.url), '飞书授权页')}
                        className="ut-btn-sec px-3 py-1.5 text-xs inline-flex items-center gap-1"
                      >
                        <Icon name="external" size={12} />
                        <span>在浏览器打开链接</span>
                      </button>
                      {qrPoll?.status === 'ready' ? (
                        <button
                          type="button"
                          data-testid="feishu-qr-apply"
                          disabled={qrBusy}
                          onClick={() => void applyFeishuQr()}
                          className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                        >
                          {qrBusy ? '写入中…' : '确认写入主节点'}
                        </button>
                      ) : null}
                    </div>

                    {qrAckKeys?.length ? (
                      <div className="mt-1 p-2.5 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex flex-col gap-2">
                        <div className="text-[11.5px] text-[var(--ink-primary)]">
                          绑定主人飞书 open_id 属于放宽认人边界，请二次确认：
                        </div>
                        <ul className="list-disc pl-4 font-mono text-[11px] text-[var(--ink-secondary)]">
                          {qrAckKeys.map((k) => <li key={k}>{k}</li>)}
                        </ul>
                        <div className="flex justify-end gap-1.5">
                          <button type="button" onClick={() => setQrAckKeys(null)} className="ut-btn-ghost px-2.5 py-1 text-xs">
                            取消
                          </button>
                          <button
                            type="button"
                            data-testid="feishu-qr-ack-confirm"
                            disabled={qrBusy}
                            onClick={() => void applyFeishuQr(qrAckKeys)}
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
              control={<Switch checked={feishuDmOn} onChange={(v) => void toggleFeishuDm(v)} label="飞书单聊分拣" />}
            />
            <SettingsRow
              title="通道运行模式（channels.yaml）"
              description="live 为正式收发；shadow 为影子模式（只读不连长连接、不对外发消息，适合测试实例）。"
              control={
                <SegmentedControl<'live' | 'shadow'>
                  size="xs"
                  value={feishuMode}
                  onChange={(m) => void switchFeishuMode(m)}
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

      {/* Add / Edit Read-Only Source Modal */}
      <ModalSheet
        open={sourceModalMode !== 'closed'}
        title={sourceModalMode === 'add' ? '添加只读信息源插件' : `编辑信息源 · ${sourceModalMode}`}
        subtitle="写入 sources.yaml 并接受放宽二次确认，只读采集、无对外写权限"
        width="540px"
        onClose={() => setSourceModalMode('closed')}
      >
        <div className="flex flex-col gap-4">
          <div>
            <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1.5">信息源类型</label>
            <SegmentedControl<'feishu-mail' | 'git' | 'fetch' | 'command'>
              value={srcKind}
              onChange={(k) => {
                setSrcKind(k)
                if (sourceModalMode === 'add') {
                  setSrcId(k === 'feishu-mail' ? 'mail' : k === 'git' ? 'repo-feed' : k === 'fetch' ? 'web-feed' : 'custom-src')
                }
              }}
              options={[
                { value: 'feishu-mail', label: '飞书邮箱' },
                { value: 'git', label: 'Git 仓库' },
                { value: 'fetch', label: '网页追踪' },
                { value: 'command', label: 'Command 插件' },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">信息源 ID</label>
              <input
                type="text"
                value={srcId}
                disabled={sourceModalMode !== 'add'}
                onChange={(e) => setSrcId(e.target.value)}
                placeholder="例如 mail / core-repo"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)] disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">拉取周期</label>
              <input
                type="text"
                value={srcEvery}
                onChange={(e) => setSrcEvery(e.target.value)}
                placeholder="例如 10m / 30m / 6h"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {srcKind !== 'feishu-mail' ? (
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">
                {srcKind === 'git' ? '仓库名（来自 repos.yaml）' : srcKind === 'fetch' ? '目标网页 URL' : '插件目录名（$UT_PLUGINS/sources/<name>/run）'}
              </label>
              <input
                type="text"
                value={srcTarget}
                onChange={(e) => setSrcTarget(e.target.value)}
                placeholder={srcKind === 'git' ? 'untread' : srcKind === 'fetch' ? 'https://…' : 'jira'}
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          ) : (
            <div className="text-xs text-[var(--ink-secondary)] px-3 py-2 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/70">
              飞书邮箱复用主节点已有的 <code className="font-mono">lark-cli</code> 登录，只读收件箱与已发送，不把邮件标为已读。
            </div>
          )}

          {srcErr ? <div className="text-xs text-[var(--status-danger)]">{srcErr}</div> : null}

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setSourceModalMode('closed')} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              data-testid="save-source-btn"
              disabled={srcBusy}
              onClick={() => void submitSourceModal()}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              {srcBusy ? '保存中…' : sourceModalMode === 'add' ? '添加信息源' : '保存修改'}
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Group Policy Drawer Sheet */}
      <ModalSheet
        open={groupSheetChannel !== null}
        title={groupSheetChannel === 'feishu' ? '飞书群监听策略' : '群聊监听策略'}
        subtitle="关闭：不读取 · 仅 @我：只在被 @ 时响应 · 全监听：消息进分拣账本（敏感词与外部群默认保护）"
        width="740px"
        onClose={() => setGroupSheetChannel(null)}
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50">
            <Icon name="search" size={14} className="text-[var(--ink-tertiary)]" />
            <input
              type="text"
              value={groupQuery}
              onChange={(e) => setGroupQuery(e.target.value)}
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
                <GroupPolicyRow key={g.id} group={g} onUpdated={reloadGroups} />
              ))}
            </div>
          )}
        </div>
      </ModalSheet>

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
                void saveConfigWithAck(pendingAck.file, pendingAck.values, pendingAck.hash, pendingAck.keys).then((r) => {
                  if (r.ok) { setSourceModalMode('closed'); setSrcTarget('') }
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
