import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { store } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { useList } from '../../../app/src/store/hooks.ts'
import { Icon, type IconName } from '../lib/icons.tsx'
import { MotionIndicator } from '../lib/motion.ts'
import { useTheme } from '../lib/theme.ts'
import type { NavTab, SettingsPane } from '../lib/workbench.ts'

type CmdItem = {
  id: string
  group: string
  label: string
  hint?: string
  icon: IconName
  run: () => void
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onSelectThread,
  onNewThread,
  onOpenMatter,
  onToggleSidebar,
  onToggleInspector,
  onOpenSettings,
}: {
  open: boolean
  onClose: () => void
  onNavigate: (tab: NavTab) => void
  onSelectThread: (threadId: string) => void
  onNewThread: (domain?: 'work' | 'personal') => void
  onOpenMatter?: (id: string) => void
  onToggleSidebar: () => void
  onToggleInspector: () => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  const dlgRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [idx, setIdx] = useState(0)
  const { resolved, toggle } = useTheme()

  const threads = useList(store, 'thread', (r) => r.data.status !== 'archived')
  const matters = useList(store, 'matter', (r) => r.data.status === 'open' || r.data.status === 'active')

  // Layout effect: the query reset re-renders before the first painted frame, so the enter
  // transition never flashes the previous search. Closing restores focus to the opener natively.
  useLayoutEffect(() => {
    const d = dlgRef.current
    if (!d) return
    if (open) {
      setQuery('')
      setIdx(0)
      if (!d.open) d.showModal()
      inputRef.current?.focus()
    } else if (d.open) {
      d.close()
    }
  }, [open])

  const items = useMemo<CmdItem[]>(() => {
    const base: CmdItem[] = [
      { id: 'nav-chat', group: '工作台', label: '前往 对话', hint: '⌘1', icon: 'chat', run: () => onNavigate('chat') },
      { id: 'nav-work', group: '工作台', label: '前往 办事（审批 · 事项 · 任务）', hint: '⌘2', icon: 'work', run: () => onNavigate('work') },
      { id: 'nav-reflect', group: '工作台', label: '前往 回看（前瞻 · 互参 · 时间线）', hint: '⌘3', icon: 'reflect', run: () => onNavigate('reflect') },
      { id: 'nav-self', group: '工作台', label: '前往 自己（当下功课 · 习气与节律）', hint: '⌘4', icon: 'self', run: () => onNavigate('self') },
      { id: 'act-new', group: '快捷动作', label: '新建工作对话线程', hint: '⌘N', icon: 'plus', run: () => onNewThread('work') },
      { id: 'act-new-personal', group: '快捷动作', label: '新建私人对话线程（仅本机可见）', hint: '⌘⇧N', icon: 'shield', run: () => onNewThread('personal') },
      { id: 'act-theme', group: '快捷动作', label: resolved === 'dark' ? '切换浅色主题（素瓷靛水）' : '切换深色主题（寒山银墨）', hint: '主题', icon: resolved === 'dark' ? 'sun' : 'moon', run: toggle },
      { id: 'act-sidebar', group: '快捷动作', label: '折叠 / 展开左侧导航栏', hint: '⌘B', icon: 'sidebar', run: onToggleSidebar },
      { id: 'act-inspector', group: '快捷动作', label: '显示 / 隐藏右侧检查器', hint: '⌘\\', icon: 'inspector', run: onToggleInspector },
      { id: 'set-profile', group: '设置中心', label: '设置 · 个人资料与初始化（身份 / 出生信息 / 视角）', icon: 'self', run: () => onOpenSettings('profile') },
      { id: 'set-appear', group: '设置中心', label: '设置 · 外观与排版（实时预览）', hint: '⌘,', icon: 'sun', run: () => onOpenSettings('appearance') },
      { id: 'set-connectors', group: '设置中心', label: '设置 · 接入源与通道插件（飞书 / 邮箱 / 信息源）', icon: 'plug', run: () => onOpenSettings('connectors') },
      { id: 'set-models', group: '设置中心', label: '设置 · 模型与供应商路由', icon: 'cpu', run: () => onOpenSettings('models') },
      { id: 'set-jobs', group: '设置中心', label: '设置 · 定时任务与夜间整理', icon: 'clock', run: () => onOpenSettings('jobs') },
      { id: 'set-memory', group: '设置中心', label: '设置 · 记忆库检索与版本回滚', icon: 'book', run: () => onOpenSettings('memory') },
      { id: 'set-status', group: '设置中心', label: '设置 · 运行状态与周体检', icon: 'server', run: () => onOpenSettings('status') },
      { id: 'set-secrets', group: '设置中心', label: '设置 · 密钥管理（只写）', icon: 'key', run: () => onOpenSettings('secrets') },
      { id: 'set-devices', group: '设置中心', label: '设置 · 设备、节点与配对', icon: 'shield', run: () => onOpenSettings('devices') },
      { id: 'set-config', group: '设置中心', label: '设置 · 高级配置（YAML 表单）', icon: 'sliders', run: () => onOpenSettings('config') },
    ]

    const threadCmds: CmdItem[] = [...threads]
      .sort((a, b) => (b.data.last_item_at ?? b.data.created_at) - (a.data.last_item_at ?? a.data.created_at))
      .slice(0, 12)
      .map((t) => ({
        id: `t-${t.data.id}`,
        group: '最近对话',
        label: t.data.title || (t.data.lane === 'console:main' ? '主对话' : `对话 ${t.data.id.slice(0, 6)}`),
        hint: t.data.domain === 'personal' ? '私人' : '工作',
        icon: 'thread',
        run: () => { onSelectThread(t.data.id); onNavigate('chat') },
      }))

    const matterCmds: CmdItem[] = matters.slice(0, 8).map((m) => ({
      id: `m-${m.data.id}`,
      group: '在办事项',
      label: m.data.title || `事项 #${m.data.id}`,
      hint: m.data.status,
      icon: 'work',
      run: () => {
        if (onOpenMatter) onOpenMatter(m.data.id)
        else onNavigate('work')
      },
    }))

    return [...base, ...threadCmds, ...matterCmds]
  }, [threads, matters, resolved, toggle, onNavigate, onSelectThread, onNewThread, onOpenMatter, onToggleSidebar, onToggleInspector, onOpenSettings])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.group.toLowerCase().includes(q) ||
        (it.hint?.toLowerCase().includes(q) ?? false),
    )
  }, [items, query])

  useEffect(() => {
    setIdx((prev) => (filtered.length ? Math.min(prev, filtered.length - 1) : 0))
  }, [filtered.length])

  // Keep the keyboard-selected row visible inside the 360px scroller.
  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, idx, filtered])

  const execute = (item: CmdItem | undefined) => {
    if (!item) return
    onClose()
    item.run()
  }

  return (
    <dialog
      ref={dlgRef}
      closedby="any"
      data-testid="command-palette"
      aria-label="快速命令面板"
      className="ut-dialog ut-dialog-scale mx-auto mt-[14vh] w-[min(560px,calc(100vw-32px))]"
      onClose={onClose}
      onClick={(e) => {
        // Fallback light-dismiss for runtimes without closedby; skip if it already closed natively.
        if (e.target !== dlgRef.current || !dlgRef.current.open) return
        const r = dlgRef.current.getBoundingClientRect()
        if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) onClose()
      }}
    >
      <div className="ut-card overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
          <Icon name="search" size={16} className="text-[var(--ink-tertiary)]" />
          <input
            ref={inputRef}
            data-testid="cmd-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={filtered[idx] ? `${listId}-${filtered[idx].id}` : undefined}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIdx(0) }}
            onKeyDown={(e) => {
              if (isComposingKey(e.nativeEvent)) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                execute(filtered[idx])
              }
            }}
            placeholder="输入命令、对话标题、事项或设置项…"
            className="flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          <kbd className="ut-kbd">ESC</kbd>
        </div>

        <div ref={listRef} className="max-h-[360px] overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="ut-fade px-4 py-8 text-center text-xs text-[var(--ink-tertiary)]">没有找到匹配项</div>
          ) : (
            // Motion group lives inside the scroller so scrolling never reads as indicator movement.
            <div id={listId} role="listbox" aria-label="命令" data-motion-group>
              {filtered.map((item, i) => {
                const prevGroup = i > 0 ? filtered[i - 1]!.group : null
                const showGroup = item.group !== prevGroup
                const active = i === idx
                return (
                  <div key={item.id}>
                    {showGroup ? (
                      <div className="px-4 pt-2 pb-1 text-[11px] font-medium text-[var(--ink-tertiary)]">
                        {item.group}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      id={`${listId}-${item.id}`}
                      role="option"
                      aria-selected={active}
                      tabIndex={-1}
                      data-testid={`cmd-item-${item.id}`}
                      onMouseMove={() => { if (!active) setIdx(i) }}
                      onClick={() => execute(item)}
                      className={`relative isolate w-full flex items-center gap-2.5 px-4 py-2 text-left text-[13px] transition-colors ${
                        active
                          ? 'text-[var(--accent)] font-medium'
                          : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {active ? <MotionIndicator className="bg-[var(--accent-soft)]" /> : null}
                      <Icon name={item.icon} size={15} className={active ? 'text-[var(--accent)]' : 'text-[var(--ink-tertiary)]'} />
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.hint ? (
                        <span className="text-[11px] text-[var(--ink-tertiary)] font-mono shrink-0">{item.hint}</span>
                      ) : null}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}
