import { useEffect, useMemo, useState } from 'react'
import {
  SegmentedControl,
  SelectField,
  SettingsSection,
  StatusPill,
  Switch,
} from '../../../components/ui.tsx'
import {
  buildHarnessTierSaveDraft,
  DEFAULT_THOUGHT_SEGMENTS,
  describeTierDefault,
  ensureModelChoices,
  formatModelOptionLabel,
  initTierDrafts,
  THOUGHT_OPTIONS,
  TIER_META,
  TIER_ORDER,
  type HarnessObj,
  type ModelsData,
  type ThoughtLevel,
  type TierDraftMap,
  type TierKey,
  type TierThoughtValue,
} from './helpers.ts'

export function HarnessSection({
  liveHarness,
  saving,
  cfgBusy,
  onSaveHarness,
}: {
  liveHarness: ModelsData['harness'] | undefined
  saving: boolean
  cfgBusy: boolean
  onSaveHarness: (draft: HarnessObj) => void
}) {
  const [tiers, setTiers] = useState<TierDraftMap>(() => initTierDrafts(liveHarness))
  const [defaultThought, setDefaultThought] = useState<ThoughtLevel>(
    liveHarness?.thought_level ?? 'high',
  )
  const [triageViaHarness, setTriageViaHarness] = useState<boolean>(
    liveHarness?.triage_via_harness ?? true,
  )

  const savedSignature = useMemo(
    () =>
      JSON.stringify({
        model: liveHarness?.model ?? '',
        thought: liveHarness?.thought_level ?? 'high',
        triageOn: liveHarness?.triage_via_harness ?? true,
        triageModel: liveHarness?.triage_model ?? '',
        tiers: liveHarness?.tier_models ?? {},
      }),
    [
      liveHarness?.model,
      liveHarness?.thought_level,
      liveHarness?.triage_via_harness,
      liveHarness?.triage_model,
      liveHarness?.tier_models,
    ],
  )

  // Only resync local form drafts when persisted harness values actually change,
  // so clicking "刷新底层模型" updates the model dropdown catalog without wiping unsaved edits.
  useEffect(() => {
    if (!liveHarness) return
    setTiers(initTierDrafts(liveHarness))
    setDefaultThought(liveHarness.thought_level || 'high')
    setTriageViaHarness(liveHarness.triage_via_harness)
  }, [savedSignature])

  const modelChoices = useMemo(
    () => ensureModelChoices(liveHarness?.agy_models, tiers),
    [liveHarness?.agy_models, tiers],
  )

  const baseline = useMemo(
    () =>
      buildHarnessTierSaveDraft({
        tiers: initTierDrafts(liveHarness),
        defaultThought: liveHarness?.thought_level || 'high',
        triageViaHarness: liveHarness?.triage_via_harness ?? true,
      }),
    [savedSignature],
  )

  const currentDraft = useMemo(
    () =>
      buildHarnessTierSaveDraft({
        tiers,
        defaultThought,
        triageViaHarness,
      }),
    [tiers, defaultThought, triageViaHarness],
  )

  const hasChanges = JSON.stringify(baseline) !== JSON.stringify(currentDraft)
  const isAgyActive = liveHarness?.kind === 'agy-acp'
  const detectedCount = liveHarness?.agy_models?.length ?? 0

  const updateTierModel = (tier: TierKey, nextModel: string) => {
    setTiers((prev) => ({
      ...prev,
      [tier]: {
        model: nextModel,
        thought: nextModel ? prev[tier].thought : '',
      },
    }))
  }

  const updateTierThought = (tier: TierKey, nextThought: TierThoughtValue) => {
    setTiers((prev) => ({
      ...prev,
      [tier]: {
        ...prev[tier],
        thought: nextThought,
      },
    }))
  }

  return (
    <SettingsSection
      title="各档位模型分配"
      description="基于本机探测到的 Antigravity (agy) 可用模型，按任务场景为五档分别指定模型与思考深度；留空即跟随系统默认。"
      actions={
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {liveHarness?.agy_available ? (
            <StatusPill tone="ok" dot>
              agy {liveHarness.agy_version || ''} · {detectedCount} 个可用模型
            </StatusPill>
          ) : (
            <StatusPill tone="warn" dot>
              未检测到本机 agy
            </StatusPill>
          )}
          {liveHarness && !isAgyActive ? (
            <StatusPill tone="neutral">当前：自定义端点 (Pi)</StatusPill>
          ) : null}
        </div>
      }
    >
      <div className="divide-y divide-[var(--border-subtle)]" data-testid="harness-selector-card">
        {liveHarness && !liveHarness.agy_available ? (
          <div className="px-4 py-3 bg-[var(--status-pending-bg)] text-xs text-[var(--status-warn)] leading-relaxed">
            主节点宿主机暂未在 PATH 中找到 <code className="font-mono">agy</code>。请先安装 Antigravity CLI 并完成官方登录，再点击右上角「刷新底层模型」。
          </div>
        ) : null}

        {/* Column caption row on desktop */}
        <div className="hidden md:flex md:items-center gap-3 px-4 py-2 bg-[var(--bg-subtle)]/45 text-[11.5px] font-medium text-[var(--ink-tertiary)]">
          <span className="flex-1 min-w-0">档位与场景</span>
          <span className="w-64 shrink-0">底层模型</span>
          <span className="w-32 shrink-0">思考深度</span>
        </div>

        {/* Five-tier mapping rows */}
        {TIER_ORDER.map((tier) => {
          const meta = TIER_META[tier]
          const draft = tiers[tier]
          const fallbackHint = describeTierDefault(tier, tiers, modelChoices)
          return (
            <div
              key={tier}
              data-testid={`tier-row-${tier}`}
              className="px-4 py-3 flex flex-col md:flex-row md:items-center gap-2.5 md:gap-3"
            >
              <div className="min-w-0 md:flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-[var(--ink-primary)]">{meta.label}</span>
                  <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--ink-tertiary)]">
                    {meta.code}
                  </span>
                </div>
                <div className="text-xs text-[var(--ink-secondary)] mt-0.5 leading-snug">
                  {meta.desc}
                </div>
              </div>

              <div data-testid={`tier-model-select-${tier}`} className="w-full md:w-64 shrink-0">
                <SelectField
                  value={draft.model}
                  onChange={(v) => updateTierModel(tier, v)}
                  ariaLabel={`${meta.label}模型`}
                  className="w-full"
                >
                  <option value="">跟随默认（{fallbackHint}）</option>
                  {modelChoices.map((m) => (
                    <option key={m.id} value={m.id} title={m.id}>
                      {formatModelOptionLabel(m, modelChoices)}
                    </option>
                  ))}
                </SelectField>
              </div>

              <div data-testid={`tier-thought-select-${tier}`} className="w-full md:w-32 shrink-0">
                <SelectField
                  value={draft.model ? draft.thought : ''}
                  disabled={!draft.model}
                  onChange={(v) => updateTierThought(tier, v as TierThoughtValue)}
                  ariaLabel={`${meta.label}思考深度`}
                  className="w-full"
                >
                  {!draft.model ? (
                    <option value="">跟随默认</option>
                  ) : (
                    THOUGHT_OPTIONS.map((opt) => (
                      <option key={opt.value || 'default'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))
                  )}
                </SelectField>
              </div>
            </div>
          )
        })}

        {/* Shared default thought level & warm triage toggle */}
        <div className="px-4 py-3.5 bg-[var(--bg-subtle)]/30 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--ink-primary)]">默认思考深度</div>
              <div className="text-xs text-[var(--ink-secondary)] mt-0.5">
                未单独指定思考深度的档位会自动跟随该强度。
              </div>
            </div>
            <SegmentedControl
              size="xs"
              value={defaultThought}
              onChange={(v) => setDefaultThought(v)}
              options={[...DEFAULT_THOUGHT_SEGMENTS]}
            />
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                高频分拣与后台轻任务走 agy 订阅
              </div>
              <div className="text-xs text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
                开启后，飞书消息分拣、承诺核查与轻量整理复用常驻 <code className="font-mono">agy</code> 暖进程（使用上方轻量档模型），零额外 API 费用。
              </div>
            </div>
            <Switch
              checked={triageViaHarness}
              onChange={setTriageViaHarness}
              label="高频分拣与后台轻任务走 agy 订阅"
              testId="triage-via-harness-switch"
            />
          </div>
        </div>

        {/* Save footer */}
        <div className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap bg-[var(--bg-surface)]">
          <div className="text-xs text-[var(--ink-tertiary)] flex items-center gap-2">
            {hasChanges ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="text-[var(--ink-secondary)]">
                  有未保存的档位调整；保存后将同步更新默认模型与分拣模型
                </span>
              </>
            ) : (
              <span>保存时自动同步五档映射，并将主对话写入默认模型、轻量档写入分拣模型</span>
            )}
          </div>
          <button
            type="button"
            data-testid="save-harness-btn"
            disabled={saving || cfgBusy}
            onClick={() => onSaveHarness(currentDraft)}
            className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium shrink-0"
          >
            {saving
              ? '保存中…'
              : isAgyActive
                ? '保存模型与档位'
                : '启用 Antigravity 并保存档位'}
          </button>
        </div>
      </div>
    </SettingsSection>
  )
}
