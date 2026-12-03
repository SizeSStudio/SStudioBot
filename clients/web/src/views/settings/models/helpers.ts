import type { z } from 'zod'
import type {
  ConfigRefused,
  DiscoveredModel,
  ExecutorChoice,
  ModelProbeRes,
  ModelsRes,
} from '../../../../../../protocol/api/itself.ts'
import type { SaveModelProfileReq } from '../../../../../shared/src/bridge.ts'

export type ModelsData = z.infer<typeof ModelsRes>
export type ConfigRefusedData = z.infer<typeof ConfigRefused>

export type EndpointObj = {
  base_url: string
  auth: 'bearer' | 'x-api-key'
  key_ref: string
  [k: string]: unknown
}

export type TierObj = {
  endpoint: string
  model: string
  [k: string]: unknown
}

export type HarnessObj = {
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

export type ExecutorsObj = {
  worker?: ExecutorChoice
  lens?: ExecutorChoice
  [k: string]: unknown
}

export type ModelsFormVal = {
  harness?: HarnessObj
  executors?: ExecutorsObj
  endpoints?: Record<string, EndpointObj>
  tiers?: Record<string, TierObj>
  budgets?: Record<string, unknown>
  [k: string]: unknown
}

export type ProbeEntry = { busy: boolean; res: ModelProbeRes | null }

export type PendingModelAck = {
  keys: string[]
  values: ModelsFormVal
  onSuccess?: () => void
}

export const EXECUTOR_LABELS: Record<string, { name: string; desc: string }> = {
  agy: { name: 'Antigravity (agy)', desc: '支持常规任务与受限断网镜头（六爻 / 紫微）' },
  claude: { name: 'Claude Code (claude)', desc: '支持常规任务与受限断网镜头（需 Agent SDK）' },
  codex: { name: 'Codex (codex)', desc: '适合代码与工程任务（不支持断网镜头）' },
  pi: { name: 'Pi (pi)', desc: '轻量终端执行器（不支持断网镜头）' },
}

export const TIER_DESC: Record<string, { label: string; short: string; desc: string }> = {
  chat: { label: '主对话档 (chat)', short: 'chat', desc: '日常对话、主线思考与回复起草' },
  work: { label: '干活档 (work)', short: 'work', desc: '任务编排、夜间整理与结构化总结' },
  light: { label: '轻量档 (light)', short: 'light', desc: '高频消息分拣、初筛与快速摘要' },
  expert: { label: '专家档 (expert)', short: 'expert', desc: '深度复盘、多视角互参与复杂判断' },
  bulk: { label: '批量导入档 (bulk)', short: 'bulk', desc: '历史资料导入专用，未配置时回落到 light' },
}

export const ASSIGNABLE_TIERS = ['chat', 'work', 'light', 'expert'] as const

export const BUDGET_LABEL: Record<string, string> = {
  daily_cost: '每日总费用提醒线 (USD)',
  daily: '每日总预算 (USD)',
  monthly: '每月总预算 (USD)',
  tier_daily: '各档每日提醒线',
  run_output_tokens: '单轮最大输出 Token',
}

export const DEFAULT_AGY_MODELS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
]

export function formatBudgetVal(v: unknown): string {
  if (v === null || v === undefined) return '未设上限'
  if (typeof v !== 'object') return String(v)
  if (Array.isArray(v)) return v.map(formatBudgetVal).join(', ')
  const pairs = Object.entries(v as Record<string, unknown>)
  if (pairs.length === 0) return '默认'
  return pairs.map(([k, val]) => `${k}: ${val}`).join(' · ')
}

export function filterDiscoveredModels(models: DiscoveredModel[], query: string): DiscoveredModel[] {
  const q = query.trim().toLowerCase()
  if (!q) return models
  return models.filter(
    (m) => m.id.toLowerCase().includes(q) || (m.name?.toLowerCase().includes(q) ?? false),
  )
}

/** Smart-pick main (sonnet/opus/gpt/pro) and light (haiku/mini/flash) models from upstream catalog. */
export function pickSmartInitialModels(
  models: ReadonlyArray<{ id: string }>,
  currentDefault: string,
  currentLight: string,
): { defaultModel: string; lightModel: string } {
  if (models.length === 0) {
    return { defaultModel: currentDefault, lightModel: currentLight }
  }
  const ids = models.map((m) => m.id)
  const defaultModel =
    !currentDefault || !ids.includes(currentDefault)
      ? ids.find((id) => /sonnet|opus|gpt-5|gpt-4|pro/i.test(id)) ?? ids[0]!
      : currentDefault
  const lightModel =
    !currentLight || !ids.includes(currentLight)
      ? ids.find((id) => /haiku|mini|flash|lite|small/i.test(id)) ?? ids[Math.min(1, ids.length - 1)]!
      : currentLight
  return { defaultModel, lightModel }
}

/** Build a SaveModelProfileReq payload for the local Keychain Model Vault, or null when no endpoints exist. */
export function buildModelVaultPayload(
  nextValues: ModelsFormVal,
  addedSecret?: { keyRef: string; apiKey: string },
): SaveModelProfileReq | null {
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
  if (endpoints.length === 0) return null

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
  return { label, endpoints, tiers }
}
