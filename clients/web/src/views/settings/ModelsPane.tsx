import { useCallback, useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { FormPayload } from '../../../../../protocol/api/config-form.ts'
import type {
  ConfigRefused,
  DiscoveredModel,
  ExecutorChoice,
  ModelProbeReq,
  ModelProbeRes,
  ModelsRes,
} from '../../../../../protocol/api/itself.ts'
import type { LensesRes } from '../../../../../protocol/api/ledgers.ts'
import {
  bridge,
  type SavedModelProfileSummary,
  type SaveModelProfileReq,
} from '../../../../app/src/bridge.ts'
import { conn, store, w5, writes } from '../../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../../app/src/render/ime.ts'
import { classifyLink } from '../../../../app/src/render/links.ts'
import { useList } from '../../../../app/src/store/hooks.ts'
import { agentProbesOf, nodeStatusText } from '../../../../app/src/task/status.ts'
import {
  EmptyCard,
  ModalSheet,
  SegmentedControl,
  SelectField,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  StatusPill,
} from '../../components/ui.tsx'
import { Icon } from '../../lib/icons.tsx'
import {
  findProviderPreset,
  getCachedProbe,
  probeCache,
  PROVIDER_PRESETS,
  setCachedProbe,
  type ProviderRegion,
} from '../../lib/providerPresets.ts'
import { fmtTime, RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { useHubGet } from '../../lib/workbench.ts'
import { useLinkGate } from '../../shell/LinkGate.tsx'

type ModelsData = z.infer<typeof ModelsRes>
type ConfigRefusedData = z.infer<typeof ConfigRefused>

type EndpointObj = { base_url: string; auth: 'bearer' | 'x-api-key'; key_ref: string; [k: string]: unknown }
type TierObj = { endpoint: string; model: string; [k: string]: unknown }
type HarnessObj = {
  kind?: 'pi' | 'agy-acp'
  binary?: string
  model?: string
  thought_level?: 'low' | 'medium' | 'high' | 'xhigh'
  tier_models?: Record<string, string>
  triage_via_harness?: boolean
  triage_model?: string
  sandbox?: boolean
  include_default_customizations?: boolean
  [k: string]: unknown
}
type ExecutorsObj = {
  worker?: ExecutorChoice
  lens?: ExecutorChoice
  [k: string]: unknown
}
type ModelsFormVal = {
  harness?: HarnessObj
  executors?: ExecutorsObj
  endpoints?: Record<string, EndpointObj>
  tiers?: Record<string, TierObj>
  budgets?: Record<string, unknown>
  [k: string]: unknown
}

const EXECUTOR_LABELS: Record<string, { name: string; desc: string }> = {
  agy: { name: 'Antigravity (agy)', desc: '支持常规任务与受限断网镜头（六爻 / 紫微）' },
  claude: { name: 'Claude Code (claude)', desc: '支持常规任务与受限断网镜头（需 Agent SDK）' },
  codex: { name: 'Codex (codex)', desc: '适合代码与工程任务（不支持断网镜头）' },
  pi: { name: 'Pi (pi)', desc: '轻量终端执行器（不支持断网镜头）' },
}

const TIER_DESC: Record<string, { label: string; short: string; desc: string }> = {
  chat: { label: '主对话档 (chat)', short: 'chat', desc: '日常对话、主线思考与回复起草' },
  work: { label: '干活档 (work)', short: 'work', desc: '任务编排、夜间整理与结构化总结' },
  light: { label: '轻量档 (light)', short: 'light', desc: '高频消息分拣、初筛与快速摘要' },
  expert: { label: '专家档 (expert)', short: 'expert', desc: '深度复盘、多视角互参与复杂判断' },
  bulk: { label: '批量导入档 (bulk)', short: 'bulk', desc: '历史资料导入专用，未配置时回落到 light' },
}

const ASSIGNABLE_TIERS = ['chat', 'work', 'light', 'expert'] as const

const BUDGET_LABEL: Record<string, string> = {
  daily_cost: '每日总费用提醒线 (USD)',
  daily: '每日总预算 (USD)',
  monthly: '每月总预算 (USD)',
  tier_daily: '各档每日提醒线',
  run_output_tokens: '单轮最大输出 Token',
}

function formatBudgetVal(v: unknown): string {
  if (v === null || v === undefined) return '未设上限'
  if (typeof v !== 'object') return String(v)
  if (Array.isArray(v)) return v.map(formatBudgetVal).join(', ')
  const pairs = Object.entries(v as Record<string, unknown>)
  if (pairs.length === 0) return '默认'
  return pairs.map(([k, val]) => `${k}: ${val}`).join(' · ')
}

async function runProbe(body: ModelProbeReq): Promise<ModelProbeRes> {
  try {
    const res = await conn.request('POST', '/api/v1/models/probe', { body })
    if (res.status === 404 || res.status === 405) {
      return {
        ok: false,
        status: res.status,
        latency_ms: 0,
        path: null,
        models: [],
        error: `当前连接的主节点版本较旧（HTTP ${res.status}），尚未支持模型探测；请前往「设备、节点与配对」升级并重启主节点。`,
      }
    }
    if (res.status !== 200) {
      const msg = (res.body as { error?: string } | null)?.error
      return { ok: false, status: res.status, latency_ms: 0, path: null, models: [], error: msg || `主节点返回 HTTP ${res.status}` }
    }
    return res.body as ModelProbeRes
  } catch (e) {
    return {
      ok: false,
      status: null,
      latency_ms: 0,
      path: null,
      models: [],
      error: e instanceof Error ? e.message : '连接主节点失败',
    }
  }
}

export function ModelsPane({
  onJumpSecret,
  onJumpConfig,
}: {
  onJumpSecret: (secretName: string) => void
  onJumpConfig: (file: string) => void
}) {
  const askLink = useLinkGate()
  const { data, loading, reload } = useHubGet<ModelsData>('/api/v1/models')
  const { data: formRes, reload: reloadForm } = useHubGet<FormPayload>('/api/v1/config/models.yaml/form')
  const { data: lensesRes, reload: reloadLenses } = useHubGet<LensesRes>('/api/v1/lenses')
  const nodes = useList(store, 'node')
  const { busy: cfgBusy, refusal: cfgRefusal } = useTarget('config:models.yaml')

  // Live probe & discovered models cache hydrated from module-level probeCache so tab switches retain models
  const [probeMap, setProbeMap] = useState<Record<string, { busy: boolean; res: ModelProbeRes | null }>>(() => {
    const init: Record<string, { busy: boolean; res: ModelProbeRes | null }> = {}
    for (const [k, v] of probeCache.entries()) init[k] = { busy: false, res: v.res }
    return init
  })
  const [expandedCatalog, setExpandedCatalog] = useState<string | null>(null)
  const [catalogSearch, setCatalogSearch] = useState('')

  // Provider modal state (Add or Edit)
  const [providerModal, setProviderModal] = useState<'closed' | 'add' | string>('closed')
  const [presetRegion, setPresetRegion] = useState<'all' | ProviderRegion>('all')
  const [presetSearch, setPresetSearch] = useState('')
  const [presetId, setPresetId] = useState('anthropic')
  const [epName, setEpName] = useState('anthropic')
  const [epUrl, setEpUrl] = useState('https://api.anthropic.com')
  const [epAuth, setEpAuth] = useState<'bearer' | 'x-api-key'>('x-api-key')
  const [epKeyRef, setEpKeyRef] = useState('ANTHROPIC_API_KEY')
  const [epApiKey, setEpApiKey] = useState('')
  const [initTiers, setInitTiers] = useState(true)
  const [initDefaultModel, setInitDefaultModel] = useState('claude-sonnet-4-5')
  const [initLightModel, setInitLightModel] = useState('claude-haiku-4-5')
  const [modalProbe, setModalProbe] = useState<{ busy: boolean; res: ModelProbeRes | null }>({ busy: false, res: null })

  // Tier edit modal state
  const [editTier, setEditTier] = useState<string | null>(null)
  const [tierEp, setTierEp] = useState('')
  const [tierModel, setTierModel] = useState('')
  const [tierModelSearch, setTierModelSearch] = useState('')

  // Budget edit modal state
  const [budgetModal, setBudgetModal] = useState(false)
  const [dailyCostInput, setDailyCostInput] = useState('')
  const [runTokensInput, setRunTokensInput] = useState('')

  // Local Keychain Model Vault (only non-secret summaries ever live in React state)
  const [vaultProfiles, setVaultProfiles] = useState<SavedModelProfileSummary[]>([])
  const [vaultBusy, setVaultBusy] = useState(false)
  const [vaultManageOpen, setVaultManageOpen] = useState(false)

  // Main Agent Harness draft state (Pi API Key vs Antigravity agy-acp subscription)
  const [harnessKind, setHarnessKind] = useState<'pi' | 'agy-acp'>('pi')
  const [agyModel, setAgyModel] = useState('gemini-4-neon')
  const [agyThought, setAgyThought] = useState<'low' | 'medium' | 'high' | 'xhigh'>('high')
  const [agyTriageOn, setAgyTriageOn] = useState(true)
  const [agyTriageModel, setAgyTriageModel] = useState('gemini-4-hydrogen-low')
  const [agySandbox, setAgySandbox] = useState(true)
  const [agyIsolateGlobal, setAgyIsolateGlobal] = useState(true)
  const [agyRefreshing, setAgyRefreshing] = useState(false)
  const [showLegacyApi, setShowLegacyApi] = useState(false)

  // Worker & Lens executor routing state (models.yaml executors.*)
  const [workerExecutor, setWorkerExecutor] = useState<ExecutorChoice>('auto')
  const [lensExecutor, setLensExecutor] = useState<ExecutorChoice>('auto')

  // Shared save state & WidenAck
  const [saving, setSaving] = useState(false)
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [pendingAck, setPendingAck] = useState<{
    keys: string[]
    values: ModelsFormVal
    onSuccess?: () => void
  } | null>(null)

  const reloadVault = useCallback(async () => {
    const vault = bridge?.modelVault
    if (!vault) return
    try {
      const items = await vault.list()
      setVaultProfiles(items)
    } catch {
      // ignore vault read error in older builds
    }
  }, [])

  useEffect(() => {
    void reloadVault()
  }, [reloadVault])

  const syncToModelVault = useCallback(
    (nextValues: ModelsFormVal, addedSecret?: { keyRef: string; apiKey: string }) => {
      const vault = bridge?.modelVault
      if (!vault) return
      const endpointsObj = nextValues.endpoints ?? {}
      const tiersObj = nextValues.tiers ?? {}
      const endpoints: SaveModelProfileReq['endpoints'] = Object.entries(endpointsObj).map(([name, ep]) => ({
        name,
        base_url: ep.base_url,
        auth: ep.auth === 'x-api-key' ? 'x-api-key' : 'bearer',
        key_ref: ep.key_ref,
        ...(ep.api === 'anthropic' || ep.api === 'openai' ? { api: ep.api } : {}),
        ...(addedSecret && addedSecret.apiKey && ep.key_ref === addedSecret.keyRef ? { api_key: addedSecret.apiKey } : {}),
      }))
      if (endpoints.length === 0) return
      const tiers: SaveModelProfileReq['tiers'] = {}
      for (const [k, t] of Object.entries(tiersObj)) {
        if (!t?.endpoint || !t?.model) continue
        const priceObj = t.price && typeof t.price === 'object' ? (t.price as Record<string, unknown>) : null
        const price =
          priceObj && typeof priceObj.in === 'number' && typeof priceObj.out === 'number'
            ? {
                in: priceObj.in,
                out: priceObj.out,
                ...(typeof priceObj.cache_read === 'number' ? { cache_read: priceObj.cache_read } : {}),
                ...(typeof priceObj.cache_write === 'number' ? { cache_write: priceObj.cache_write } : {}),
              }
            : undefined
        const thinking_budget = typeof t.thinking_budget === 'number' ? t.thinking_budget : undefined
        tiers[k] = {
          endpoint: t.endpoint,
          model: t.model,
          ...(price ? { price } : {}),
          ...(thinking_budget !== undefined ? { thinking_budget } : {}),
        }
      }
      const firstEp = endpoints[0]?.name || '默认模型档案'
      const tierCount = Object.keys(tiers).length
      const label = tierCount > 0 ? `${firstEp} · ${tierCount} 档` : firstEp
      void vault.save({ label, endpoints, tiers }).then((r) => {
        if (r.ok) void reloadVault()
      }).catch(() => {})
    },
    [reloadVault],
  )

  const formValues = useMemo<ModelsFormVal>(() => {
    const v = formRes?.values
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as ModelsFormVal) : {}
  }, [formRes])

  const allEndpoints = useMemo(() => data?.endpoints ?? [], [data])
  const liveHarness = data?.harness
  const liveExecutors = data?.executors
  const isAgyActive = liveHarness?.kind === 'agy-acp'

  const localNode = useMemo(
    () => nodes.find((n) => n.data.id === 'local')?.data ?? nodes[0]?.data,
    [nodes],
  )
  const localProbes = useMemo(() => agentProbesOf(localNode), [localNode])
  const offlineReadyExecutors = useMemo(
    () => localProbes.filter((p) => p.available && p.offline).map((p) => p.kind),
    [localProbes],
  )

  useEffect(() => {
    const w = formValues.executors?.worker ?? liveExecutors?.worker ?? 'auto'
    const l = formValues.executors?.lens ?? liveExecutors?.lens ?? 'auto'
    setWorkerExecutor(w)
    setLensExecutor(l)
  }, [
    formValues.executors?.worker,
    formValues.executors?.lens,
    liveExecutors?.worker,
    liveExecutors?.lens,
  ])

  useEffect(() => {
    if (!liveHarness) return
    setHarnessKind(liveHarness.kind)
    setAgyModel(liveHarness.model || 'gemini-4-neon')
    setAgyThought(liveHarness.thought_level || 'high')
    setAgyTriageOn(liveHarness.triage_via_harness)
    setAgyTriageModel(liveHarness.triage_model || 'gemini-4-hydrogen-low')
    setAgySandbox(liveHarness.sandbox)
    setAgyIsolateGlobal(!liveHarness.include_default_customizations)
  }, [
    liveHarness?.kind,
    liveHarness?.model,
    liveHarness?.thought_level,
    liveHarness?.triage_via_harness,
    liveHarness?.triage_model,
    liveHarness?.sandbox,
    liveHarness?.include_default_customizations,
  ])

  const saveExecutorsConfig = async (override?: { worker?: ExecutorChoice; lens?: ExecutorChoice }) => {
    const nextWorker = override?.worker ?? workerExecutor
    const nextLens = override?.lens ?? lensExecutor
    setSaving(true)
    setLocalErr(null)
    try {
      const nextValues: ModelsFormVal = {
        ...formValues,
        executors: {
          ...(formValues.executors ?? {}),
          worker: nextWorker,
          lens: nextLens,
        },
      }
      await saveModelsValues(nextValues, undefined, () => {
        setWorkerExecutor(nextWorker)
        setLensExecutor(nextLens)
        reloadLenses()
        setToast(`已更新执行器路由（任务 Worker：${nextWorker} · 镜头：${nextLens}）`)
      })
    } finally {
      setSaving(false)
    }
  }

  const refreshAgyStatus = async () => {
    setAgyRefreshing(true)
    try {
      await conn.request('GET', '/api/v1/models', { query: { refresh: '1' } })
      reload()
      reloadForm()
    } finally {
      setAgyRefreshing(false)
    }
  }

  const saveHarnessConfig = async (overrideKind?: 'pi' | 'agy-acp') => {
    const targetKind = overrideKind ?? harnessKind
    setSaving(true)
    setLocalErr(null)
    try {
      const nextHarness: HarnessObj = {
        ...(formValues.harness ?? {}),
        kind: targetKind,
        model: agyModel.trim() || 'gemini-4-neon',
        thought_level: agyThought,
        triage_via_harness: agyTriageOn,
        triage_model: agyTriageModel.trim() || 'gemini-4-hydrogen-low',
        sandbox: agySandbox,
        include_default_customizations: !agyIsolateGlobal,
      }
      const nextValues: ModelsFormVal = {
        ...formValues,
        harness: nextHarness,
      }
      await saveModelsValues(nextValues, undefined, () => {
        setToast(
          targetKind === 'agy-acp'
            ? `已切换到 Antigravity（${nextHarness.model} · 分拣 ${nextHarness.triage_via_harness ? nextHarness.triage_model : '走 API'}），下一条对话立刻生效`
            : '已切回内置 Pi（API Key 模式），下一条对话立刻生效',
        )
      })
    } finally {
      setSaving(false)
    }
  }

  const needsInitialTiers = useMemo(() => {
    const t = formValues.tiers ?? {}
    return !t.chat?.endpoint || !t.work?.endpoint || !t.light?.endpoint
  }, [formValues])

  const refreshAll = () => {
    reload()
    reloadForm()
    reloadLenses()
  }

  const probeSavedEndpoint = useCallback(async (endpointName: string, openCatalog = true) => {
    setProbeMap((prev) => ({ ...prev, [endpointName]: { busy: true, res: prev[endpointName]?.res ?? null } }))
    const res = await runProbe({ endpoint: endpointName })
    if (res.ok) setCachedProbe(endpointName, res)
    setProbeMap((prev) => ({ ...prev, [endpointName]: { busy: false, res } }))
    if (res.ok && res.models.length > 0 && openCatalog) {
      setExpandedCatalog(endpointName)
      setCatalogSearch('')
    }
    return res
  }, [])

  // Auto-discover models when user opens Edit Tier modal and switches to an unprobed endpoint
  useEffect(() => {
    if (!editTier || !tierEp) return
    if (probeMap[tierEp] || getCachedProbe(tierEp)) return
    void probeSavedEndpoint(tierEp, false)
  }, [editTier, tierEp, probeMap, probeSavedEndpoint])

  const applyPreset = (id: string) => {
    const p = PROVIDER_PRESETS.find((x) => x.id === id)
    if (!p) return
    setPresetId(id)
    setEpName(p.endpointName)
    setEpUrl(p.base_url)
    setEpAuth(p.auth)
    setEpKeyRef(p.key_ref)
    setInitDefaultModel(p.defaultModel)
    setInitLightModel(p.lightModel)
    setModalProbe({ busy: false, res: null })
  }

  const openAddProvider = () => {
    setLocalErr(null)
    setEpApiKey('')
    setPresetRegion('all')
    setPresetSearch('')
    setModalProbe({ busy: false, res: null })
    applyPreset('anthropic')
    setInitTiers(needsInitialTiers)
    setProviderModal('add')
  }

  const openEditProvider = (ep: ModelsData['endpoints'][number]) => {
    setLocalErr(null)
    setEpApiKey('')
    setModalProbe({ busy: false, res: probeMap[ep.name]?.res ?? null })
    setPresetId('custom')
    setEpName(ep.name)
    setEpUrl(ep.base_url ?? '')
    setEpAuth(ep.auth === 'x-api-key' ? 'x-api-key' : 'bearer')
    setEpKeyRef(ep.key_ref ?? `${ep.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}_API_KEY`)
    setInitTiers(false)
    setProviderModal(ep.name)
  }

  const openEditTier = (t: ModelsData['tiers'][number]) => {
    setLocalErr(null)
    setTierModelSearch('')
    setEditTier(t.name)
    setTierEp(t.endpoint ?? allEndpoints[0]?.name ?? '')
    setTierModel(t.model ?? '')
  }

  const openBudgetModal = () => {
    const b = (formValues.budgets ?? {}) as Record<string, unknown>
    setDailyCostInput(b.daily_cost !== undefined ? String(b.daily_cost) : '')
    setRunTokensInput(b.run_output_tokens !== undefined ? String(b.run_output_tokens) : '60000')
    setLocalErr(null)
    setBudgetModal(true)
  }

  const testDraftProvider = async () => {
    const cleanUrl = epUrl.trim()
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
      setModalProbe({ busy: false, res: { ok: false, status: null, latency_ms: 0, path: null, models: [], error: '请先填写以 http:// 或 https:// 开头的 Base URL' } })
      return
    }
    setModalProbe({ busy: true, res: null })
    const savedEp =
      providerModal !== 'add' && providerModal !== 'closed' ? formValues.endpoints?.[providerModal] : undefined
    const canProbeSavedById =
      Boolean(savedEp) &&
      !epApiKey.trim() &&
      cleanUrl === (savedEp?.base_url ?? '') &&
      epAuth === (savedEp?.auth === 'x-api-key' ? 'x-api-key' : 'bearer')
    // Strict security contract: never send key_ref with arbitrary base_url!
    // Saved unchanged endpoint -> { endpoint } only; new/edited draft -> { base_url, auth, api_key? } only.
    const body: ModelProbeReq = canProbeSavedById
      ? { endpoint: providerModal }
      : {
          base_url: cleanUrl,
          auth: epAuth,
          ...(epApiKey.trim() ? { api_key: epApiKey.trim() } : {}),
        }
    const res = await runProbe(body)
    setModalProbe({ busy: false, res })
    if (res.ok && res.models.length > 0 && (initTiers || needsInitialTiers)) {
      // Smart-pick main (sonnet/opus/gpt/pro) and light (haiku/mini/flash) models from upstream catalog
      const ids = res.models.map((m) => m.id)
      if (!initDefaultModel || !ids.includes(initDefaultModel)) {
        const mainPick = ids.find((id) => /sonnet|opus|gpt-5|gpt-4|pro/i.test(id)) ?? ids[0]!
        setInitDefaultModel(mainPick)
      }
      if (!initLightModel || !ids.includes(initLightModel)) {
        const lightPick = ids.find((id) => /haiku|mini|flash|lite|small/i.test(id)) ?? ids[Math.min(1, ids.length - 1)]!
        setInitLightModel(lightPick)
      }
    }
  }

  const saveModelsValues = async (
    nextValues: ModelsFormVal,
    ack?: string[],
    onSuccess?: () => void,
  ): Promise<boolean> => {
    const hash = formRes?.hash ?? data?.hash ?? ''
    const r = await w5.saveConfigForm('models.yaml', nextValues, hash, ack)
    if (r.ok) {
      const stale = writes.refusal('config:models.yaml')
      if (stale) writes.dismiss(stale.id)
      setPendingAck(null)
      refreshAll()
      onSuccess?.()
      return true
    }
    const body = r.body as ConfigRefusedData | undefined
    if (body?.need_ack?.length) {
      // Handled explicitly in the WidenAck confirmation modal; don't show a duplicate refusal banner behind it
      const stale = writes.refusal('config:models.yaml')
      if (stale) writes.dismiss(stale.id)
      setPendingAck({ keys: body.need_ack, values: nextValues, onSuccess })
      return false
    }
    const fieldErr = body?.errors?.[0]?.message
    setLocalErr(fieldErr || body?.error || r.error || '保存 models.yaml 失败')
    return false
  }

  const submitProvider = async () => {
    const cleanName = epName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
    const cleanUrl = epUrl.trim()
    const cleanKeyRef = epKeyRef.trim().toUpperCase()
    if (!cleanName) { setLocalErr('请填写供应商名称（小写字母、数字、- 或 _）'); return }
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) { setLocalErr('请填写以 http:// 或 https:// 开头的 Base URL'); return }
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(cleanKeyRef)) { setLocalErr('密钥名称须为大写字母开头，仅含大写字母、数字与下划线'); return }

    const shouldInitTiers = initTiers || needsInitialTiers
    if (shouldInitTiers && !initDefaultModel.trim()) {
      setLocalErr('请填写或点击上方拉取的模型作为主力模型（首次保存须同时初始化 chat / work / light 三档）')
      return
    }

    setSaving(true)
    setLocalErr(null)

    const secretVal = epApiKey.trim()
    if (secretVal) {
      setEpApiKey('')
      const sr = await w5.setSecret(cleanKeyRef, secretVal)
      if (!sr.ok) {
        setSaving(false)
        setLocalErr(`写入密钥 ${cleanKeyRef} 失败：${sr.error}`)
        return
      }
    }

    const prevEndpoints = { ...(formValues.endpoints ?? {}) }
    if (providerModal !== 'add' && providerModal !== 'closed' && providerModal !== cleanName) {
      delete prevEndpoints[providerModal]
    }
    prevEndpoints[cleanName] = {
      ...(prevEndpoints[cleanName] ?? {}),
      base_url: cleanUrl,
      auth: epAuth,
      key_ref: cleanKeyRef,
    }

    const prevTiers = { ...(formValues.tiers ?? {}) }
    if (shouldInitTiers) {
      const mMain = initDefaultModel.trim()
      const mLight = initLightModel.trim() || mMain
      if (!prevTiers.chat?.endpoint) prevTiers.chat = { endpoint: cleanName, model: mMain }
      if (!prevTiers.work?.endpoint) prevTiers.work = { endpoint: cleanName, model: mMain }
      if (!prevTiers.light?.endpoint) prevTiers.light = { endpoint: cleanName, model: mLight }
    }

    const nextValues: ModelsFormVal = { ...formValues, endpoints: prevEndpoints, tiers: prevTiers }
    const onDone = () => {
      if (modalProbe.res?.ok) {
        setCachedProbe(cleanName, modalProbe.res)
        setProbeMap((prev) => ({ ...prev, [cleanName]: { busy: false, res: modalProbe.res } }))
        if (modalProbe.res.models.length > 0) setExpandedCatalog(cleanName)
      }
      syncToModelVault(nextValues, secretVal ? { keyRef: cleanKeyRef, apiKey: secretVal } : undefined)
      setProviderModal('closed')
      setToast(secretVal ? `已保存供应商 ${cleanName} 并安全写入密钥 ${cleanKeyRef}` : `已保存供应商 ${cleanName}`)
    }

    await saveModelsValues(nextValues, undefined, onDone)
    setSaving(false)
  }

  const deleteProvider = async (name: string) => {
    const usedByTier = Object.entries(formValues.tiers ?? {}).find(([, t]) => t?.endpoint === name)
    if (usedByTier) {
      setLocalErr(`端点 ${name} 正被 ${usedByTier[0]} 档位使用，请先将该档位切换到其他端点。`)
      return
    }
    const nextEndpoints = { ...(formValues.endpoints ?? {}) }
    delete nextEndpoints[name]
    const nextValues: ModelsFormVal = { ...formValues, endpoints: nextEndpoints }
    setSaving(true)
    setLocalErr(null)
    const ok = await saveModelsValues(nextValues)
    setSaving(false)
    if (ok) {
      syncToModelVault(nextValues)
      setToast(`已移除供应商 ${name}`)
    }
  }

  const quickAssignModelToTier = async (
    tierName: string,
    endpointName: string,
    modelId: string,
    afterSave?: () => void,
  ) => {
    setSaving(true)
    setLocalErr(null)
    const nextTiers = {
      ...(formValues.tiers ?? {}),
      [tierName]: {
        ...(formValues.tiers?.[tierName] ?? {}),
        endpoint: endpointName,
        model: modelId,
      },
    }
    const nextValues: ModelsFormVal = { ...formValues, tiers: nextTiers }
    await saveModelsValues(nextValues, undefined, () => {
      syncToModelVault(nextValues)
      setToast(`已将 ${tierName} 档位设为 ${endpointName} / ${modelId}`)
      afterSave?.()
    })
    setSaving(false)
  }

  const restoreFromVault = async (profileId: string) => {
    const vault = bridge?.modelVault
    if (!vault || vaultBusy) return
    setVaultBusy(true)
    setLocalErr(null)
    try {
      // Main process decrypts & writes directly to local-hub (zero plaintext API keys cross IPC!)
      const res = await vault.restoreToLocalHub(profileId)
      if (!res.ok) {
        setLocalErr(res.error || '恢复本机模型档案失败')
        return
      }
      setVaultManageOpen(false)
      setToast(`已由主进程安全恢复 ${res.endpointsCount} 个模型接入点与档位，无需重新填写`)
      refreshAll()
      void reloadVault()
      window.setTimeout(() => refreshAll(), 900)
    } catch (e) {
      setLocalErr(e instanceof Error ? e.message : '恢复本机模型档案失败')
    } finally {
      setVaultBusy(false)
    }
  }

  const removeVaultProfile = async (profileId: string) => {
    const vault = bridge?.modelVault
    if (!vault || vaultBusy) return
    setVaultBusy(true)
    try {
      await vault.remove(profileId)
      await reloadVault()
      setToast('已从本机 Keychain 档案库移除该模型档案')
    } finally {
      setVaultBusy(false)
    }
  }

  const submitTier = async () => {
    if (!editTier) return
    const m = tierModel.trim()
    if (!tierEp) { setLocalErr('请先添加一个供应商端点'); return }
    if (!m) { setLocalErr('请填写或选择模型名称'); return }
    await quickAssignModelToTier(editTier, tierEp, m, () => setEditTier(null))
  }

  const submitBudgets = async () => {
    const nextBudgets: Record<string, unknown> = { ...(formValues.budgets ?? {}) }
    if (dailyCostInput.trim()) {
      const n = Number(dailyCostInput)
      if (!Number.isFinite(n) || n <= 0) { setLocalErr('每日费用提醒线须为正数'); return }
      nextBudgets.daily_cost = n
    } else {
      delete nextBudgets.daily_cost
    }
    if (runTokensInput.trim()) {
      const n = Number(runTokensInput)
      if (!Number.isInteger(n) || n <= 0) { setLocalErr('单轮最大输出 Token 须为正整数'); return }
      nextBudgets.run_output_tokens = n
    }
    setSaving(true)
    setLocalErr(null)
    await saveModelsValues({ ...formValues, budgets: nextBudgets }, undefined, () => {
      setBudgetModal(false)
      setToast('已更新预算边界')
    })
    setSaving(false)
  }

  const budgetsEntries =
    data?.budgets && typeof data.budgets === 'object' && !Array.isArray(data.budgets)
      ? Object.entries(data.budgets as Record<string, unknown>)
      : []

  const tierDiscoveredModels: DiscoveredModel[] = useMemo(() => {
    const list = probeMap[tierEp]?.res?.models ?? []
    const q = tierModelSearch.trim().toLowerCase()
    if (!q) return list
    return list.filter((m) => m.id.toLowerCase().includes(q) || (m.name?.toLowerCase().includes(q) ?? false))
  }, [probeMap, tierEp, tierModelSearch])

  const presetFallbackModels = useMemo(() => {
    const matched = findProviderPreset(tierEp)
    return matched?.models.length ? matched.models : ['claude-sonnet-4-5', 'gpt-5', 'gemini-2.5-pro', 'deepseek-chat']
  }, [tierEp])

  const activePreset = useMemo(() => PROVIDER_PRESETS.find((p) => p.id === presetId), [presetId])

  const filteredPresets = useMemo(() => {
    const q = presetSearch.trim().toLowerCase()
    return PROVIDER_PRESETS.filter((p) => {
      if (presetRegion !== 'all' && p.region !== presetRegion) return false
      if (!q) return true
      return (
        p.label.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.endpointName.toLowerCase().includes(q)
      )
    })
  }, [presetRegion, presetSearch])

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="主引擎与模型"
        description="按需选择主 Agent 运行引擎：直接用本机 Antigravity (agy) 订阅免填 API Key，或使用内置 Pi 接入自定义模型端点。"
        actions={
          <>
            <button
              type="button"
              onClick={refreshAll}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              <Icon name="refresh" size={12} />
              <span>刷新</span>
            </button>
            {harnessKind === 'pi' || showLegacyApi ? (
              <button
                type="button"
                data-testid="add-provider-btn"
                onClick={openAddProvider}
                className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
              >
                <Icon name="plus" size={12} />
                <span>添加供应商</span>
              </button>
            ) : null}
          </>
        }
      />

      {toast ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)] flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <Icon name="close" size={12} />
          </button>
        </div>
      ) : null}

      {localErr ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
          {localErr}
        </div>
      ) : null}
      <RefusalBanner op={cfgRefusal} />

      {loading && !data ? (
        <div className="text-xs text-[var(--ink-tertiary)]">加载模型与供应商配置…</div>
      ) : !data ? (
        <EmptyCard
          icon="cpu"
          title="尚未连上主节点"
          description="完成设备配对后，可直接在这里添加供应商、测试连通、拉取模型目录并一键分配给各档位。"
        />
      ) : (
        <>
          {/* 0a. Selectable Main Agent Harness (Antigravity Subscription vs Embedded Pi API) */}
          <SettingsSection
            title="主 Agent 运行引擎（Harness）"
            description="通过官方 ACP 协议直接让原版 Antigravity (agy) 运行并复用你的订阅额度；UnTread 仅提供界面、MCP 工具桥接、记忆与审批闸门。"
            actions={
              <button
                type="button"
                disabled={agyRefreshing}
                onClick={() => void refreshAgyStatus()}
                className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1"
              >
                <Icon name="refresh" size={11} className={agyRefreshing ? 'animate-spin' : ''} />
                <span>{agyRefreshing ? '检测中…' : '检测本机 agy'}</span>
              </button>
            }
          >
            <div className="p-4 flex flex-col gap-4" data-testid="harness-selector-card">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <SegmentedControl
                  value={harnessKind}
                  onChange={(v) => setHarnessKind(v as 'pi' | 'agy-acp')}
                  options={[
                    { value: 'agy-acp', label: 'Antigravity（agy 订阅）' },
                    { value: 'pi', label: '内置 Pi（API Key）' },
                  ]}
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  {liveHarness?.agy_available ? (
                    <StatusPill tone="ok" dot>
                      agy {liveHarness.agy_version || ''} · 本机订阅就绪
                    </StatusPill>
                  ) : (
                    <StatusPill tone="warn" dot>
                      未检测到本机 agy
                    </StatusPill>
                  )}
                  <StatusPill tone={isAgyActive ? 'accent' : 'neutral'}>
                    当前生效：{isAgyActive ? 'Antigravity 订阅' : '内置 Pi'}
                  </StatusPill>
                </div>
              </div>

              {harnessKind === 'agy-acp' ? (
                <div className="flex flex-col gap-3.5 pt-2 border-t border-[var(--border-subtle)]">
                  {!liveHarness?.agy_available ? (
                    <div className="px-3 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/25 text-xs text-[var(--status-warn)] leading-relaxed">
                      主节点宿主机未在 PATH 中找到 <code className="font-mono">agy</code>。请先安装 Antigravity CLI 并运行一次 <code className="font-mono">agy</code> 完成官方登录，再点右上角「检测本机 agy」。
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-medium text-[var(--ink-primary)]">主对话默认模型</label>
                      <SelectField value={agyModel} onChange={setAgyModel} ariaLabel="主对话默认模型">
                        {(liveHarness?.agy_models?.length
                          ? liveHarness.agy_models
                          : [
                              { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
                              { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
                              { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
                              { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
                              { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
                            ]
                        ).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.id})
                          </option>
                        ))}
                      </SelectField>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-medium text-[var(--ink-primary)]">默认思考深度</label>
                      <SegmentedControl
                        value={agyThought}
                        onChange={(v) => setAgyThought(v as 'low' | 'medium' | 'high' | 'xhigh')}
                        options={[
                          { value: 'low', label: '低' },
                          { value: 'medium', label: '中' },
                          { value: 'high', label: '高' },
                          { value: 'xhigh', label: '极高' },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/45 p-3 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--ink-primary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={agyTriageOn}
                          onChange={(e) => setAgyTriageOn(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>高频分拣与后台轻任务也走 agy 订阅（推荐 Hydrogen）</span>
                      </label>
                      {agyTriageOn ? (
                        <div className="w-56">
                          <SelectField value={agyTriageModel} onChange={setAgyTriageModel} ariaLabel="分拣模型">
                            <option value="gemini-4-hydrogen-low">Gemini 4 Hydrogen (Low · 推荐)</option>
                            <option value="gemini-4-hydrogen-medium">Gemini 4 Hydrogen (Medium)</option>
                            <option value="gemini-4-carbon-low">Gemini 4 Carbon (Low)</option>
                          </SelectField>
                        </div>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-[var(--ink-tertiary)] leading-relaxed">
                      开启后，飞书消息分拣、承诺检测与轻量整理会复用一个常驻的 <code className="font-mono">agy --input-format stream-json</code> 暖进程，零额外 API 账单。
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
                    <div className="flex items-center gap-4 flex-wrap text-xs text-[var(--ink-secondary)]">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={agySandbox}
                          onChange={(e) => setAgySandbox(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>启用终端沙箱（--sandbox）</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={agyIsolateGlobal}
                          onChange={(e) => setAgyIsolateGlobal(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>隔离全局编程插件（保持纯粹陪伴人设）</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      data-testid="save-harness-btn"
                      disabled={saving || Boolean(cfgBusy)}
                      onClick={() => void saveHarnessConfig('agy-acp')}
                      className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                    >
                      {saving ? '保存中…' : isAgyActive ? '保存 Antigravity 设置' : '启用 Antigravity 订阅'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--ink-secondary)]">
                  <span>内置 Pi 模式使用下方自定义的 API 供应商端点与四档模型映射。</span>
                  {isAgyActive ? (
                    <button
                      type="button"
                      data-testid="save-harness-btn"
                      disabled={saving || Boolean(cfgBusy)}
                      onClick={() => void saveHarnessConfig('pi')}
                      className="ut-btn-sec px-3 py-1.5 text-xs font-medium"
                    >
                      {saving ? '切换中…' : '切回内置 Pi 模式'}
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </SettingsSection>

          {/* 0b. Worker & Lens Executor Routing + Local Node Executor Probes */}
          <SettingsSection
            title="任务与镜头执行器（Worker / Lens 路由）"
            description="自由指定后台派活任务（Worker）和受限断网镜头（六爻 / 紫微）由哪个本机执行器运行；单次派活仍可在「办事 › 任务与节点」按需覆盖。"
            actions={
              <div className="flex items-center gap-1.5 flex-wrap">
                {localNode ? (
                  <StatusPill tone={localNode.status === 'online' ? 'ok' : 'warn'} dot>
                    本机节点：{nodeStatusText(localNode.status)}
                  </StatusPill>
                ) : (
                  <StatusPill tone="warn" dot>
                    本机节点未连接
                  </StatusPill>
                )}
                {lensesRes?.executor ? (
                  <StatusPill tone={lensesRes.executor.ready ? 'ok' : 'warn'} dot>
                    {lensesRes.executor.ready
                      ? `镜头就绪 · ${lensesRes.executor.active ?? lensesRes.executor.configured}`
                      : '镜头待切换执行器'}
                  </StatusPill>
                ) : null}
              </div>
            }
          >
            <div className="p-4 flex flex-col gap-4" data-testid="executor-routing-card">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[var(--ink-primary)]">默认任务 Worker</label>
                  <SelectField
                    value={workerExecutor}
                    onChange={(v) => setWorkerExecutor(v as ExecutorChoice)}
                    ariaLabel="默认任务 Worker"
                  >
                    <option value="auto">自动（优先匹配主引擎并按可用执行器回退）</option>
                    <option value="agy">Antigravity (agy)</option>
                    <option value="claude">Claude Code (claude)</option>
                    <option value="codex">Codex (codex)</option>
                    <option value="pi">Pi (pi)</option>
                  </SelectField>
                  <span className="text-[11px] text-[var(--ink-tertiary)]">
                    未单次指定执行器时，派活任务优先交给它执行。
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[var(--ink-primary)]">镜头（六爻 / 紫微）执行器</label>
                  <SelectField
                    value={lensExecutor}
                    onChange={(v) => setLensExecutor(v as ExecutorChoice)}
                    ariaLabel="镜头执行器"
                  >
                    <option value="auto">自动（优先可用受限断网执行器）</option>
                    <option value="agy">Antigravity (agy · 支持断网受限模式)</option>
                    <option value="claude">Claude Code (claude · 支持断网受限模式)</option>
                    <option value="codex">Codex (codex · 暂不支持断网镜头)</option>
                    <option value="pi">Pi (pi · 暂不支持断网镜头)</option>
                  </SelectField>
                  <span className="text-[11px] text-[var(--ink-tertiary)]">
                    镜头含生辰与私人记录，仅支持具备断网受限模式的执行器（agy / claude）。
                  </span>
                </div>
              </div>

              {lensExecutor === 'codex' || lensExecutor === 'pi' ? (
                <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/25 text-xs text-[var(--status-warn)] leading-relaxed">
                  {lensExecutor} 暂不支持断网受限模式（仅允许 kb_read / submit_reading），保存后镜头解读将保持排队；建议选择「自动」、agy 或 claude。
                </div>
              ) : null}

              {lensesRes?.executor && !lensesRes.executor.ready && lensesRes.executor.reason ? (
                <div
                  data-testid="lens-executor-blocked-banner"
                  className="px-3 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/30 text-xs text-[var(--ink-primary)] flex items-start justify-between gap-3 flex-wrap"
                >
                  <div className="flex-1 min-w-[200px] leading-relaxed">
                    <div className="font-medium text-[var(--status-warn)] mb-0.5">当前镜头执行器未就绪</div>
                    <div className="text-[var(--ink-secondary)]">{lensesRes.executor.reason}</div>
                  </div>
                  {offlineReadyExecutors.length > 0 ? (
                    <button
                      type="button"
                      disabled={saving || Boolean(cfgBusy)}
                      onClick={() => void saveExecutorsConfig({ lens: offlineReadyExecutors[0] as ExecutorChoice })}
                      className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
                    >
                      一键切到 {offlineReadyExecutors[0]}
                    </button>
                  ) : null}
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--ink-tertiary)]">
                  当前生效：Worker <code className="font-mono text-[var(--ink-primary)]">{liveExecutors?.worker ?? 'auto'}</code> · 镜头{' '}
                  <code className="font-mono text-[var(--ink-primary)]">{liveExecutors?.lens ?? 'auto'}</code>
                  {lensesRes?.executor?.active ? (
                    <span>（实际运行：<code className="font-mono text-[var(--ink-primary)]">{lensesRes.executor.active}</code>）</span>
                  ) : null}
                </div>
                <button
                  type="button"
                  data-testid="save-executors-btn"
                  disabled={saving || Boolean(cfgBusy)}
                  onClick={() => void saveExecutorsConfig()}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  {saving ? '保存中…' : '保存执行器路由'}
                </button>
              </div>

              {/* Local Node Executor Probe Matrix */}
              <div className="flex flex-col gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">
                  本机节点执行器探测状态（{localNode?.name ?? '本机'}）
                </div>
                {localProbes.length === 0 ? (
                  <div className="px-3 py-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/65 text-xs text-[var(--ink-tertiary)]">
                    尚未收到本机节点探测报告；本机节点连接后会自动回报 agy / claude / codex / pi 的安装与可用原因。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2" data-testid="executor-probe-grid">
                    {localProbes.map((p) => {
                      const meta = EXECUTOR_LABELS[p.kind]
                      return (
                        <div
                          key={p.kind}
                          className="p-3 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 flex flex-col gap-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono text-xs font-semibold text-[var(--ink-primary)]">
                                {meta?.name ?? p.kind}
                              </span>
                              {p.version ? (
                                <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">
                                  {/^\d/.test(p.version) ? `v${p.version}` : p.version}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {p.offline ? (
                                <StatusPill tone="accent">支持断网镜头</StatusPill>
                              ) : null}
                              <StatusPill tone={p.available ? 'ok' : 'warn'} dot>
                                {p.available ? '就绪' : '未就绪'}
                              </StatusPill>
                            </div>
                          </div>
                          {p.available ? (
                            <div className="text-[11px] text-[var(--ink-tertiary)] truncate">
                              {p.bin ? <span className="font-mono">{p.bin}</span> : (meta?.desc ?? '已就绪')}
                            </div>
                          ) : (
                            <div className="text-[11px] text-[var(--ink-secondary)] leading-relaxed">
                              {p.reason || '当前不可用'}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </SettingsSection>

          {harnessKind === 'agy-acp' && !showLegacyApi ? (
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-secondary)]">
              <span>当前使用本机 Antigravity 订阅，无需配置第三方 API Key 与供应商端点。</span>
              <button
                type="button"
                onClick={() => setShowLegacyApi(true)}
                className="ut-btn-ghost px-2.5 py-1 text-xs shrink-0"
              >
                展开传统 API 端点配置（{allEndpoints.length}）
              </button>
            </div>
          ) : null}

          {harnessKind === 'pi' || showLegacyApi ? (
            <>
          {/* 0. Local Keychain Model Vault (One-Click Restore or Compact Saved Bar) */}
          {vaultProfiles.length > 0 ? (
            allEndpoints.length === 0 || needsInitialTiers ? (
              (() => {
                const top = vaultProfiles[0]!
                const firstEp = top.endpoints[0]?.name || top.label
                const tierCount = Object.keys(top.tiers).length
                return (
                  <div
                    data-testid="model-vault-restore-card"
                    className="rounded-[var(--r-card)] border border-[var(--accent)]/35 bg-[var(--accent-soft)]/40 p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Icon name="key" size={15} className="text-[var(--accent)] shrink-0" />
                          <span className="text-[14px] font-semibold text-[var(--ink-primary)]">
                            检测到本机已保存的模型档案（{firstEp}{tierCount > 0 ? ` · ${tierCount} 档` : ''}）
                          </span>
                          <StatusPill tone="accent">Keychain 加密</StatusPill>
                        </div>
                        <p className="text-xs text-[var(--ink-secondary)] mt-1 leading-relaxed">
                          升级客户端、重装或切换主节点后无需重新填写供应商地址与 API Key，一键即可将全部接入点、档位与加密密钥恢复到当前主节点。
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-testid="model-vault-restore-btn"
                          disabled={vaultBusy || saving}
                          onClick={() => void restoreFromVault(top.id)}
                          className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                        >
                          {vaultBusy ? '正在恢复…' : '一键恢复到当前主节点'}
                        </button>
                        <button
                          type="button"
                          disabled={vaultBusy}
                          onClick={() => void removeVaultProfile(top.id)}
                          className="ut-btn-ghost px-2.5 py-1.5 text-xs text-[var(--ink-tertiary)] hover:text-[var(--status-danger)]"
                        >
                          移除
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-secondary)]">
                      {top.endpoints.map((ep) => (
                        <span
                          key={ep.name}
                          className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono"
                        >
                          {ep.name} · {ep.base_url}{ep.has_secret ? ' · 含密钥' : ''}
                        </span>
                      ))}
                      {Object.entries(top.tiers).map(([tier, cfg]) => (
                        <span
                          key={tier}
                          className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] font-mono"
                        >
                          {tier}: {cfg.model}
                        </span>
                      ))}
                    </div>
                  </div>
                )
              })()
            ) : (
              <div
                data-testid="model-vault-saved-bar"
                className="rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)] min-w-0">
                    <Icon name="shield" size={14} className="text-[var(--status-ok)] shrink-0" />
                    <span>本机已加密记住这套模型配置（升级或切主节点可一键恢复）</span>
                    <StatusPill tone="neutral">{vaultProfiles.length} 份档案</StatusPill>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVaultManageOpen((v) => !v)}
                    className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1 shrink-0"
                  >
                    <span>{vaultManageOpen ? '收起' : '管理档案'}</span>
                    <Icon name={vaultManageOpen ? 'chevronDown' : 'chevron'} size={12} />
                  </button>
                </div>
                {vaultManageOpen ? (
                  <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
                    {vaultProfiles.map((p) => {
                      const tierCount = Object.keys(p.tiers).length
                      return (
                        <div
                          key={p.id}
                          className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/65 flex items-center justify-between gap-3 flex-wrap text-xs"
                        >
                          <div className="min-w-0 flex flex-col gap-0.5">
                            <div className="font-medium text-[var(--ink-primary)] flex items-center gap-2 flex-wrap">
                              <span>{p.label}</span>
                              <span className="text-[11px] font-normal text-[var(--ink-tertiary)]">
                                {p.endpoints.length} 端点 · {tierCount} 档 · 更新于 {fmtTime(p.savedAt)}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-[var(--ink-tertiary)] truncate">
                              {p.endpoints.map((ep) => `${ep.name} (${ep.base_url})`).join(' · ')}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={vaultBusy || saving}
                              onClick={() => void restoreFromVault(p.id)}
                              className="ut-btn-sec px-2.5 py-1 text-[11px]"
                            >
                              覆盖恢复
                            </button>
                            <button
                              type="button"
                              disabled={vaultBusy}
                              onClick={() => void removeVaultProfile(p.id)}
                              className="ut-btn-ghost px-2 py-1 text-[11px] text-[var(--status-danger)]"
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          ) : null}

          {/* 1. Providers / Endpoints with live Test + Fetch Models + Catalog */}
          <SettingsSection
            title={`供应商端点（${allEndpoints.length}）`}
            description="点击「测试并拉取模型」由主节点用本地密钥直连上游验证连通性并获取可用模型列表。"
            actions={
              <button type="button" onClick={openAddProvider} className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1">
                <Icon name="plus" size={11} />
                <span>新增端点</span>
              </button>
            }
          >
            {allEndpoints.length === 0 ? (
              <div className="p-5">
                <EmptyCard
                  icon="server"
                  title="还没有配置模型供应商"
                  description="点击下方按钮添加供应商，支持保存前先测试连通性并直接从上游拉取模型列表。"
                  action={
                    <button type="button" onClick={openAddProvider} className="ut-btn-primary px-4 py-1.5 text-xs font-medium">
                      + 添加第一个供应商
                    </button>
                  }
                />
              </div>
            ) : (
              allEndpoints.map((ep) => {
                const probe = probeMap[ep.name]
                const isCatalogOpen = expandedCatalog === ep.name && Boolean(probe?.res?.ok)
                const filteredModels = (probe?.res?.models ?? []).filter((m) => {
                  const q = catalogSearch.trim().toLowerCase()
                  return !q || m.id.toLowerCase().includes(q) || (m.name?.toLowerCase().includes(q) ?? false)
                })

                return (
                  <SettingsRow
                    key={ep.name}
                    icon="server"
                    title={ep.name}
                    badge={
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <StatusPill tone={ep.key_set ? 'ok' : 'warn'} dot>
                          {ep.key_set ? '密钥就绪' : '缺少密钥'}
                        </StatusPill>
                        {ep.auth ? <StatusPill tone="neutral">{ep.auth}</StatusPill> : null}
                        {probe?.res ? (
                          probe.res.ok ? (
                            <StatusPill tone="ok" dot>
                              连通 · {probe.res.latency_ms}ms · {probe.res.models.length} 模型
                            </StatusPill>
                          ) : (
                            <StatusPill tone="danger" dot>
                              测试失败{probe.res.status ? ` (${probe.res.status})` : ''}
                            </StatusPill>
                          )
                        ) : null}
                      </div>
                    }
                    description={
                      <span className="font-mono">
                        {ep.base_url || '未填地址'}
                        {ep.key_ref ? ` · 引用 ${ep.key_ref}` : ''}
                      </span>
                    }
                    control={
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {!ep.key_set && ep.key_ref ? (
                          <button
                            type="button"
                            onClick={() => onJumpSecret(ep.key_ref!)}
                            className="ut-btn-primary px-2.5 py-1 text-xs font-medium"
                          >
                            填密钥
                          </button>
                        ) : null}
                        <button
                          type="button"
                          data-testid={`probe-endpoint-${ep.name}`}
                          disabled={Boolean(probe?.busy)}
                          onClick={() => void probeSavedEndpoint(ep.name, true)}
                          className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1"
                        >
                          <Icon name="refresh" size={11} className={probe?.busy ? 'animate-spin' : ''} />
                          <span>{probe?.busy ? '探测中…' : '测试并拉取模型'}</span>
                        </button>
                        <button type="button" onClick={() => openEditProvider(ep)} className="ut-btn-ghost px-2 py-1 text-xs">
                          编辑
                        </button>
                        <button
                          type="button"
                          disabled={saving || Boolean(cfgBusy)}
                          onClick={() => void deleteProvider(ep.name)}
                          className="ut-btn-ghost px-2 py-1 text-xs text-[var(--status-danger)]"
                        >
                          删除
                        </button>
                      </div>
                    }
                  >
                    {/* Probe error feedback */}
                    {probe?.res && !probe.res.ok && probe.res.error ? (
                      <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)] break-words">
                        {probe.res.error}
                      </div>
                    ) : null}

                    {/* Expandable Discovered Models Catalog with Search & One-Click Tier Assign */}
                    {probe?.res?.ok ? (
                      <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 overflow-hidden">
                        <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70">
                          <button
                            type="button"
                            onClick={() => setExpandedCatalog(isCatalogOpen ? null : ep.name)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-primary)]"
                          >
                            <Icon name={isCatalogOpen ? 'chevronDown' : 'chevron'} size={12} />
                            <span>已拉取可用模型（{probe.res.models.length}）</span>
                          </button>
                          {isCatalogOpen ? (
                            <div className="flex items-center gap-1.5 px-2 py-1 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] w-52">
                              <Icon name="search" size={11} className="text-[var(--ink-tertiary)]" />
                              <input
                                type="text"
                                value={catalogSearch}
                                onChange={(e) => setCatalogSearch(e.target.value)}
                                placeholder="筛选模型 ID…"
                                className="flex-1 min-w-0 bg-transparent text-[11px] focus:outline-none"
                              />
                            </div>
                          ) : null}
                        </div>

                        {isCatalogOpen ? (
                          filteredModels.length === 0 ? (
                            <div className="px-3 py-4 text-xs text-[var(--ink-tertiary)] text-center">
                              {probe.res.models.length === 0 ? '上游连通成功，但未返回模型目录（可在档位配置中手动输入模型名）' : '没有匹配的模型'}
                            </div>
                          ) : (
                            <div className="max-h-[240px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                              {filteredModels.slice(0, 80).map((m) => (
                                <div key={m.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[var(--bg-surface)]/80">
                                  <div className="min-w-0">
                                    <div className="font-mono text-[var(--ink-primary)] truncate">{m.id}</div>
                                    {m.name ? <div className="text-[11px] text-[var(--ink-tertiary)] truncate">{m.name}</div> : null}
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {ASSIGNABLE_TIERS.map((tn) => {
                                      const active = formValues.tiers?.[tn]?.endpoint === ep.name && formValues.tiers?.[tn]?.model === m.id
                                      return (
                                        <button
                                          key={tn}
                                          type="button"
                                          disabled={saving}
                                          onClick={() => void quickAssignModelToTier(tn, ep.name, m.id)}
                                          className={`px-1.5 py-0.5 rounded-[var(--r-micro)] text-[10.5px] font-mono border transition-colors ${
                                            active
                                              ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-transparent'
                                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                                          }`}
                                          title={`设为 ${tn} 档位模型`}
                                        >
                                          {tn}
                                        </button>
                                      )
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )
                        ) : null}
                      </div>
                    ) : null}
                  </SettingsRow>
                )
              })
            )}
          </SettingsSection>

          {/* 2. Tier Model Routing */}
          <SettingsSection
            title="角色分档模型"
            description="点击「配置」选择供应商并直接从上游实时拉取的模型列表中搜索选用。"
          >
            {data.tiers.map((t) => {
              const info = TIER_DESC[t.name] ?? { label: t.name, short: t.name, desc: '自定义模型档位' }
              return (
                <SettingsRow
                  key={t.name}
                  icon="cpu"
                  title={info.label}
                  badge={
                    <div className="flex items-center gap-1.5">
                      {t.endpoint ? <StatusPill tone="accent">{t.endpoint}</StatusPill> : null}
                      <span className="text-[11px] font-mono ut-num text-[var(--ink-tertiary)]">
                        今日 ${t.today.toFixed(3)}
                      </span>
                    </div>
                  }
                  description={info.desc}
                  control={
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-[var(--ink-primary)] px-2.5 py-1 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                        {t.model || '未指定'}
                      </span>
                      <button
                        type="button"
                        data-testid={`edit-tier-${t.name}`}
                        onClick={() => openEditTier(t)}
                        className="ut-btn-sec px-2.5 py-1 text-xs"
                      >
                        配置
                      </button>
                    </div>
                  }
                />
              )
            })}
          </SettingsSection>

          {/* 3. Budgets */}
          <SettingsSection
            title="预算与输出边界"
            description="触及提醒线时发出告警，仅由你本人修改。"
            actions={
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={openBudgetModal} className="ut-btn-sec px-2.5 py-1 text-xs">
                  编辑预算
                </button>
                <button type="button" onClick={() => onJumpConfig('models.yaml')} className="ut-btn-ghost px-2.5 py-1 text-xs">
                  打开 models.yaml
                </button>
              </div>
            }
          >
            {budgetsEntries.length === 0 ? (
              <SettingsRow title="暂无自定义预算线" description="点击右上角「编辑预算」可设定每日费用提醒线与单轮输出上限。" />
            ) : (
              budgetsEntries.map(([k, v]) => (
                <SettingsRow
                  key={k}
                  title={BUDGET_LABEL[k] ?? k}
                  badge={BUDGET_LABEL[k] ? <span className="font-mono text-[11px] text-[var(--ink-tertiary)]">{k}</span> : null}
                  control={<span className="font-mono text-xs font-semibold ut-num text-[var(--ink-primary)]">{formatBudgetVal(v)}</span>}
                />
              ))
            )}
          </SettingsSection>
          </>
          ) : null}
        </>
      )}

      {/* Add / Edit Provider Modal (with LIVE pre-save Test Connection & Fetch Models!) */}
      <ModalSheet
        open={providerModal !== 'closed'}
        title={providerModal === 'add' ? '添加模型供应商' : `编辑供应商 · ${providerModal}`}
        subtitle="自动识别 Anthropic 与 OpenAI 兼容双协议；Ollama / LM Studio 本地端点免填 API Key 也可直接测试保存"
        width="640px"
        onClose={() => setProviderModal('closed')}
      >
        <div className="flex flex-col gap-4">
          {providerModal === 'add' ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">
                  选择供应商预设（{filteredPresets.length}）
                </div>
                <div className="flex items-center gap-1.5">
                  <SegmentedControl<'all' | ProviderRegion>
                    size="xs"
                    value={presetRegion}
                    onChange={setPresetRegion}
                    options={[
                      { value: 'all', label: '全部' },
                      { value: 'global', label: '国际' },
                      { value: 'cn', label: '国内' },
                      { value: 'local', label: '本地' },
                    ]}
                  />
                  <input
                    type="text"
                    value={presetSearch}
                    onChange={(e) => setPresetSearch(e.target.value)}
                    placeholder="搜索预设…"
                    className="w-28 px-2 py-1 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-[120px] overflow-y-auto pr-0.5">
                {filteredPresets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`provider-preset-${p.id}`}
                    onClick={() => applyPreset(p.id)}
                    className={`px-2.5 py-1 rounded-[var(--r-inset)] border text-xs transition-colors ${
                      presetId === p.id
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {activePreset?.docsUrl ? (
                <div className="flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
                  <span>
                    推荐主力：<code className="font-mono">{activePreset.defaultModel || '自定义'}</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => askLink(classifyLink(activePreset.docsUrl!), `${activePreset.label} API Key`)}
                    className="text-[var(--accent)] hover:underline inline-flex items-center gap-1"
                  >
                    <span>去 {activePreset.label} 获取 API Key</span>
                    <Icon name="external" size={11} />
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">端点名称（标识符）</label>
              <input
                type="text"
                value={epName}
                onChange={(e) => setEpName(e.target.value)}
                placeholder="例如 anthropic / openrouter"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">认证方式</label>
              <SegmentedControl<'bearer' | 'x-api-key'>
                value={epAuth}
                onChange={setEpAuth}
                options={[
                  { value: 'bearer', label: 'Bearer Token' },
                  { value: 'x-api-key', label: 'x-api-key' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">API Base URL</label>
            <input
              type="text"
              data-testid="provider-url-input"
              value={epUrl}
              onChange={(e) => setEpUrl(e.target.value)}
              placeholder="https://api.anthropic.com"
              className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">引用密钥名（secrets.env）</label>
              <input
                type="text"
                value={epKeyRef}
                onChange={(e) => setEpKeyRef(e.target.value.toUpperCase())}
                placeholder="ANTHROPIC_API_KEY"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs uppercase focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">
                API Key 明文（Ollama / LM Studio 本地端点可留空）
              </label>
              <input
                type="password"
                data-testid="provider-key-input"
                autoComplete="off"
                value={epApiKey}
                onChange={(e) => setEpApiKey(e.target.value)}
                placeholder="sk-…（本地无密钥或复用已存密钥请留空）"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {/* Pre-Save Live Connectivity Test & Model Discovery Strip */}
          <div className="p-3 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-[var(--ink-secondary)]">
                保存前可先验证地址与 API Key，并从上游拉取真实模型列表
              </div>
              <button
                type="button"
                data-testid="modal-test-provider-btn"
                disabled={modalProbe.busy}
                onClick={() => void testDraftProvider()}
                className="ut-btn-sec px-3 py-1 text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
              >
                <Icon name="refresh" size={11} className={modalProbe.busy ? 'animate-spin' : ''} />
                <span>{modalProbe.busy ? '正在测试…' : '测试连接并拉取模型'}</span>
              </button>
            </div>

            {modalProbe.res ? (
              modalProbe.res.ok ? (
                <div data-testid="modal-probe-ok" className="text-xs text-[var(--status-ok)] flex flex-col gap-1.5">
                  <div className="font-medium">
                    ✓ 连接成功（HTTP {modalProbe.res.status} · {modalProbe.res.latency_ms}ms · 拉取到 {modalProbe.res.models.length} 个模型）
                  </div>
                  {modalProbe.res.models.length > 0 ? (
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pt-0.5">
                      {modalProbe.res.models.slice(0, 24).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setInitDefaultModel(m.id)}
                          className={`px-2 py-0.5 rounded-[var(--r-micro)] font-mono text-[10.5px] border ${
                            initDefaultModel === m.id
                              ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-transparent'
                              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--accent)]'
                          }`}
                        >
                          {m.id}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div data-testid="modal-probe-err" className="text-xs text-[var(--status-danger)] break-words">
                  ✕ {modalProbe.res.error}
                </div>
              )
            ) : null}
          </div>

          {providerModal === 'add' ? (
            <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/50 border border-[var(--border-subtle)] flex flex-col gap-2.5">
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={initTiers || needsInitialTiers}
                  disabled={needsInitialTiers}
                  onChange={(e) => setInitTiers(e.target.checked)}
                />
                <span>
                  {needsInitialTiers
                    ? '同时初始化默认三档（chat / work / light，首次添加必填）'
                    : '同时将未配置的默认档位（chat / work / light）指向该供应商'}
                </span>
              </label>
              {initTiers || needsInitialTiers ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10.5px] text-[var(--ink-tertiary)] mb-1">主力模型（chat / work）</div>
                    <input
                      type="text"
                      value={initDefaultModel}
                      onChange={(e) => setInitDefaultModel(e.target.value)}
                      placeholder="点击上方拉取的模型或手填"
                      className="w-full px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <div>
                    <div className="text-[10.5px] text-[var(--ink-tertiary)] mb-1">轻量模型（light 分拣）</div>
                    <input
                      type="text"
                      value={initLightModel}
                      onChange={(e) => setInitLightModel(e.target.value)}
                      placeholder="如 claude-haiku-4-5"
                      className="w-full px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {localErr ? (
            <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
              {localErr}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setProviderModal('closed')} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              data-testid="save-provider-btn"
              disabled={saving || Boolean(cfgBusy)}
              onClick={() => void submitProvider()}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              {saving ? '保存中…' : '保存供应商'}
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Edit Tier Routing Modal (with Auto-Fetch & Searchable Discovered Models!) */}
      <ModalSheet
        open={editTier !== null}
        title={editTier ? `配置模型档位 · ${TIER_DESC[editTier]?.label ?? editTier}` : '配置模型档位'}
        subtitle="选择供应商后自动拉取上游模型列表；若上游不支持 /models，仍可手填模型名"
        width="580px"
        onClose={() => setEditTier(null)}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">供应商端点</label>
              {allEndpoints.length === 0 ? (
                <div className="text-xs text-[var(--status-warn)]">
                  请先点击「添加供应商」创建一个端点，再给档位分配模型。
                </div>
              ) : (
                <SelectField value={tierEp} onChange={setTierEp} className="w-full">
                  {allEndpoints.map((ep) => (
                    <option key={ep.name} value={ep.name}>
                      {ep.name} ({ep.base_url || ep.auth})
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
            {tierEp ? (
              <button
                type="button"
                disabled={Boolean(probeMap[tierEp]?.busy)}
                onClick={() => void probeSavedEndpoint(tierEp, false)}
                className="ut-btn-sec px-3 py-1.5 text-xs inline-flex items-center gap-1 shrink-0"
              >
                <Icon name="refresh" size={11} className={probeMap[tierEp]?.busy ? 'animate-spin' : ''} />
                <span>{probeMap[tierEp]?.busy ? '拉取中…' : '重新拉取模型'}</span>
              </button>
            ) : null}
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">当前选定模型 ID</label>
            <input
              type="text"
              value={tierModel}
              onChange={(e) => setTierModel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submitTier()
              }}
              placeholder="从下方列表点选，或手动输入模型 ID"
              className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          {/* Real Discovered Models Picker OR Graceful Fallback */}
          {tierEp ? (
            <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 overflow-hidden">
              <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-surface)]/70">
                <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {probeMap[tierEp]?.busy
                    ? '正在从上游拉取可用模型…'
                    : probeMap[tierEp]?.res?.ok
                      ? `上游模型列表（${probeMap[tierEp]!.res!.models.length}）`
                      : '推荐模型（拉取未返回时降级显示）'}
                </span>
                {probeMap[tierEp]?.res?.ok && (probeMap[tierEp]!.res!.models.length > 6) ? (
                  <input
                    type="text"
                    value={tierModelSearch}
                    onChange={(e) => setTierModelSearch(e.target.value)}
                    placeholder="搜索模型…"
                    className="w-40 px-2 py-0.5 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] focus:outline-none focus:border-[var(--accent)]"
                  />
                ) : null}
              </div>

              {probeMap[tierEp]?.res && !probeMap[tierEp]!.res!.ok && probeMap[tierEp]!.res!.error ? (
                <div className="px-3 py-2 text-[11px] text-[var(--status-warn)] border-b border-[var(--border-subtle)] bg-[var(--status-pending-bg)]/60">
                  拉取提示：{probeMap[tierEp]!.res!.error}
                </div>
              ) : null}

              <div className="max-h-[200px] overflow-y-auto p-2 flex flex-wrap gap-1.5">
                {probeMap[tierEp]?.res?.ok && tierDiscoveredModels.length > 0
                  ? tierDiscoveredModels.slice(0, 60).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setTierModel(m.id)}
                        className={`px-2.5 py-1 rounded-[var(--r-micro)] border text-[11px] font-mono transition-colors ${
                          tierModel === m.id
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-transparent'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {m.id}
                      </button>
                    ))
                  : presetFallbackModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setTierModel(m)}
                        className={`px-2.5 py-1 rounded-[var(--r-micro)] border text-[11px] font-mono transition-colors ${
                          tierModel === m
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-transparent'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
              </div>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setEditTier(null)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              disabled={saving || Boolean(cfgBusy) || allEndpoints.length === 0 || !tierModel.trim()}
              onClick={() => void submitTier()}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              {saving ? '保存中…' : '保存档位'}
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Budget Modal */}
      <ModalSheet
        open={budgetModal}
        title="编辑预算与输出边界"
        subtitle="触及提醒线时仅告警，不强制打断你的对话"
        width="480px"
        onClose={() => setBudgetModal(false)}
      >
        <div className="flex flex-col gap-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">每日总费用提醒线（USD，留空不提醒）</label>
            <input
              type="number"
              step="0.5"
              value={dailyCostInput}
              onChange={(e) => setDailyCostInput(e.target.value)}
              placeholder="例如 10"
              className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">单轮最大输出 Token</label>
            <input
              type="number"
              step="1000"
              value={runTokensInput}
              onChange={(e) => setRunTokensInput(e.target.value)}
              placeholder="60000"
              className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setBudgetModal(false)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void submitBudgets()} className="ut-btn-primary px-4 py-1.5 text-xs font-medium">
              保存预算
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* WidenAck Modal */}
      <ModalSheet
        open={pendingAck !== null}
        title="需要二次确认"
        subtitle="主节点安全闸门要求你确认新增端点、切换端点或放宽预算"
        width="500px"
        onClose={() => setPendingAck(null)}
      >
        <div className="flex flex-col gap-4">
          <ul className="list-disc pl-5 text-xs font-mono text-[var(--ink-primary)] space-y-1">
            {(pendingAck?.keys ?? []).map((k) => <li key={k}>{k}</li>)}
          </ul>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setPendingAck(null)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              data-testid="widen-ack-confirm"
              disabled={saving}
              onClick={async () => {
                if (!pendingAck) return
                setSaving(true)
                await saveModelsValues(pendingAck.values, pendingAck.keys, pendingAck.onSuccess)
                setSaving(false)
              }}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              {saving ? '保存中…' : '确认并保存'}
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  )
}
