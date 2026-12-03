import { useEffect, useMemo, useRef, useState } from 'react'
import type { Thread } from '../../../../../protocol/api/entities.ts'
import type { LocalHubState, Pairing as BridgePairing } from '../../../../shared/src/bridge.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import type { Rec } from '../../../../shared/src/store/store.ts'
import { actions, store, type useConn, type usePairing } from '../../conn/client.ts'
import { useList } from '../../store/hooks.ts'
import { Icon, type IconName } from '../../lib/icons.tsx'
import {
  buildSidebarThreadGroups,
  SIDEBAR_GROUP_BY_MATTER_KEY,
} from '../../lib/matter-detail.ts'
import { MotionIndicator } from '../../lib/motion.ts'
import { usePersistedBool, type NavTab } from '../../lib/workbench.ts'
import type { ConnStatusMeta } from './WorkbenchTitlebar.tsx'

export const NAV_ITEMS: { id: NavTab; label: string; icon: IconName; shortcut: string }[] = [
  { id: 'chat', label: '对话', icon: 'chat', shortcut: '⌘1' },
  { id: 'work', label: '办事', icon: 'work', shortcut: '⌘2' },
  { id: 'reflect', label: '回看', icon: 'reflect', shortcut: '⌘3' },
  { id: 'self', label: '自己', icon: 'self', shortcut: '⌘4' },
]

export function WorkbenchSidebar({
  activeTab,
  onNavigate,
  activeThreadId,
  onSelectThread,
  onNewThread,
  activeMatterId,
  onOpenMatter,
  allThreads,
  matterTitleMap,
  matterDomainMap,
  pairing,
  pairMeta,
  localStatus,
  connState,
  connMeta,
  cmdOpen,
  onOpenCommandPalette,
  onDismissPeek,
}: {
  activeTab: NavTab
  onNavigate: (tab: NavTab) => void
  activeThreadId: string | null
  onSelectThread: (id: string) => void
  onNewThread: (opts?: 'work' | 'personal' | { domain?: 'work' | 'personal'; matterId?: number }) => void
  activeMatterId: string | null
  onOpenMatter?: (id: string | null) => void
  allThreads: Rec<'thread'>[]
  matterTitleMap: Map<number, string>
  matterDomainMap: Map<number, 'work' | 'personal'>
  pairing: ReturnType<typeof usePairing>
  pairMeta: BridgePairing | null
  localStatus: LocalHubState | null
  connState: ReturnType<typeof useConn>
  connMeta: ConnStatusMeta
  cmdOpen: boolean
  onOpenCommandPalette: () => void
  onDismissPeek: () => void
}) {
  const [threadQuery, setThreadQuery] = useState('')
  const [groupByMatter, setGroupByMatter] = usePersistedBool(SIDEBAR_GROUP_BY_MATTER_KEY, true)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [showArchived, setShowArchived] = useState(false)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const newMenuRef = useRef<HTMLDivElement>(null)

  const reads = useList(store, 'read')
  const nodes = useList(store, 'node')
  const pendingApprovals = useList(store, 'approval', (r) => r.data.status === 'pending')
  const onlineNodesCount = useMemo(() => nodes.filter((n) => n.data.status === 'online').length, [nodes])

  const readMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of reads) {
      if (r.data.upto_ts != null) m.set(r.data.ref, r.data.upto_ts)
    }
    return m
  }, [reads])

  const { openThreads, archivedThreads } = useMemo(() => {
    const q = threadQuery.trim().toLowerCase()
    const matches = (t: Thread) => {
      if (!q) return true
      const label = (t.title || (t.lane === 'console:main' ? '主对话' : t.id)).toLowerCase()
      return label.includes(q) || t.id.toLowerCase().includes(q)
    }
    const sortFn = (a: Rec<'thread'>, b: Rec<'thread'>) => {
      if (a.data.pinned !== b.data.pinned) return a.data.pinned ? -1 : 1
      return (b.data.last_item_at ?? b.data.created_at) - (a.data.last_item_at ?? a.data.created_at)
    }
    const open = allThreads.filter((r) => r.data.status !== 'archived' && matches(r.data)).sort(sortFn)
    const archived = allThreads.filter((r) => r.data.status === 'archived' && matches(r.data)).sort(sortFn)
    return { openThreads: open, archivedThreads: archived }
  }, [allThreads, threadQuery])

  const groupedOpenThreads = useMemo(
    () => buildSidebarThreadGroups(openThreads, matterTitleMap, matterDomainMap),
    [openThreads, matterTitleMap, matterDomainMap],
  )

  useEffect(() => {
    if (!newMenuOpen && !renamingId) return
    const onDown = (e: MouseEvent) => {
      if (newMenuOpen && newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !cmdOpen && !e.defaultPrevented) {
        if (newMenuOpen) {
          e.preventDefault()
          setNewMenuOpen(false)
        } else if (renamingId) {
          e.preventDefault()
          setRenamingId(null)
        }
      }
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [newMenuOpen, renamingId, cmdOpen])

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim()
    setRenamingId(null)
    if (trimmed) void actions.patchThread(id, { title: trimmed })
  }

  const renderThreadRow = (rec: Rec<'thread'>, isArchived: boolean, mainlineId?: number) => {
    const t = rec.data
    const isSelected = activeTab === 'chat' && activeThreadId === t.id
    const isMain = t.lane === 'console:main'
    const title = t.title || (isMain ? '主对话' : `对话 ${t.id.slice(0, 6)}`)
    const lastTs = t.last_item_at ?? 0
    const readUpto = readMap.get(`thread:${t.id}`) ?? 0
    const unread = !isArchived && !isSelected && lastTs > 0 && lastTs > readUpto
    const isRenaming = renamingId === t.id
    // #160: inside a mainline folder, name the 子事 a thread is filed under
    const subMatter = mainlineId != null && t.matter_id != null && t.matter_id !== mainlineId
      ? matterTitleMap.get(t.matter_id) ?? `事项 #${t.matter_id}`
      : null

    return (
      <div
        key={t.id}
        data-testid={`thread-row-${t.id}`}
        className={`group flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--r-inset)] text-[12.5px] transition-colors cursor-pointer ${
          isSelected
            ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium shadow-[var(--shadow-sm)] border border-[var(--border-subtle)]'
            : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] border border-transparent'
        }`}
        onClick={() => {
          if (isRenaming) return
          onSelectThread(t.id)
          onNavigate('chat')
          onDismissPeek()
        }}
        onDoubleClick={(e) => {
          if (isMain) return
          e.stopPropagation()
          setRenameDraft(t.title || '')
          setRenamingId(t.id)
        }}
      >
        {unread ? (
          <span
            data-testid={`thread-unread-${t.id}`}
            className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
            title="有未读消息"
          />
        ) : t.pinned ? (
          <Icon name="pin" size={11} className="text-[var(--accent)] shrink-0" />
        ) : t.domain === 'personal' ? (
          <Icon name="shield" size={11} className="text-[var(--ink-tertiary)] shrink-0" />
        ) : null}

        {isRenaming ? (
          <input
            type="text"
            autoFocus
            value={renameDraft}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => commitRename(t.id)}
            onKeyDown={(e) => {
              if (isComposingKey(e.nativeEvent)) return
              if (e.key === 'Enter') {
                e.preventDefault()
                commitRename(t.id)
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                setRenamingId(null)
              }
            }}
            className="flex-1 min-w-0 px-1.5 py-0.5 rounded-[var(--r-micro)] border border-[var(--accent)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] focus:outline-none"
          />
        ) : (
          <span className={`flex-1 min-w-0 truncate ${isArchived ? 'opacity-70' : ''}`}>
            {title}
            {subMatter ? (
              <span data-testid={`thread-submatter-${t.id}`} className="ml-1.5 text-[10.5px] text-[var(--ink-tertiary)]">· {subMatter}</span>
            ) : null}
          </span>
        )}

        {!isRenaming ? (
          <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
            {!isMain && !isArchived ? (
              <button
                type="button"
                title="重命名对话"
                onClick={(e) => {
                  e.stopPropagation()
                  setRenameDraft(t.title || '')
                  setRenamingId(t.id)
                }}
                className="p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]"
              >
                <Icon name="edit" size={11} />
              </button>
            ) : null}
            {!isArchived ? (
              <button
                type="button"
                title={t.pinned ? '取消置顶' : '置顶对话'}
                onClick={(e) => {
                  e.stopPropagation()
                  void actions.patchThread(t.id, { pinned: !t.pinned })
                }}
                className="p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--accent)]"
              >
                <Icon name="pin" size={11} />
              </button>
            ) : null}
            {!isMain ? (
              <button
                type="button"
                data-testid={isArchived ? `unarchive-thread-${t.id}` : `archive-thread-${t.id}`}
                title={isArchived ? '恢复对话' : '归档对话'}
                onClick={(e) => {
                  e.stopPropagation()
                  void actions.patchThread(t.id, { status: isArchived ? 'open' : 'archived' })
                }}
                className="p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--status-danger)]"
              >
                <Icon name={isArchived ? 'refresh' : 'trash'} size={11} />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-[var(--bg-rail)] select-none">
      {/* Search / Command trigger */}
      <div className="p-2.5 pb-2">
        <button
          type="button"
          data-testid="open-cmd-palette"
          onClick={onOpenCommandPalette}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:border-[var(--border-strong)] text-xs text-[var(--ink-tertiary)] transition-colors"
        >
          <Icon name="search" size={13} />
          <span className="flex-1 text-left">快速跳转…</span>
          <kbd className="ut-kbd">⌘K</kbd>
        </button>
      </div>

      {/* Primary 4-Tab Nav */}
      <nav data-motion-group className="px-2 flex flex-col gap-0.5" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id
          const badge = item.id === 'work' ? pendingApprovals.length : 0
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => { onNavigate(item.id); onDismissPeek() }}
              className={`group relative isolate w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[var(--r-inset)] text-[13px] transition-colors ${
                active
                  ? 'text-[var(--accent)] font-semibold'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {active ? <MotionIndicator className="rounded-[var(--r-inset)] bg-[var(--accent-soft)]" /> : null}
              <Icon name={item.icon} size={15} />
              <span className="flex-1 text-left">{item.label}</span>
              {badge > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold ut-num bg-[var(--status-warn)] text-white">
                  {badge}
                </span>
              ) : (
                <span className="text-[10px] text-[var(--ink-tertiary)] font-mono opacity-0 group-hover:opacity-100">
                  {item.shortcut}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Threads List with Search, Domain Picker & Collapsible Archived Section */}
      <div className="mt-3 pt-3 border-t border-[var(--border-subtle)] flex-1 min-h-0 flex flex-col">
        <div className="px-3 pb-1.5 flex items-center justify-between gap-1">
          <span className="text-[11px] font-medium text-[var(--ink-tertiary)]">最近对话</span>
          <div ref={newMenuRef} className="relative flex items-center gap-0.5">
            <button
              type="button"
              data-testid="sidebar-new-thread"
              onClick={() => { onNewThread('work'); onDismissPeek() }}
              title="新建工作对话 (⌘N)"
              className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Icon name="plus" size={13} />
            </button>
            <button
              type="button"
              data-testid="sidebar-new-thread-menu"
              onClick={() => setNewMenuOpen((v) => !v)}
              title="选择新建工作或私人对话"
              className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Icon name="chevronDown" size={11} />
            </button>
            {newMenuOpen ? (
              <div className="ut-pop origin-top-right absolute right-0 top-full mt-1 z-30 w-44 ut-card shadow-[var(--shadow-lg)] py-1 text-xs">
                <button
                  type="button"
                  data-testid="new-thread-work"
                  onClick={() => { setNewMenuOpen(false); onNewThread('work'); onDismissPeek() }}
                  className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                >
                  <span>新建工作对话</span>
                  <span className="font-mono text-[10px] text-[var(--ink-tertiary)]">⌘N</span>
                </button>
                <button
                  type="button"
                  data-testid="new-thread-personal"
                  onClick={() => { setNewMenuOpen(false); onNewThread('personal'); onDismissPeek() }}
                  className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                >
                  <span>新建私人对话</span>
                  <span className="font-mono text-[10px] text-[var(--ink-tertiary)]">⌘⇧N</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Compact Sidebar Thread Search + Group Mode Toggle (superset-compatible with e8d2014) */}
        {pairing && allThreads.length > 0 ? (
          <div className="px-2.5 pb-1.5 flex items-center gap-1.5">
            <div className="flex-1 min-w-0 flex items-center gap-1.5 px-2 py-1 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 focus-within:border-[var(--accent)]">
              <Icon name="search" size={11} className="text-[var(--ink-tertiary)] shrink-0" />
              <input
                type="text"
                data-testid="sidebar-thread-search"
                value={threadQuery}
                onChange={(e) => setThreadQuery(e.target.value)}
                placeholder="筛选对话…"
                className="flex-1 min-w-0 bg-transparent text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
              />
              {threadQuery ? (
                <button
                  type="button"
                  aria-label="清除筛选"
                  onClick={() => setThreadQuery('')}
                  className="text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]"
                >
                  <Icon name="close" size={10} />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              data-testid="toggle-group-by-matter"
              aria-pressed={groupByMatter}
              onClick={() => setGroupByMatter((v) => !v)}
              title={groupByMatter ? '当前按主线（Project）分组，点击切回按时间' : '当前按时间排序，点击按主线（Project）分组'}
              className={`shrink-0 px-1.5 py-1 rounded-[var(--r-micro)] border text-[10.5px] transition-colors ${
                groupByMatter
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border-subtle)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {groupByMatter ? '按主线' : '按时间'}
            </button>
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto px-2 pb-2 flex flex-col gap-0.5">
          {!pairing ? (
            <div className="px-2.5 py-3 text-xs text-[var(--ink-tertiary)]">配对主节点后显示对话列表</div>
          ) : openThreads.length === 0 && archivedThreads.length === 0 ? (
            <div className="px-2.5 py-3 text-xs text-[var(--ink-tertiary)]">
              {threadQuery ? '没有匹配的对话' : '暂无对话，点击上方 + 开始'}
            </div>
          ) : (
            <>
              {groupByMatter ? (
                groupedOpenThreads.groups.length > 0 ? (
                  <>
                    {groupedOpenThreads.pinned.map((rec) => renderThreadRow(rec, false))}
                    {groupedOpenThreads.groups.map((g) => {
                      const collapsed = Boolean(collapsedGroups[g.key])
                      const isActiveMatter = activeTab === 'work' && activeMatterId === String(g.matterId)
                      return (
                        <div key={g.key} className="mt-1.5">
                          <div
                            className={`group flex items-center gap-0.5 px-1 py-0.5 rounded-[var(--r-micro)] border-l-2 transition-colors ${
                              isActiveMatter
                                ? 'border-l-[var(--accent)] bg-[var(--accent-soft)]/55 text-[var(--accent)]'
                                : 'border-l-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]/70'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`matter-group-collapse-${g.matterId}`}
                              aria-label={collapsed ? `展开 ${g.label}` : `折叠 ${g.label}`}
                              aria-expanded={!collapsed}
                              onClick={() => setCollapsedGroups((prev) => ({ ...prev, [g.key]: !prev[g.key] }))}
                              className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] shrink-0"
                            >
                              <Icon name={collapsed ? 'chevron' : 'chevronDown'} size={10} />
                            </button>
                            <button
                              type="button"
                              data-testid={`matter-group-open-${g.matterId}`}
                              title={`打开主线：${g.label}`}
                              onClick={() => {
                                onOpenMatter?.(String(g.matterId))
                                onDismissPeek()
                              }}
                              className={`flex-1 min-w-0 py-0.5 text-left text-[11px] font-medium truncate transition-colors ${
                                isActiveMatter
                                  ? 'text-[var(--accent)]'
                                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                              }`}
                            >
                              {g.label}
                            </button>
                            <span className="text-[10px] text-[var(--ink-tertiary)] font-mono ut-num px-1 shrink-0">
                              {g.items.length}
                            </span>
                            <button
                              type="button"
                              data-testid={`matter-group-new-thread-${g.matterId}`}
                              title={`在「${g.label}」下新建对话`}
                              aria-label={`在 ${g.label} 下新建对话`}
                              onClick={(e) => {
                                e.stopPropagation()
                                onNewThread({ matterId: g.matterId, domain: g.domain })
                                onDismissPeek()
                              }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] transition-opacity shrink-0"
                            >
                              <Icon name="plus" size={11} />
                            </button>
                          </div>
                          {!collapsed ? (
                            <div className="mt-0.5 flex flex-col gap-0.5 pl-1.5">
                              {g.items.map((rec) => renderThreadRow(rec, false, g.matterId))}
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                    {groupedOpenThreads.ungrouped.length > 0 ? (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() => setCollapsedGroups((prev) => ({ ...prev, ungrouped: !prev.ungrouped }))}
                          className="w-full px-2 py-1 flex items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] transition-colors"
                        >
                          <Icon name={collapsedGroups.ungrouped ? 'chevron' : 'chevronDown'} size={10} className="shrink-0" />
                          <span className="truncate flex-1 text-left">日常对话</span>
                          <span className="text-[10px] font-mono ut-num">{groupedOpenThreads.ungrouped.length}</span>
                        </button>
                        {!collapsedGroups.ungrouped ? (
                          <div className="flex flex-col gap-0.5 pl-1.5">
                            {groupedOpenThreads.ungrouped.map((rec) => renderThreadRow(rec, false))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    <div
                      data-testid="sidebar-matter-group-empty-hint"
                      className="px-2.5 py-1 text-[11px] text-[var(--ink-tertiary)]"
                    >
                      暂无归属主线的对话，可在办事视图发起，或在对话顶部挂到主线
                    </div>
                    {openThreads.map((rec) => renderThreadRow(rec, false))}
                  </>
                )
              ) : (
                openThreads.map((rec) => renderThreadRow(rec, false))
              )}

              {archivedThreads.length > 0 ? (
                <div className="mt-2 pt-2 border-t border-[var(--border-subtle)]/70">
                  <button
                    type="button"
                    data-testid="toggle-archived-threads"
                    onClick={() => setShowArchived((v) => !v)}
                    className="w-full px-2 py-1 flex items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] transition-colors"
                  >
                    <Icon name={showArchived ? 'chevronDown' : 'chevron'} size={11} />
                    <span>已归档（{archivedThreads.length}）</span>
                  </button>
                  {showArchived ? (
                    <div className="mt-0.5 flex flex-col gap-0.5">
                      {archivedThreads.map((rec) => renderThreadRow(rec, true))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Footer: Local Always-On Service & Node Strip + Settings */}
      <div className="p-2 border-t border-[var(--border-subtle)] flex flex-col gap-1.5">
        {pairing ? (
          <button
            type="button"
            data-testid="sidebar-service-card"
            onClick={() => {
              onNavigate('work')
              onDismissPeek()
            }}
            title="查看本机后端、常驻服务与节点在线状态"
            className="w-full px-2.5 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:border-[var(--accent)]/40 text-left flex flex-col gap-1 transition-colors"
          >
            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-primary)] truncate">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${connMeta.dot}`} />
                <span className="truncate">
                  {pairMeta?.mode === 'local'
                    ? localStatus?.managedBy === 'launchd'
                      ? 'Mac launchd 常驻'
                      : '本机内置主节点'
                    : '远端常驻主节点'}
                </span>
              </span>
              <span className="text-[10px] font-mono ut-num text-[var(--ink-tertiary)] shrink-0">
                {onlineNodesCount}/{nodes.length} 节点
              </span>
            </div>
            <div className="text-[10.5px] text-[var(--ink-tertiary)] truncate">
              {pairMeta?.mode === 'local' && localStatus?.managedBy === 'launchd'
                ? '后台 7×24 独立运行 · 关窗不断线'
                : nodes.some((n) => n.data.id === 'local' && n.data.status === 'online')
                  ? '本地知识库节点已就绪'
                  : connState.s === 'live'
                    ? '主节点已连通'
                    : connMeta.label}
            </div>
          </button>
        ) : null}
        <button
          type="button"
          data-testid="nav-settings"
          onClick={() => { onNavigate('settings'); onDismissPeek() }}
          className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--r-inset)] text-xs transition-colors ${
            activeTab === 'settings'
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Icon name="settings" size={14} />
          <span>设置</span>
          <span className="ml-auto text-[10px] text-[var(--ink-tertiary)] font-mono">⌘,</span>
        </button>
      </div>
    </div>
  )
}
