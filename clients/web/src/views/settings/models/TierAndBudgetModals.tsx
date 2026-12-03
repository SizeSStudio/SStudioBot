import { useMemo } from 'react'
import { isComposingKey } from '../../../../../shared/src/render/ime.ts'
import { ModalSheet, SelectField } from '../../../components/ui.tsx'
import { Icon } from '../../../lib/icons.tsx'
import { findProviderPreset } from '../../../lib/providerPresets.ts'
import {
  filterDiscoveredModels,
  TIER_DESC,
  type ModelsData,
  type PendingModelAck,
  type ProbeEntry,
} from './helpers.ts'

export function TierAndBudgetModals({
  allEndpoints,
  probeMap,
  onProbeEndpoint,
  editTier,
  onCloseTier,
  tierEp,
  setTierEp,
  tierModel,
  setTierModel,
  tierModelSearch,
  setTierModelSearch,
  onSubmitTier,
  budgetModal,
  onCloseBudget,
  dailyCostInput,
  setDailyCostInput,
  runTokensInput,
  setRunTokensInput,
  onSubmitBudgets,
  pendingAck,
  onCloseAck,
  onConfirmAck,
  saving,
  cfgBusy,
}: {
  allEndpoints: ModelsData['endpoints']
  probeMap: Record<string, ProbeEntry>
  onProbeEndpoint: (endpointName: string, openCatalog: boolean) => void
  editTier: string | null
  onCloseTier: () => void
  tierEp: string
  setTierEp: (v: string) => void
  tierModel: string
  setTierModel: (v: string) => void
  tierModelSearch: string
  setTierModelSearch: (v: string) => void
  onSubmitTier: () => void
  budgetModal: boolean
  onCloseBudget: () => void
  dailyCostInput: string
  setDailyCostInput: (v: string) => void
  runTokensInput: string
  setRunTokensInput: (v: string) => void
  onSubmitBudgets: () => void
  pendingAck: PendingModelAck | null
  onCloseAck: () => void
  onConfirmAck: () => void
  saving: boolean
  cfgBusy: boolean
}) {
  const tierDiscoveredModels = useMemo(
    () => filterDiscoveredModels(probeMap[tierEp]?.res?.models ?? [], tierModelSearch),
    [probeMap, tierEp, tierModelSearch],
  )

  const presetFallbackModels = useMemo(() => {
    const matched = findProviderPreset(tierEp)
    return matched?.models.length ? matched.models : ['claude-sonnet-4-5', 'gpt-5', 'gemini-2.5-pro', 'deepseek-chat']
  }, [tierEp])

  const activeProbe = probeMap[tierEp]

  return (
    <>
      {/* Edit Tier Routing Modal (with Auto-Fetch & Searchable Discovered Models) */}
      <ModalSheet
        open={editTier !== null}
        title={editTier ? `配置模型档位 · ${TIER_DESC[editTier]?.label ?? editTier}` : '配置模型档位'}
        subtitle="选择供应商后自动拉取上游模型列表；若上游不支持 /models，仍可手填模型名"
        width="580px"
        onClose={onCloseTier}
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
                disabled={Boolean(activeProbe?.busy)}
                onClick={() => onProbeEndpoint(tierEp, false)}
                className="ut-btn-sec px-3 py-1.5 text-xs inline-flex items-center gap-1 shrink-0"
              >
                <Icon name="refresh" size={11} className={activeProbe?.busy ? 'animate-spin' : ''} />
                <span>{activeProbe?.busy ? '拉取中…' : '重新拉取模型'}</span>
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
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) onSubmitTier()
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
                  {activeProbe?.busy
                    ? '正在从上游拉取可用模型…'
                    : activeProbe?.res?.ok
                      ? `上游模型列表（${activeProbe.res.models.length}）`
                      : '推荐模型（拉取未返回时降级显示）'}
                </span>
                {activeProbe?.res?.ok && activeProbe.res.models.length > 6 ? (
                  <input
                    type="text"
                    value={tierModelSearch}
                    onChange={(e) => setTierModelSearch(e.target.value)}
                    placeholder="搜索模型…"
                    className="w-40 px-2 py-0.5 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] focus:outline-none focus:border-[var(--accent)]"
                  />
                ) : null}
              </div>

              {activeProbe?.res && !activeProbe.res.ok && activeProbe.res.error ? (
                <div className="px-3 py-2 text-[11px] text-[var(--status-warn)] border-b border-[var(--border-subtle)] bg-[var(--status-pending-bg)]/60">
                  拉取提示：{activeProbe.res.error}
                </div>
              ) : null}

              <div className="max-h-[200px] overflow-y-auto p-2 flex flex-wrap gap-1.5">
                {activeProbe?.res?.ok && tierDiscoveredModels.length > 0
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
            <button type="button" onClick={onCloseTier} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              disabled={saving || cfgBusy || allEndpoints.length === 0 || !tierModel.trim()}
              onClick={onSubmitTier}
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
        onClose={onCloseBudget}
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
            <button type="button" onClick={onCloseBudget} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button type="button" disabled={saving} onClick={onSubmitBudgets} className="ut-btn-primary px-4 py-1.5 text-xs font-medium">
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
        onClose={onCloseAck}
      >
        <div className="flex flex-col gap-4">
          <ul className="list-disc pl-5 text-xs font-mono text-[var(--ink-primary)] space-y-1">
            {(pendingAck?.keys ?? []).map((k) => <li key={k}>{k}</li>)}
          </ul>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={onCloseAck} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              data-testid="widen-ack-confirm"
              disabled={saving}
              onClick={onConfirmAck}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              {saving ? '保存中…' : '确认并保存'}
            </button>
          </div>
        </div>
      </ModalSheet>
    </>
  )
}
