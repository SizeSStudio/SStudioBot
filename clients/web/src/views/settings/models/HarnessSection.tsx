import { useEffect, useState } from 'react'
import {
  SegmentedControl,
  SelectField,
  SettingsSection,
  StatusPill,
} from '../../../components/ui.tsx'
import { conn } from '../../../conn/client.ts'
import { Icon } from '../../../lib/icons.tsx'
import { DEFAULT_AGY_MODELS, type HarnessObj, type ModelsData } from './helpers.ts'

export function HarnessSection({
  liveHarness,
  isAgyActive,
  harnessKind,
  setHarnessKind,
  saving,
  cfgBusy,
  onReloadModels,
  onSaveHarness,
}: {
  liveHarness: ModelsData['harness'] | undefined
  isAgyActive: boolean
  harnessKind: 'pi' | 'agy-acp'
  setHarnessKind: (v: 'pi' | 'agy-acp') => void
  saving: boolean
  cfgBusy: boolean
  onReloadModels: () => void
  onSaveHarness: (draft: HarnessObj) => void
}) {
  const [agyModel, setAgyModel] = useState('gemini-4-neon')
  const [agyThought, setAgyThought] = useState<'low' | 'medium' | 'high' | 'xhigh'>('high')
  const [agyTriageOn, setAgyTriageOn] = useState(true)
  const [agyTriageModel, setAgyTriageModel] = useState('gemini-4-hydrogen-low')
  const [agySandbox, setAgySandbox] = useState(true)
  const [agyIsolateGlobal, setAgyIsolateGlobal] = useState(true)
  const [agyRefreshing, setAgyRefreshing] = useState(false)

  useEffect(() => {
    if (!liveHarness) return
    setAgyModel(liveHarness.model || 'gemini-4-neon')
    setAgyThought(liveHarness.thought_level || 'high')
    setAgyTriageOn(liveHarness.triage_via_harness)
    setAgyTriageModel(liveHarness.triage_model || 'gemini-4-hydrogen-low')
    setAgySandbox(liveHarness.sandbox)
    setAgyIsolateGlobal(!liveHarness.include_default_customizations)
  }, [
    liveHarness?.model,
    liveHarness?.thought_level,
    liveHarness?.triage_via_harness,
    liveHarness?.triage_model,
    liveHarness?.sandbox,
    liveHarness?.include_default_customizations,
  ])

  const refreshAgyStatus = async () => {
    setAgyRefreshing(true)
    try {
      await conn.request('GET', '/api/v1/models', { query: { refresh: '1' } })
      onReloadModels()
    } finally {
      setAgyRefreshing(false)
    }
  }

  const submitHarness = (targetKind: 'pi' | 'agy-acp') => {
    onSaveHarness({
      kind: targetKind,
      model: agyModel.trim() || 'gemini-4-neon',
      thought_level: agyThought,
      triage_via_harness: agyTriageOn,
      triage_model: agyTriageModel.trim() || 'gemini-4-hydrogen-low',
      sandbox: agySandbox,
      include_default_customizations: !agyIsolateGlobal,
    })
  }

  const modelChoices = liveHarness?.agy_models?.length ? liveHarness.agy_models : DEFAULT_AGY_MODELS

  return (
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
                  {modelChoices.map((m) => (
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
                disabled={saving || cfgBusy}
                onClick={() => submitHarness('agy-acp')}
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
                disabled={saving || cfgBusy}
                onClick={() => submitHarness('pi')}
                className="ut-btn-sec px-3 py-1.5 text-xs font-medium"
              >
                {saving ? '切换中…' : '切回内置 Pi 模式'}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </SettingsSection>
  )
}
