import { useMemo, useState } from 'react'
import type { Item } from '../../../../../protocol/api/entities.ts'
import { Icon } from '../../lib/icons.tsx'
import { fmtTime } from '../../lib/runtime.tsx'
import { CodeBlock } from '../../render/CodeBlock.tsx'

const KEY_ARG_BY_TOOL: Record<string, readonly string[]> = {
  read_file: ['path', 'file_path'],
  write_file: ['path', 'file_path'],
  memory_read: ['path'],
  memory_search: ['q', 'query'],
  kb_search: ['query', 'q'],
  kb_claims: ['query', 'entity', 'status'],
  kb_read_chunk: ['artifact_id', 'path'],
  kb_outline: ['artifact_id', 'path'],
  kb_browse: ['domain', 'kind'],
  bash: ['cmd', 'command'],
  send: ['to', 'channel'],
  reply: ['text'],
  dispatch_task: ['goal', 'repo'],
  task_start: ['goal', 'repo'],
  task_list: ['status'],
  task_steer: ['text', 'id'],
  task_stop: ['id'],
  task_cancel: ['id'],
}

const TOOL_LABEL_ZH: Record<string, string> = {
  memory_read: '读记忆',
  memory_write: '写记忆',
  memory_search: '查记忆',
  kb_overview: '看知识库概览',
  kb_search: '搜知识库',
  kb_browse: '浏览知识库',
  kb_claims: '核对事实声明',
  kb_read_chunk: '读知识片段',
  kb_outline: '看文档大纲',
  kb_timeline: '看知识时间线',
  kb_people: '查人物脉络',
  kb_recent: '看近期更新',
  kb_views: '看知识视图',
  read_file: '读文件',
  write_file: '写文件',
  bash: '执行命令',
  dispatch_task: '派发后台任务',
  task_start: '派发后台任务',
  task_list: '查看后台任务',
  task_steer: '给后台任务插话',
  task_stop: '暂停后台任务',
  task_cancel: '取消后台任务',
  matter_list: '查事项列表',
  matter_update: '更新事项',
  send: '起草外发',
  reply: '回复',
}

function friendlyToolName(name: string): string {
  const bare = name.replace(/^mcp_untread_/, '')
  return TOOL_LABEL_ZH[bare] ?? bare
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** Extract a concise semantic one-liner like `read_file(hub/src/proxy.ts)` from a tool item. */
export function toolHeadline(item: Item): { name: string; arg: string | null } {
  const name = item.name || '工具调用'
  const body = asObj(item.body)
  const args = asObj(body?.args)
  if (!args) return { name, arg: null }

  const preferred = KEY_ARG_BY_TOOL[name] ?? ['path', 'file_path', 'cmd', 'command', 'q', 'query', 'id', 'url']
  for (const k of preferred) {
    const val = args[k]
    if (typeof val === 'string' && val.trim()) {
      const compact = val.replace(/\s+/g, ' ').trim()
      return { name, arg: compact.length > 56 ? `${compact.slice(0, 54)}…` : compact }
    }
  }
  return { name, arg: null }
}

export function fmtDurationMs(start: number, end: number | null | undefined): string | null {
  if (!end || end < start) return null
  const ms = end - start
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const m = Math.floor(ms / 60_000)
  const s = Math.round((ms % 60_000) / 1000)
  return `${m}m${s}s`
}

function formatJson(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return null
  }
}

function ToolRow({
  item,
  onExpandItem,
}: {
  item: Item
  onExpandItem?: (item: Item, expanded: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const head = useMemo(() => toolHeadline(item), [item])
  const duration = useMemo(() => fmtDurationMs(item.ts, item.ended), [item.ts, item.ended])
  const body = asObj(item.body)
  const argsText = useMemo(() => formatJson(body?.args), [body])
  const resultText = useMemo(() => formatJson(body?.result), [body])

  const dotCls =
    item.status === 'running'
      ? 'bg-[var(--status-warn)] animate-pulse'
      : item.status === 'error'
        ? 'bg-[var(--status-danger)]'
        : 'bg-[var(--status-ok)]'

  const toggle = () => {
    const next = !open
    setOpen(next)
    onExpandItem?.(item, next)
  }

  return (
    <div className="border-b last:border-b-0 border-[var(--border-subtle)]/70">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-[var(--bg-subtle)]/65 transition-colors rounded-[var(--r-micro)]"
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
        <span className="text-xs font-medium text-[var(--ink-primary)] shrink-0">
          {friendlyToolName(head.name)}
        </span>
        {friendlyToolName(head.name) !== head.name ? (
          <span className="font-mono text-xs text-[var(--ink-tertiary)] shrink-0">
            {head.name}
          </span>
        ) : null}
        {head.arg ? (
          <span className="font-mono text-xs text-[var(--ink-tertiary)] truncate min-w-0 flex-1">
            {head.arg}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <span className="text-xs text-[var(--ink-tertiary)] ut-num shrink-0">
          {item.status === 'running' ? '执行中…' : duration ?? fmtTime(item.ts)}
        </span>
        <Icon name={open ? 'chevronDown' : 'chevron'} size={12} className="text-[var(--ink-tertiary)] shrink-0" />
      </button>

      {open ? (
        <div className="px-2.5 pb-2.5 pt-1 flex flex-col gap-2">
          {argsText ? (
            <div>
              <div className="text-xs text-[var(--ink-tertiary)] mb-0.5">输入参数</div>
              <CodeBlock text={argsText} lang="json" />
            </div>
          ) : null}
          {resultText ? (
            <div>
              <div className="text-xs text-[var(--ink-tertiary)] mb-0.5">
                返回结果{item.truncated ? '（已截断）' : ''}
              </div>
              <CodeBlock text={resultText} lang="text" />
            </div>
          ) : null}
          {!argsText && !resultText ? (
            <div className="text-xs text-[var(--ink-tertiary)]">暂无详细输出</div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export type ToolActionsGroupProps = {
  items: readonly Item[]
  /** Called when a user expands or collapses an individual tool row (e.g., to wire `conn.expand(item.id)`). */
  onExpandItem?: (item: Item, expanded: boolean) => void
  defaultExpanded?: boolean
}

/**
 * Cindy-style grouped collapsible block for consecutive tool calls in the chat timeline.
 * Renders a single quiet summary header (no heavy stacked boxes) that expands into a left-railed list.
 */
export function ToolActionsGroup({
  items,
  onExpandItem,
  defaultExpanded = false,
}: ToolActionsGroupProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)

  const summary = useMemo(() => {
    const runningItem = [...items].reverse().find((it) => it.status === 'running')
    const running = Boolean(runningItem)
    const failed = items.filter((it) => it.status === 'error').length
    const names: string[] = []
    for (const it of items) {
      const n = friendlyToolName(it.name || '工具')
      if (!names.includes(n)) names.push(n)
    }
    const firstStart = items.reduce((m, it) => Math.min(m, it.ts), items[0]?.ts ?? 0)
    const lastEnd = items.reduce((m, it) => Math.max(m, it.ended ?? 0), 0)
    const totalDur = running ? null : fmtDurationMs(firstStart, lastEnd || null)
    const shownNames = names.slice(0, 3).join(' · ') + (names.length > 3 ? ` 等 ${names.length} 项` : '')
    const runningHead = runningItem ? toolHeadline(runningItem) : null
    return { running, failed, shownNames, totalDur, runningHead }
  }, [items])

  if (items.length === 0) return null

  const dotCls = summary.running
    ? 'bg-[var(--status-warn)] animate-pulse'
    : summary.failed > 0
      ? 'bg-[var(--status-danger)]'
      : 'bg-[var(--status-ok)]'

  return (
    <div data-testid="tool-actions-group" className="my-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left rounded-[var(--r-inset)] border text-xs transition-colors ${
          summary.running
            ? 'border-[var(--accent)]/30 bg-[var(--accent-soft)]/35 text-[var(--ink-primary)]'
            : 'border-[var(--border-subtle)]/80 bg-[var(--bg-subtle)]/40 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]/80'
        }`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
        <Icon name="terminal" size={12} className="text-[var(--ink-tertiary)] shrink-0" />
        <span className="truncate min-w-0 flex-1">
          {summary.running && summary.runningHead ? (
            <>
              正在{friendlyToolName(summary.runningHead.name)}
              {summary.runningHead.arg ? (
                <span className="ml-1.5 font-mono text-xs text-[var(--ink-tertiary)]">
                  {summary.runningHead.arg}
                </span>
              ) : null}
              {items.length > 1 ? <span className="ml-1.5 text-[var(--ink-tertiary)]">（第 {items.length} 步）</span> : null}
            </>
          ) : (
            <>
              用了 {items.length} 步工具
              {summary.shownNames ? ` · ${summary.shownNames}` : ''}
              {summary.failed > 0 ? `（${summary.failed} 步异常）` : ''}
            </>
          )}
        </span>
        {summary.totalDur ? (
          <span className="text-xs font-mono ut-num text-[var(--ink-tertiary)] shrink-0">
            {summary.totalDur}
          </span>
        ) : null}
        <Icon
          name={expanded ? 'chevronDown' : 'chevron'}
          size={13}
          className="text-[var(--ink-tertiary)] shrink-0"
        />
      </button>

      {expanded ? (
        <div className="mt-1 ml-2.5 pl-2.5 border-l-2 border-[var(--border-strong)]/70 flex flex-col">
          {items.map((item) => (
            <ToolRow key={item.id} item={item} onExpandItem={onExpandItem} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
