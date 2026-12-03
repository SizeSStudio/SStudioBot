import { useEffect, useMemo, useRef } from 'react'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { Icon, type IconName } from '../../lib/icons.tsx'
import { usePresence } from '../../lib/motion.ts'

export type SlashCommand = {
  name: string
  label: string
  description: string
  group: '会话控制' | '切换档位' | '快捷跳转'
  icon: IconName
}

export const DEFAULT_SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: 'new', label: '/new', description: '清空当前上下文，开启一段新对话', group: '会话控制', icon: 'plus' },
  { name: 'task', label: '/task', description: '派活给在线节点与执行器（自动带入当前上下文）', group: '会话控制', icon: 'tasks' },
  { name: 'stop', label: '/stop', description: '立即中止当前正在生成的这一轮回复', group: '会话控制', icon: 'stop' },
  { name: 'cancel', label: '/cancel', description: '取消当前排队与执行中的请求', group: '会话控制', icon: 'close' },
  { name: 'ease', label: '/ease', description: '切换省心模式（只推必须你拍板的事项）', group: '会话控制', icon: 'bell' },
  { name: 'work', label: '/work', description: '将本轮切换为干活档 (work) 模型', group: '切换档位', icon: 'work' },
  { name: 'expert', label: '/expert', description: '将本轮切换为专家档 (expert) 模型', group: '切换档位', icon: 'sparkle' },
  { name: 'light', label: '/light', description: '将本轮切换为轻量档 (light) 模型', group: '切换档位', icon: 'cpu' },
  { name: 'models', label: '/models', description: '打开设置 · 模型与供应商路由', group: '快捷跳转', icon: 'sliders' },
  { name: 'connectors', label: '/connectors', description: '打开设置 · 飞书 / 微信 / 信息源接入', group: '快捷跳转', icon: 'plug' },
]

export function filterSlashCommands(commands: readonly SlashCommand[], rawQuery: string): SlashCommand[] {
  const q = rawQuery.replace(/^\/+/, '').trim().toLowerCase()
  if (!q) return [...commands]
  return commands.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.group.toLowerCase().includes(q),
  )
}

/**
 * Pure keyboard event helper for a composer textarea hosting SlashPopover.
 * Returns true if the key event was consumed (Up/Down/Enter/Tab/Escape); skips IME composition.
 */
export function handleSlashKeyDown(
  e: { key: string; preventDefault: () => void; nativeEvent?: KeyboardEvent },
  opts: {
    open: boolean
    filteredCount: number
    focusedIndex: number
    onFocusedIndexChange: (next: number) => void
    onConfirm: (index: number) => void
    onClose: () => void
  },
): boolean {
  if (!opts.open) return false
  if (e.nativeEvent && isComposingKey(e.nativeEvent)) return false
  if (e.key === 'Escape') {
    e.preventDefault()
    opts.onClose()
    return true
  }
  if (opts.filteredCount === 0) return false
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    opts.onFocusedIndexChange((opts.focusedIndex + 1) % opts.filteredCount)
    return true
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    opts.onFocusedIndexChange((opts.focusedIndex - 1 + opts.filteredCount) % opts.filteredCount)
    return true
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault()
    opts.onConfirm(opts.focusedIndex)
    return true
  }
  return false
}

export type SlashPopoverProps = {
  open: boolean
  /** Everything typed after `/` up to the cursor. */
  query: string
  commands?: readonly SlashCommand[]
  focusedIndex: number
  onFocusedIndexChange: (index: number) => void
  onSelect: (command: SlashCommand) => void
  onClose: () => void
}

/**
 * Cindy-style `/` slash-command floating popover anchored above the chat composer.
 */
export function SlashPopover({
  open,
  query,
  commands = DEFAULT_SLASH_COMMANDS,
  focusedIndex,
  onFocusedIndexChange,
  onSelect,
  onClose,
}: SlashPopoverProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const focusedRef = useRef<HTMLButtonElement>(null)
  const { mounted, closing } = usePresence(open)
  // While exiting, keep showing what was on screen when it closed (the composer has usually
  // cleared the `/query` already) so the fade-out doesn't flash the full command list.
  const shown = useRef({ query, focusedIndex })
  if (open) shown.current = { query, focusedIndex }
  const viewQuery = open ? query : shown.current.query
  const viewIndex = open ? focusedIndex : shown.current.focusedIndex
  const filtered = useMemo(() => filterSlashCommands(commands, viewQuery), [commands, viewQuery])

  useEffect(() => {
    if (!open || filtered.length === 0) return
    if (focusedIndex < 0 || focusedIndex >= filtered.length) onFocusedIndexChange(0)
  }, [open, filtered.length, focusedIndex, onFocusedIndexChange])

  useEffect(() => {
    if (!open) return
    focusedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [open, focusedIndex])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open, onClose])

  if (!mounted) return null

  return (
    <div
      ref={rootRef}
      role="listbox"
      aria-label="斜杠命令"
      data-testid="slash-popover"
      data-closing={closing || undefined}
      aria-hidden={closing || undefined}
      className="ut-pop ut-pop-up origin-bottom-left absolute left-0 bottom-full mb-2 z-30 w-[min(360px,100%)] ut-card shadow-[var(--shadow-lg)] overflow-hidden"
    >
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
        <span>斜杠命令</span>
        <span className="font-mono">↑↓ 选择 · ↵ 执行 · ESC 关闭</span>
      </div>
      <div className="max-h-[280px] overflow-y-auto py-1">
        {filtered.length === 0 ? (
          <div className="px-3.5 py-5 text-center text-xs text-[var(--ink-tertiary)]">
            没有匹配的命令「/{viewQuery.replace(/^\/+/, '')}」
          </div>
        ) : (
          filtered.map((cmd, idx) => {
            const active = idx === viewIndex
            const prevGroup = idx > 0 ? filtered[idx - 1]!.group : null
            const showGroup = cmd.group !== prevGroup
            return (
              <div key={cmd.name}>
                {showGroup ? (
                  <div className="px-3 pt-1.5 pb-0.5 text-[10.5px] font-medium text-[var(--ink-tertiary)]">
                    {cmd.group}
                  </div>
                ) : null}
                <button
                  ref={active ? focusedRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-testid={`slash-cmd-${cmd.name}`}
                  onMouseEnter={() => onFocusedIndexChange(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onSelect(cmd)}
                  className={`w-full px-3 py-1.5 text-left flex items-center gap-2.5 transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <Icon
                    name={cmd.icon}
                    size={13}
                    className={active ? 'text-[var(--accent)] shrink-0' : 'text-[var(--ink-tertiary)] shrink-0'}
                  />
                  <span className="font-mono text-xs font-medium shrink-0">{cmd.label}</span>
                  <span className="text-[11.5px] text-[var(--ink-secondary)] truncate flex-1">
                    {cmd.description}
                  </span>
                </button>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
