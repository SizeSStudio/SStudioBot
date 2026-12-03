import type { z } from 'zod'
import type {
  ConfigRefused,
  FeishuConnectorStatusRes,
  GroupsRes,
  OverviewRes,
  SecretsRes,
  SourcesRes,
} from '../../../../../../protocol/api/itself.ts'
import type { IconName } from '../../../lib/icons.tsx'

export type SourcesData = z.infer<typeof SourcesRes>
export type GroupsData = z.infer<typeof GroupsRes>
export type OverviewData = z.infer<typeof OverviewRes>
export type SecretsData = z.infer<typeof SecretsRes>
export type ConfigRefusedData = z.infer<typeof ConfigRefused>
export type GroupItem = GroupsData['groups'][number]
export type FeishuStatusRes = FeishuConnectorStatusRes

export type FeishuQrStartRes = {
  flow_id: string
  url: string
  user_code?: string
  expires_at: number
  mode: 'lark-login' | 'app-register'
}

export type FeishuQrPollRes = {
  status: 'pending' | 'ready' | 'applied' | 'expired' | 'error'
  app_id_masked?: string
  open_id?: string
  error?: string
}

export type PendingConnectorAck = {
  file: string
  keys: string[]
  values: unknown
  hash: string
}

export type McpServerSummary = {
  id: string
  enabled: boolean
  group: string
  transport: 'stdio' | 'http'
  writeCapable: boolean
  engines: string[]
  estimatedTools: number
}

export type McpRegistrySummary = {
  injectUntread: boolean
  conflictPolicy: 'untread' | 'native'
  softToolLimit: number
  totalCount: number
  enabledCount: number
  writeCapableCount: number
  estimatedTools: number
  overSoftLimit: boolean
  servers: McpServerSummary[]
}

export const SOURCE_KIND_META: Record<string, { label: string; icon: IconName }> = {
  'feishu-mail': { label: '飞书邮箱（只读）', icon: 'mail' },
  git: { label: 'Git 仓库动态', icon: 'git' },
  fetch: { label: '网页追踪', icon: 'globe' },
  command: { label: 'Command 插件', icon: 'terminal' },
}

export const GROUP_MODE_OPTS: { value: 'off' | 'mention' | 'always'; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'mention', label: '仅 @我' },
  { value: 'always', label: '全监听' },
]

export const MCP_GROUP_LABELS: Record<string, string> = {
  calendar: '日历',
  mail: '邮件',
  docs: '文档',
  code: '代码',
  knowledge: '知识',
  custom: '自定义',
}

export function newClientOpId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/** Summarize declarative `mcp.yaml` form values for the compact ConnectorsPane entry card. */
export function summarizeMcpRegistry(values: unknown): McpRegistrySummary {
  const obj = values && typeof values === 'object' && !Array.isArray(values)
    ? (values as Record<string, unknown>)
    : {}
  const injectUntread = typeof obj.inject_untread === 'boolean' ? obj.inject_untread : true
  const conflictPolicy: 'untread' | 'native' = obj.conflict_policy === 'native' ? 'native' : 'untread'
  const rawLimit = typeof obj.soft_tool_limit === 'number' && Number.isFinite(obj.soft_tool_limit)
    ? Math.max(5, Math.round(obj.soft_tool_limit))
    : 40

  const rawServers = Array.isArray(obj.servers) ? obj.servers : []
  const servers: McpServerSummary[] = []
  for (const item of rawServers) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id) continue
    const enabled = rec.enabled !== false
    const group = typeof rec.group === 'string' && rec.group in MCP_GROUP_LABELS ? rec.group : 'custom'
    const transport: 'stdio' | 'http' = rec.transport === 'http' ? 'http' : 'stdio'
    const writeCapable = rec.write_capable === true
    const engines = Array.isArray(rec.engines)
      ? rec.engines.filter((e): e is string => typeof e === 'string' && e.length > 0)
      : []
    const estimatedTools =
      typeof rec.estimated_tools === 'number' && Number.isFinite(rec.estimated_tools)
        ? Math.max(1, Math.round(rec.estimated_tools))
        : 8
    servers.push({ id, enabled, group, transport, writeCapable, engines, estimatedTools })
  }

  const enabledServers = servers.filter((s) => s.enabled)
  const writeCapableCount = enabledServers.filter((s) => s.writeCapable).length
  const baseTools = injectUntread ? 18 : 0
  const estimatedTools = baseTools + enabledServers.reduce((sum, s) => sum + s.estimatedTools, 0)

  return {
    injectUntread,
    conflictPolicy,
    softToolLimit: rawLimit,
    totalCount: servers.length,
    enabledCount: enabledServers.length,
    writeCapableCount,
    estimatedTools,
    overSoftLimit: estimatedTools > rawLimit,
    servers,
  }
}
