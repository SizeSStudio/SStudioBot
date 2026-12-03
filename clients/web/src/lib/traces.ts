// Pure display, hint-routing and grouping helpers for glue-layer action traces (#117).
import type { ActionTraceSummary } from '../../../../protocol/api/traces.ts'
import type { SettingsPane } from './workbench.ts'

export type TraceCategoryFilter = 'all' | 'triage' | 'push' | 'approval' | 'lens' | 'task' | 'guard'
export type TraceStatusFilter = 'all' | 'issues' | 'active' | 'done'

export interface ActionHintTarget {
  label: string
  pane: SettingsPane
  configFile?: string
}

export const TRACE_CATEGORIES: readonly { id: TraceCategoryFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'triage', label: '分拣' },
  { id: 'push', label: '推送' },
  { id: 'approval', label: '审批' },
  { id: 'lens', label: '镜头' },
  { id: 'task', label: '任务' },
  { id: 'guard', label: '守卫' },
]

export const TRACE_STATUS_FILTERS: readonly { id: TraceStatusFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'issues', label: '仅阻塞与失败' },
  { id: 'active', label: '进行中' },
  { id: 'done', label: '已完成' },
]

const CATEGORY_LABELS: Record<string, string> = {
  triage: '分拣',
  push: '推送',
  approval: '审批',
  lens: '镜头',
  task: '任务',
  guard: '守卫',
}

const STAGE_LABELS: Record<string, string> = {
  observe: '观察',
  start: '启动',
  skip: '跳过',
  classify: '分拣定级',
  release_skip: '自动收口',
  reaction_close: '表情结案',
  reaction_poll: '表情轮询',
  enqueue: '入队',
  quiet_defer: '静默顺延',
  route: '路由',
  deliver: '送达回执',
  read_close: '已读收口',
  expire: '超时作废',
  validate: '草稿校验',
  draft: '起草审批',
  card_deliver: '卡片投递',
  decide: '审批决定',
  close: '状态收口',
  ready_check: '就绪检查',
  dispatch: '派发执行器',
  execute: '执行中',
  waiting_node: '等待节点',
  open_session: '开启会话',
  tool: '工具调用',
  gate: '门禁 / 审批',
  quota: '额度等待',
  pr: 'PR 产出',
  interrupted: '中断待续',
  cancel: '已取消',
  retry: '排期重试',
  finish: '终态落账',
  check: '守卫检查',
  allow: '守卫放行',
  ask_card: '看一眼卡',
  deny: '守卫拦截',
  card_result: '审批回执',
  mcp_inject: 'MCP 下发',
  storage_prune: '存储清理',
}

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category
}

export function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage
}

export function statusMeta(status: string): { label: string; tone: 'ok' | 'warn' | 'danger' | 'accent' | 'neutral' } {
  switch (status) {
    case 'blocked':
      return { label: '阻塞', tone: 'warn' }
    case 'failed':
      return { label: '失败', tone: 'danger' }
    case 'running':
      return { label: '执行中', tone: 'accent' }
    case 'queued':
      return { label: '排队中', tone: 'neutral' }
    case 'done':
      return { label: '已完成', tone: 'ok' }
    default:
      return { label: status, tone: 'neutral' }
  }
}

export function isIssueStatus(status: string): boolean {
  return status === 'blocked' || status === 'failed'
}

export function formatDurationMs(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  const mins = Math.floor(ms / 60_000)
  const secs = Math.round((ms % 60_000) / 1000)
  return secs > 0 ? `${mins}m${secs}s` : `${mins}m`
}

const VALID_PANES: ReadonlySet<SettingsPane> = new Set([
  'profile',
  'appearance',
  'shortcuts',
  'connectors',
  'models',
  'jobs',
  'memory',
  'secrets',
  'devices',
  'status',
  'config',
])

const PANE_ACTION_LABELS: Record<SettingsPane, string> = {
  models: '设置 › 模型与路由',
  connectors: '设置 › 外部连接',
  config: '设置 › 配置文件',
  devices: '设置 › 节点与设备',
  jobs: '设置 › 定时任务',
  secrets: '设置 › 密钥管理',
  profile: '设置 › 个人资料',
  status: '设置 › 运行状态',
  memory: '设置 › 记忆库',
  appearance: '设置 › 外观',
  shortcuts: '设置 › 快捷键',
}

/** Parse structured `action_hint` (e.g. `settings:models`, `settings:config:channels.yaml`) into a safe in-app route. */
export function parseActionHint(hint: string | null | undefined): ActionHintTarget | null {
  if (!hint) return null
  const trimmed = hint.trim()
  if (!trimmed.startsWith('settings:')) return null
  const parts = trimmed.split(':')
  const rawPane = parts[1] as SettingsPane | undefined
  if (!rawPane || !VALID_PANES.has(rawPane)) return null
  const configFile = rawPane === 'config' && parts[2] ? parts.slice(2).join(':') : undefined
  const label = configFile ? `配置 ${configFile}` : PANE_ACTION_LABELS[rawPane]
  return { label, pane: rawPane, ...(configFile ? { configFile } : {}) }
}

/** Partition trace summaries into priority issues (`blocked`/`failed`), active (`running`/`queued`), and settled (`done`). */
export function partitionTraces(traces: readonly ActionTraceSummary[]): {
  issues: ActionTraceSummary[]
  active: ActionTraceSummary[]
  done: ActionTraceSummary[]
} {
  const issues: ActionTraceSummary[] = []
  const active: ActionTraceSummary[] = []
  const done: ActionTraceSummary[] = []
  for (const t of traces) {
    if (isIssueStatus(t.status)) issues.push(t)
    else if (t.status === 'running' || t.status === 'queued') active.push(t)
    else done.push(t)
  }
  return { issues, active, done }
}
