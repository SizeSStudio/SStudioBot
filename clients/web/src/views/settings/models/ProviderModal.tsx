import { useEffect, useMemo, useState } from 'react'
import type { ModelProbeReq, ModelProbeRes } from '../../../../../../protocol/api/itself.ts'
import { classifyLink } from '../../../../../shared/src/render/links.ts'
import { ModalSheet, SegmentedControl } from '../../../components/ui.tsx'
import { Icon } from '../../../lib/icons.tsx'
import { PROVIDER_PRESETS, type ProviderRegion } from '../../../lib/providerPresets.ts'
import { useLinkGate } from '../../../shell/LinkGate.tsx'
import {
  pickSmartInitialModels,
  type EndpointObj,
  type ModelsData,
  type ProbeEntry,
} from './helpers.ts'
import { runModelProbe } from './probe.ts'

export type ProviderDraftSubmit = {
  mode: 'add' | string
  epName: string
  epUrl: string
  epAuth: 'bearer' | 'x-api-key'
  epKeyRef: string
  epApiKey: string
  initTiers: boolean
  initDefaultModel: string
  initLightModel: string
  probeRes: ModelProbeRes | null
}

export function ProviderModal({
  providerModal,
  editingEndpoint,
  savedEndpoint,
  cachedProbeRes,
  needsInitialTiers,
  localErr,
  saving,
  cfgBusy,
  onClose,
  onSubmit,
}: {
  providerModal: 'closed' | 'add' | string
  editingEndpoint: ModelsData['endpoints'][number] | null
  savedEndpoint: EndpointObj | undefined
  cachedProbeRes: ModelProbeRes | null
  needsInitialTiers: boolean
  localErr: string | null
  saving: boolean
  cfgBusy: boolean
  onClose: () => void
  onSubmit: (draft: ProviderDraftSubmit) => Promise<void>
}) {
  const askLink = useLinkGate()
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
  const [modalProbe, setModalProbe] = useState<ProbeEntry>({ busy: false, res: null })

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

  useEffect(() => {
    if (providerModal === 'closed') return
    setEpApiKey('')
    if (providerModal === 'add') {
      setPresetRegion('all')
      setPresetSearch('')
      setInitTiers(needsInitialTiers)
      applyPreset('anthropic')
    } else if (editingEndpoint) {
      setPresetId('custom')
      setEpName(editingEndpoint.name)
      setEpUrl(editingEndpoint.base_url ?? '')
      setEpAuth(editingEndpoint.auth === 'x-api-key' ? 'x-api-key' : 'bearer')
      setEpKeyRef(
        editingEndpoint.key_ref ?? `${editingEndpoint.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}_API_KEY`,
      )
      setInitTiers(false)
      setModalProbe({ busy: false, res: cachedProbeRes })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerModal])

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

  const testDraftProvider = async () => {
    const cleanUrl = epUrl.trim()
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
      setModalProbe({
        busy: false,
        res: { ok: false, status: null, latency_ms: 0, path: null, models: [], error: '请先填写以 http:// 或 https:// 开头的 Base URL' },
      })
      return
    }
    setModalProbe({ busy: true, res: null })
    const canProbeSavedById =
      providerModal !== 'add' &&
      providerModal !== 'closed' &&
      Boolean(savedEndpoint) &&
      !epApiKey.trim() &&
      cleanUrl === (savedEndpoint?.base_url ?? '') &&
      epAuth === (savedEndpoint?.auth === 'x-api-key' ? 'x-api-key' : 'bearer')
    // Strict security contract: never send key_ref with arbitrary base_url!
    const body: ModelProbeReq = canProbeSavedById
      ? { endpoint: providerModal }
      : { base_url: cleanUrl, auth: epAuth, ...(epApiKey.trim() ? { api_key: epApiKey.trim() } : {}) }
    const res = await runModelProbe(body)
    setModalProbe({ busy: false, res })
    if (res.ok && res.models.length > 0 && (initTiers || needsInitialTiers)) {
      const picked = pickSmartInitialModels(res.models, initDefaultModel, initLightModel)
      if (picked.defaultModel !== initDefaultModel) setInitDefaultModel(picked.defaultModel)
      if (picked.lightModel !== initLightModel) setInitLightModel(picked.lightModel)
    }
  }

  const handleSubmit = async () => {
    const secretVal = epApiKey
    if (secretVal.trim()) setEpApiKey('')
    await onSubmit({
      mode: providerModal,
      epName,
      epUrl,
      epAuth,
      epKeyRef,
      epApiKey: secretVal,
      initTiers,
      initDefaultModel,
      initLightModel,
      probeRes: modalProbe.res,
    })
  }

  return (
    <ModalSheet
      open={providerModal !== 'closed'}
      title={providerModal === 'add' ? '添加模型供应商' : `编辑供应商 · ${providerModal}`}
      subtitle="自动识别 Anthropic 与 OpenAI 兼容双协议；Ollama / LM Studio 本地端点免填 API Key 也可直接测试保存"
      width="640px"
      onClose={onClose}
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
          <button type="button" onClick={onClose} className="ut-btn-ghost px-3 py-1.5 text-xs">
            取消
          </button>
          <button
            type="button"
            data-testid="save-provider-btn"
            disabled={saving || cfgBusy}
            onClick={() => void handleSubmit()}
            className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
          >
            {saving ? '保存中…' : '保存供应商'}
          </button>
        </div>
      </div>
    </ModalSheet>
  )
}
