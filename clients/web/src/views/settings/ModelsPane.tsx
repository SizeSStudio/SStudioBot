import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormPayload } from '../../../../../protocol/api/config-form.ts'
import type { ExecutorChoice } from '../../../../../protocol/api/itself.ts'
import type { LensesRes } from '../../../../../protocol/api/ledgers.ts'
import { bridge, type SavedModelProfileSummary } from '../../../../shared/src/bridge.ts'
import { agentProbesOf } from '../../../../shared/src/task/status.ts'
import { EmptyCard, SettingsPageHeader } from '../../components/ui.tsx'
import { store, w5, writes } from '../../conn/client.ts'
import { Icon } from '../../lib/icons.tsx'
import { getCachedProbe, probeCache, setCachedProbe } from '../../lib/providerPresets.ts'
import { RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { useHubGet } from '../../lib/workbench.ts'
import { useList } from '../../store/hooks.ts'
import { EndpointsSection } from './models/EndpointsSection.tsx'
import { ExecutorRoutingSection } from './models/ExecutorRoutingSection.tsx'
import { HarnessSection } from './models/HarnessSection.tsx'
import {
  buildModelVaultPayload,
  type ConfigRefusedData,
  type HarnessObj,
  type ModelsData,
  type ModelsFormVal,
  type PendingModelAck,
  type ProbeEntry,
} from './models/helpers.ts'
import { ModelVaultCard } from './models/ModelVaultCard.tsx'
import { runModelProbe } from './models/probe.ts'
import { ProviderModal, type ProviderDraftSubmit } from './models/ProviderModal.tsx'
import { TierAndBudgetModals } from './models/TierAndBudgetModals.tsx'
import { TiersAndBudgetsSection } from './models/TiersAndBudgetsSection.tsx'

export function ModelsPane({
  onJumpSecret,
  onJumpConfig,
}: {
  onJumpSecret: (secretName: string) => void
  onJumpConfig: (file: string) => void
}) {
  const { data, loading, reload } = useHubGet<ModelsData>('/api/v1/models')
  const { data: formRes, reload: reloadForm } = useHubGet<FormPayload>('/api/v1/config/models.yaml/form')
  const { data: lensesRes, reload: reloadLenses } = useHubGet<LensesRes>('/api/v1/lenses')
  const nodes = useList(store, 'node')
  const { busy: cfgBusy, refusal: cfgRefusal } = useTarget('config:models.yaml')

  // Live probe & discovered models cache hydrated from module-level probeCache so tab switches retain models
  const [probeMap, setProbeMap] = useState<Record<string, ProbeEntry>>(() => {
    const init: Record<string, ProbeEntry> = {}
    for (const [k, v] of probeCache.entries()) init[k] = { busy: false, res: v.res }
    return init
  })
  const [expandedCatalog, setExpandedCatalog] = useState<string | null>(null)
  const [catalogSearch, setCatalogSearch] = useState('')
  const [providerModal, setProviderModal] = useState<'closed' | 'add' | string>('closed')

  // Tier & Budget modal state
  const [editTier, setEditTier] = useState<string | null>(null)
  const [tierEp, setTierEp] = useState('')
  const [tierModel, setTierModel] = useState('')
  const [tierModelSearch, setTierModelSearch] = useState('')
  const [budgetModal, setBudgetModal] = useState(false)
  const [dailyCostInput, setDailyCostInput] = useState('')
  const [runTokensInput, setRunTokensInput] = useState('')

  // Local Keychain Model Vault (only non-secret summaries ever live in React state)
  const [vaultProfiles, setVaultProfiles] = useState<SavedModelProfileSummary[]>([])
  const [vaultBusy, setVaultBusy] = useState(false)

  // Main Agent Harness selector + legacy API drawer toggle
  const [harnessKind, setHarnessKind] = useState<'pi' | 'agy-acp'>('pi')
  const [showLegacyApi, setShowLegacyApi] = useState(false)

  // Shared save state & WidenAck
  const [saving, setSaving] = useState(false)
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [pendingAck, setPendingAck] = useState<PendingModelAck | null>(null)

  const reloadVault = useCallback(async () => {
    const vault = bridge?.modelVault
    if (!vault) return
    try {
      setVaultProfiles(await vault.list())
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
      const payload = buildModelVaultPayload(nextValues, addedSecret)
      if (!payload) return
      void vault
        .save(payload)
        .then((r) => {
          if (r.ok) void reloadVault()
        })
        .catch(() => {})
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

  useEffect(() => {
    if (liveHarness?.kind) setHarnessKind(liveHarness.kind)
  }, [liveHarness?.kind])

  const localNode = useMemo(
    () => nodes.find((n) => n.data.id === 'local')?.data ?? nodes[0]?.data,
    [nodes],
  )
  const localProbes = useMemo(() => agentProbesOf(localNode), [localNode])
  const offlineReadyExecutors = useMemo(
    () => localProbes.filter((p) => p.available && p.offline).map((p) => p.kind),
    [localProbes],
  )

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
    const res = await runModelProbe({ endpoint: endpointName })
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
      const stale = writes.refusal('config:models.yaml')
      if (stale) writes.dismiss(stale.id)
      setPendingAck({ keys: body.need_ack, values: nextValues, onSuccess })
      return false
    }
    const fieldErr = body?.errors?.[0]?.message
    setLocalErr(fieldErr || body?.error || r.error || '保存 models.yaml 失败')
    return false
  }

  const saveExecutorsConfig = async (next: { worker: ExecutorChoice; lens: ExecutorChoice }) => {
    setSaving(true)
    setLocalErr(null)
    try {
      const nextValues: ModelsFormVal = {
        ...formValues,
        executors: { ...(formValues.executors ?? {}), worker: next.worker, lens: next.lens },
      }
      await saveModelsValues(nextValues, undefined, () => {
        reloadLenses()
        setToast(`已更新执行器路由（任务 Worker：${next.worker} · 镜头：${next.lens}）`)
      })
    } finally {
      setSaving(false)
    }
  }

  const saveHarnessConfig = async (draft: HarnessObj) => {
    setSaving(true)
    setLocalErr(null)
    try {
      const nextHarness: HarnessObj = { ...(formValues.harness ?? {}), ...draft }
      await saveModelsValues({ ...formValues, harness: nextHarness }, undefined, () => {
        setToast(
          nextHarness.kind === 'agy-acp'
            ? `已切换到 Antigravity（${nextHarness.model} · 分拣 ${nextHarness.triage_via_harness ? nextHarness.triage_model : '走 API'}），下一条对话立刻生效`
            : '已切回内置 Pi（API Key 模式），下一条对话立刻生效',
        )
      })
    } finally {
      setSaving(false)
    }
  }

  const submitProvider = async (draft: ProviderDraftSubmit) => {
    const cleanName = draft.epName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
    const cleanUrl = draft.epUrl.trim()
    const cleanKeyRef = draft.epKeyRef.trim().toUpperCase()
    if (!cleanName) { setLocalErr('请填写供应商名称（小写字母、数字、- 或 _）'); return }
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) { setLocalErr('请填写以 http:// 或 https:// 开头的 Base URL'); return }
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(cleanKeyRef)) { setLocalErr('密钥名称须为大写字母开头，仅含大写字母、数字与下划线'); return }

    const shouldInitTiers = draft.initTiers || needsInitialTiers
    if (shouldInitTiers && !draft.initDefaultModel.trim()) {
      setLocalErr('请填写或点击上方拉取的模型作为主力模型（首次保存须同时初始化 chat / work / light 三档）')
      return
    }

    setSaving(true)
    setLocalErr(null)

    const secretVal = draft.epApiKey.trim()
    if (secretVal) {
      const sr = await w5.setSecret(cleanKeyRef, secretVal)
      if (!sr.ok) {
        setSaving(false)
        setLocalErr(`写入密钥 ${cleanKeyRef} 失败：${sr.error}`)
        return
      }
    }

    const prevEndpoints = { ...(formValues.endpoints ?? {}) }
    if (draft.mode !== 'add' && draft.mode !== 'closed' && draft.mode !== cleanName) {
      delete prevEndpoints[draft.mode]
    }
    prevEndpoints[cleanName] = {
      ...(prevEndpoints[cleanName] ?? {}),
      base_url: cleanUrl,
      auth: draft.epAuth,
      key_ref: cleanKeyRef,
    }

    const prevTiers = { ...(formValues.tiers ?? {}) }
    if (shouldInitTiers) {
      const mMain = draft.initDefaultModel.trim()
      const mLight = draft.initLightModel.trim() || mMain
      if (!prevTiers.chat?.endpoint) prevTiers.chat = { endpoint: cleanName, model: mMain }
      if (!prevTiers.work?.endpoint) prevTiers.work = { endpoint: cleanName, model: mMain }
      if (!prevTiers.light?.endpoint) prevTiers.light = { endpoint: cleanName, model: mLight }
    }

    const nextValues: ModelsFormVal = { ...formValues, endpoints: prevEndpoints, tiers: prevTiers }
    await saveModelsValues(nextValues, undefined, () => {
      if (draft.probeRes?.ok) {
        setCachedProbe(cleanName, draft.probeRes)
        setProbeMap((prev) => ({ ...prev, [cleanName]: { busy: false, res: draft.probeRes } }))
        if (draft.probeRes.models.length > 0) setExpandedCatalog(cleanName)
      }
      syncToModelVault(nextValues, secretVal ? { keyRef: cleanKeyRef, apiKey: secretVal } : undefined)
      setProviderModal('closed')
      setToast(secretVal ? `已保存供应商 ${cleanName} 并安全写入密钥 ${cleanKeyRef}` : `已保存供应商 ${cleanName}`)
    })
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
      [tierName]: { ...(formValues.tiers?.[tierName] ?? {}), endpoint: endpointName, model: modelId },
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
      const res = await vault.restoreToLocalHub(profileId)
      if (!res.ok) { setLocalErr(res.error || '恢复本机模型档案失败'); return }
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

  const editingEndpoint =
    providerModal !== 'closed' && providerModal !== 'add'
      ? allEndpoints.find((ep) => ep.name === providerModal) ?? null
      : null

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
                onClick={() => { setLocalErr(null); setProviderModal('add') }}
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
          <HarnessSection
            liveHarness={liveHarness}
            isAgyActive={isAgyActive}
            harnessKind={harnessKind}
            setHarnessKind={setHarnessKind}
            saving={saving}
            cfgBusy={Boolean(cfgBusy)}
            onReloadModels={() => { reload(); reloadForm() }}
            onSaveHarness={(draft) => void saveHarnessConfig(draft)}
          />

          <ExecutorRoutingSection
            localNode={localNode}
            localProbes={localProbes}
            offlineReadyExecutors={offlineReadyExecutors}
            lensesRes={lensesRes}
            liveExecutors={liveExecutors}
            initialWorker={formValues.executors?.worker ?? liveExecutors?.worker ?? 'auto'}
            initialLens={formValues.executors?.lens ?? liveExecutors?.lens ?? 'auto'}
            saving={saving}
            cfgBusy={Boolean(cfgBusy)}
            onSaveExecutors={(next) => void saveExecutorsConfig(next)}
          />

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
              <ModelVaultCard
                vaultProfiles={vaultProfiles}
                needsRestoreBanner={allEndpoints.length === 0 || needsInitialTiers}
                vaultBusy={vaultBusy}
                saving={saving}
                onRestore={(id) => void restoreFromVault(id)}
                onRemove={(id) => void removeVaultProfile(id)}
              />

              <EndpointsSection
                endpoints={allEndpoints}
                formValues={formValues}
                probeMap={probeMap}
                expandedCatalog={expandedCatalog}
                setExpandedCatalog={setExpandedCatalog}
                catalogSearch={catalogSearch}
                setCatalogSearch={setCatalogSearch}
                saving={saving}
                cfgBusy={Boolean(cfgBusy)}
                onAddProvider={() => { setLocalErr(null); setProviderModal('add') }}
                onEditProvider={(ep) => { setLocalErr(null); setProviderModal(ep.name) }}
                onDeleteProvider={(name) => void deleteProvider(name)}
                onProbeEndpoint={(name, open) => void probeSavedEndpoint(name, open)}
                onJumpSecret={onJumpSecret}
                onQuickAssignTier={(tn, epName, mId) => void quickAssignModelToTier(tn, epName, mId)}
              />

              <TiersAndBudgetsSection
                tiers={data.tiers}
                budgetsEntries={budgetsEntries}
                onEditTier={(t) => {
                  setLocalErr(null)
                  setTierModelSearch('')
                  setEditTier(t.name)
                  setTierEp(t.endpoint ?? allEndpoints[0]?.name ?? '')
                  setTierModel(t.model ?? '')
                }}
                onOpenBudgetModal={() => {
                  const b = (formValues.budgets ?? {}) as Record<string, unknown>
                  setDailyCostInput(b.daily_cost !== undefined ? String(b.daily_cost) : '')
                  setRunTokensInput(b.run_output_tokens !== undefined ? String(b.run_output_tokens) : '60000')
                  setLocalErr(null)
                  setBudgetModal(true)
                }}
                onJumpConfig={onJumpConfig}
              />
            </>
          ) : null}
        </>
      )}

      <ProviderModal
        providerModal={providerModal}
        editingEndpoint={editingEndpoint}
        savedEndpoint={
          providerModal !== 'add' && providerModal !== 'closed'
            ? formValues.endpoints?.[providerModal]
            : undefined
        }
        cachedProbeRes={
          providerModal !== 'add' && providerModal !== 'closed'
            ? probeMap[providerModal]?.res ?? null
            : null
        }
        needsInitialTiers={needsInitialTiers}
        localErr={localErr}
        saving={saving}
        cfgBusy={Boolean(cfgBusy)}
        onClose={() => setProviderModal('closed')}
        onSubmit={submitProvider}
      />

      <TierAndBudgetModals
        allEndpoints={allEndpoints}
        probeMap={probeMap}
        onProbeEndpoint={(name, open) => void probeSavedEndpoint(name, open)}
        editTier={editTier}
        onCloseTier={() => setEditTier(null)}
        tierEp={tierEp}
        setTierEp={setTierEp}
        tierModel={tierModel}
        setTierModel={setTierModel}
        tierModelSearch={tierModelSearch}
        setTierModelSearch={setTierModelSearch}
        onSubmitTier={() => void submitTier()}
        budgetModal={budgetModal}
        onCloseBudget={() => setBudgetModal(false)}
        dailyCostInput={dailyCostInput}
        setDailyCostInput={setDailyCostInput}
        runTokensInput={runTokensInput}
        setRunTokensInput={setRunTokensInput}
        onSubmitBudgets={() => void submitBudgets()}
        pendingAck={pendingAck}
        onCloseAck={() => setPendingAck(null)}
        onConfirmAck={() => {
          if (!pendingAck) return
          setSaving(true)
          void saveModelsValues(pendingAck.values, pendingAck.keys, pendingAck.onSuccess).finally(() => setSaving(false))
        }}
        saving={saving}
        cfgBusy={Boolean(cfgBusy)}
      />
    </div>
  )
}
