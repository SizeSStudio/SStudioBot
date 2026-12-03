import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MattersRes } from '../../../../protocol/api/ledgers.ts'
import { bridge, type LocalHubState, type Pairing as BridgePairing, type TunnelStatus } from '../../../app/src/bridge.ts'
import { actions, conn, store, useConn, useHubMeta, usePairing } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { useList } from '../../../app/src/store/hooks.ts'
import { BrandMark, Icon, type IconName } from '../lib/icons.tsx'
import {
  buildMatterLookups,
  buildSidebarThreadGroups,
  shouldShowWorkbenchInspector,
  SIDEBAR_GROUP_BY_MATTER_KEY,
} from '../lib/matter-detail.ts'
import { UpdateBanner } from '../lib/runtime.tsx'
import { MotionIndicator, usePresence } from '../lib/motion.ts'
import { useTheme } from '../lib/theme.ts'
import {
  useHubGet,
  usePersistedBool,
  usePersistedWidth,
  type InspectorSelection,
  type NavTab,
  type OpenSettingsHandler,
} from '../lib/workbench.ts'
import { CommandPalette } from './CommandPalette.tsx'
import { InspectorPane } from './InspectorPane.tsx'

const IS_ELECTRON_MAC =
  typeof navigator !== 'undefined' && Boolean(bridge) && /Mac/i.test(navigator.userAgent)

const NAV_ITEMS: { id: NavTab; label: string; icon: IconName; shortcut: string }[] = [
  { id: 'chat', label: '对话', icon: 'chat', shortcut: '⌘1' },
  { id: 'work', label: '办事', icon: 'work', shortcut: '⌘2' },
  { id: 'reflect', label: '回看', icon: 'reflect', shortcut: '⌘3' },
  { id: 'self', label: '自己', icon: 'self', shortcut: '⌘4' },
]

function connStatusMeta(s: ReturnType<typeof useConn>): { label: string; dot: string; clickable: boolean } {
  switch (s.s) {
    case 'live':
      return { label: 'Noise NK · 已连通', dot: 'bg-[var(--status-ok)]', clickable: false }
    case 'connecting':
    case 'handshake':
    case 'auth':
    case 'sync':
      return { label: '正在连通主节点…', dot: 'bg-[var(--status-warn)] animate-pulse', clickable: false }
    case 'waiting_hub':
      return { label: '等待主节点上线', dot: 'bg-[var(--status-warn)]', clickable: true }
    case 'retry':
      return { label: '正在重连…', dot: 'bg-[var(--status-warn)] animate-pulse', clickable: true }
    case 'auth_failed':
      return { label: '认证已失效', dot: 'bg-[var(--status-danger)]', clickable: true }
    case 'pair_failed':
      return { label: '配对未通过', dot: 'bg-[var(--status-danger)]', clickable: false }
    case 'upgrade':
      return { label: '需要更新客户端', dot: 'bg-[var(--status-danger)]', clickable: false }
    default:
      return { label: '未配对', dot: 'bg-[var(--ink-tertiary)]', clickable: false }
  }
}

export function WorkbenchShell({
  activeTab,
  onNavigate,
  activeThreadId,
  onSelectThread,
  onNewThread,
  activeMatterId = null,
  onOpenMatter,
  selection,
  onSelect,
  onOpenSettings,
  children,
}: {
  activeTab: NavTab
  onNavigate: (tab: NavTab) => void
  activeThreadId: string | null
  onSelectThread: (id: string) => void
  onNewThread: (opts?: 'work' | 'personal' | { domain?: 'work' | 'personal'; matterId?: number }) => void
  activeMatterId?: string | null
  onOpenMatter?: (id: string | null) => void
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings: OpenSettingsHandler
  children: ReactNode
}) {
  const c = useConn()
  const hubMeta = useHubMeta()
  const pairing = usePairing()
  const { resolved, toggle } = useTheme()

  const [sidebarW, setSidebarW, resetSidebarW] = usePersistedWidth('ut.sidebarW', 248, 210, 340)
  const [inspectorW, setInspectorW, resetInspectorW] = usePersistedWidth('ut.inspectorW', 328, 280, 460)
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedBool('ut.sidebarCollapsed', false)
  const [inspectorOpen, setInspectorOpen] = usePersistedBool('ut.inspectorOpen', true)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [hoverPeek, setHoverPeek] = useState(false)
  const [narrowWindow, setNarrowWindow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1040 : false,
  )

  // Sidebar thread search, inline rename, domain picker, matter grouping & archived drawer
  const [threadQuery, setThreadQuery] = useState('')
  const [groupByMatter, setGroupByMatter] = usePersistedBool(SIDEBAR_GROUP_BY_MATTER_KEY, true)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [inspectorManualInMatter, setInspectorManualInMatter] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  // Connection diagnostics popover + live SSH tunnel status + local launchd status + pairing mode + retry countdown
  const [diagOpen, setDiagOpen] = useState(false)
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null)
  const [localStatus, setLocalStatus] = useState<LocalHubState | null>(null)
  const [pairMeta, setPairMeta] = useState<BridgePairing | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const diagRef = useRef<HTMLDivElement>(null)
  const newMenuRef = useRef<HTMLDivElement>(null)

  const allThreads = useList(store, 'thread')
  const allMatters = useList(store, 'matter')
  const reads = useList(store, 'read')
  const nodes = useList(store, 'node')
  const pendingApprovals = useList(store, 'approval', (r) => r.data.status === 'pending')
  const onlineNodesCount = useMemo(() => nodes.filter((n) => n.data.status === 'online').length, [nodes])

  // #124: hydrate all matters once paired so sidebar matter group headers never fall back to "事项 #N" on initial Chat load.
  const { data: mattersRes } = useHubGet<MattersRes>(pairing ? '/api/v1/matters' : null, { status: 'all' })
  useEffect(() => {
    if (mattersRes?.matters) {
      for (const m of mattersRes.matters) store.current('matter', m, mattersRes.seq)
    }
  }, [mattersRes])

  const readMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of reads) {
      if (r.data.upto_ts != null) m.set(r.data.ref, r.data.upto_ts)
    }
    return m
  }, [reads])

  const { openThreads, archivedThreads } = useMemo(() => {
    const q = threadQuery.trim().toLowerCase()
    const matches = (t: (typeof allThreads)[number]['data']) => {
      if (!q) return true
      const label = (t.title || (t.lane === 'console:main' ? '主对话' : t.id)).toLowerCase()
      return label.includes(q) || t.id.toLowerCase().includes(q)
    }
    const sortFn = (a: (typeof allThreads)[number], b: (typeof allThreads)[number]) => {
      if (a.data.pinned !== b.data.pinned) return a.data.pinned ? -1 : 1
      return (b.data.last_item_at ?? b.data.created_at) - (a.data.last_item_at ?? a.data.created_at)
    }
    const open = allThreads.filter((r) => r.data.status !== 'archived' && matches(r.data)).sort(sortFn)
    const archived = allThreads.filter((r) => r.data.status === 'archived' && matches(r.data)).sort(sortFn)
    return { openThreads: open, archivedThreads: archived }
  }, [allThreads, threadQuery])

  const { titleMap: matterTitleMap, domainMap: matterDomainMap } = useMemo(
    () => buildMatterLookups(allMatters.map((r) => r.data)),
    [allMatters],
  )

  const groupedOpenThreads = useMemo(
    () => buildSidebarThreadGroups(openThreads, matterTitleMap, matterDomainMap),
    [openThreads, matterTitleMap, matterDomainMap],
  )

  // Subscribe to SSH tunnel status updates from Electron main
  useEffect(() => {
    const bs = bridge?.bootstrap
    if (!bs) return
    void bs.tunnelStatus().then(setTunnel).catch(() => {})
    return bs.onTunnelStatus?.(setTunnel)
  }, [])

  // Subscribe to local Hub / launchd daemon state from Electron main
  useEffect(() => {
    const lh = bridge?.localHub
    if (!lh) return
    void lh.status().then(setLocalStatus).catch(() => {})
    return lh.onStatus(setLocalStatus)
  }, [])

  // Read current pairing metadata (mode: 'local' | 'remote', host) from Electron bridge
  useEffect(() => {
    if (!pairing) {
      setPairMeta(null)
      return
    }
    setPairMeta(pairing)
    if (!bridge?.pair) return
    let alive = true
    void bridge.pair.current().then((p) => {
      if (alive && p) setPairMeta(p)
    }).catch(() => {})
    return () => { alive = false }
  }, [pairing?.device_id, pairing?.relay])

  // Countdown tick while Diagnostics popover is open and connection is waiting to retry
  useEffect(() => {
    if (!diagOpen || (c.s !== 'retry' && c.s !== 'waiting_hub')) return
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [diagOpen, c.s])

  // Dismiss popovers on outside click
  useEffect(() => {
    if (!diagOpen && !newMenuOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (diagOpen && diagRef.current && !diagRef.current.contains(target)) setDiagOpen(false)
      if (newMenuOpen && newMenuRef.current && !newMenuRef.current.contains(target)) setNewMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [diagOpen, newMenuOpen])

  // Auto-open inspector when user clicks an entity to inspect (except matter when wide canvas is active)
  useEffect(() => {
    if (selection && !(activeTab === 'work' && activeMatterId != null && selection.kind === 'matter')) {
      setInspectorOpen(true)
    }
  }, [selection, activeTab, activeMatterId, setInspectorOpen])

  // Reset manual inspector override whenever switching matter or leaving wide-canvas matter view
  useEffect(() => {
    setInspectorManualInMatter(false)
  }, [activeMatterId, activeTab])

  // Inspector enter/exit presence (docked vs. narrow-window overlay) + focus hand-off.
  // Keep Settings spacious 2-pane by default, and keep single-matter wide canvas free of a duplicate MatterTimeline.
  const inWideMatterCanvas = activeTab === 'work' && activeMatterId != null
  const inspectorShown = shouldShowWorkbenchInspector({
    activeTab,
    activeMatterId,
    selection,
    inspectorOpen,
    inspectorManualInMatter,
  })
  const handleCloseInspector = useCallback(() => {
    setInspectorManualInMatter(false)
    if (inWideMatterCanvas) {
      if (selection) onSelect(null)
      else setInspectorOpen(false)
      return
    }
    setInspectorOpen(false)
    if (activeTab === 'settings' && selection?.kind === 'trace') onSelect(null)
  }, [inWideMatterCanvas, activeTab, selection, onSelect, setInspectorOpen])
  const docked = usePresence(inspectorShown && !narrowWindow)
  const overlay = usePresence(inspectorShown && narrowWindow)
  const inspectorHostRef = useRef<HTMLDivElement>(null)
  const inspectorToggleRef = useRef<HTMLButtonElement>(null)
  const inspectorReturnRef = useRef<HTMLElement | null>(null)
  const focusInspectorRef = useRef(false)
  const toggleInspector = useCallback(() => {
    // Explicit open (button / ⌘\ / palette) moves focus into the panel; auto-open on selection doesn't.
    if (inWideMatterCanvas) {
      if (inspectorShown) {
        setInspectorManualInMatter(false)
        if (selection) onSelect(null)
      } else {
        focusInspectorRef.current = true
        setInspectorOpen(true)
        setInspectorManualInMatter(true)
      }
      return
    }
    if (!inspectorOpen) focusInspectorRef.current = true
    setInspectorOpen((v) => !v)
  }, [inWideMatterCanvas, inspectorShown, selection, onSelect, inspectorOpen, setInspectorOpen])
  useEffect(() => {
    if (inspectorShown) {
      const active = document.activeElement
      inspectorReturnRef.current = active instanceof HTMLElement && active !== document.body ? active : null
      if (!focusInspectorRef.current && !narrowWindow) return
      focusInspectorRef.current = false
      const id = requestAnimationFrame(() => {
        inspectorHostRef.current?.querySelector<HTMLElement>('[data-testid="inspector-pane"]')?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(id)
    }
    // Closing: if focus was inside the panel, hand it back to whoever opened it.
    const host = inspectorHostRef.current
    if (host && host.contains(document.activeElement)) {
      const back = inspectorReturnRef.current
      const target = back && back.isConnected && !host.contains(back) ? back : inspectorToggleRef.current
      target?.focus({ preventScroll: true })
    }
    inspectorReturnRef.current = null
    // Edge-triggered on open/close only; narrowWindow is read, not tracked.
  }, [inspectorShown])

  // Track window width for overlay inspector below 1040px (keeps 820px Electron minWidth crisp)
  useEffect(() => {
    const onResize = () => {
      const narrow = window.innerWidth < 1040
      setNarrowWindow((prev) => {
        if (!prev && narrow) setInspectorOpen(false)
        return narrow
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [setInspectorOpen])

  // Global workbench shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen((v) => !v)
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setSidebarCollapsed((v) => !v)
      } else if (mod && e.key === '\\') {
        e.preventDefault()
        toggleInspector()
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        onNewThread(e.shiftKey ? 'personal' : 'work')
      } else if (mod && e.key === ',') {
        e.preventDefault()
        onOpenSettings('appearance')
      } else if (mod && e.key === '1') {
        e.preventDefault()
        onNavigate('chat')
      } else if (mod && e.key === '2') {
        e.preventDefault()
        onNavigate('work')
      } else if (mod && e.key === '3') {
        e.preventDefault()
        onNavigate('reflect')
      } else if (mod && e.key === '4') {
        e.preventDefault()
        onNavigate('self')
      } else if (e.key === 'Escape' && !cmdOpen && !e.defaultPrevented) {
        // defaultPrevented: a local Escape (slash popover, inline edit, menu) already consumed it.
        if (diagOpen) setDiagOpen(false)
        else if (newMenuOpen) setNewMenuOpen(false)
        else if (renamingId) setRenamingId(null)
        else if (selection) onSelect(null)
        else if (narrowWindow && inspectorOpen) setInspectorOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cmdOpen, diagOpen, newMenuOpen, renamingId, selection, narrowWindow, inspectorOpen, onNavigate, onNewThread, onOpenSettings, onSelect, setSidebarCollapsed, setInspectorOpen, toggleInspector])

  // Pointer drag resizers
  const draggingRef = useRef<'left' | 'right' | null>(null)
  const startDrag = (side: 'left' | 'right') => (e: React.PointerEvent) => {
    e.preventDefault()
    // Capture so a release outside the window still ends the drag; cancel/blur end it too.
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
    draggingRef.current = side
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: PointerEvent) => {
      if (draggingRef.current === 'left') setSidebarW(ev.clientX)
      else if (draggingRef.current === 'right') setInspectorW(window.innerWidth - ev.clientX)
    }
    const onUp = () => {
      draggingRef.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('blur', onUp)
  }

  const connMeta = connStatusMeta(c)
  const activeThread = allThreads.find((t) => t.data.id === activeThreadId)?.data
  const workspaceTitle =
    activeTab === 'chat'
      ? activeThread?.title || (activeThread?.lane === 'console:main' ? '主对话' : '对话')
      : activeTab === 'work'
        ? activeMatterId != null
          ? matterTitleMap.get(Number(activeMatterId)) ?? `事项 #${activeMatterId}`
          : '办事工作台'
        : activeTab === 'reflect'
          ? '回看工作台'
          : activeTab === 'self'
            ? '自己 · 功课与觉察'
            : '设置中心'

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim()
    setRenamingId(null)
    if (trimmed) void actions.patchThread(id, { title: trimmed })
  }

  const renderThreadRow = (rec: (typeof allThreads)[number], isArchived: boolean) => {
    const t = rec.data
    const isSelected = activeTab === 'chat' && activeThreadId === t.id
    const isMain = t.lane === 'console:main'
    const title = t.title || (isMain ? '主对话' : `对话 ${t.id.slice(0, 6)}`)
    const lastTs = t.last_item_at ?? 0
    const readUpto = readMap.get(`thread:${t.id}`) ?? 0
    const unread = !isArchived && !isSelected && lastTs > 0 && lastTs > readUpto
    const isRenaming = renamingId === t.id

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
          setHoverPeek(false)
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
          <span className={`flex-1 truncate ${isArchived ? 'opacity-70' : ''}`}>{title}</span>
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

  const renderSidebarBody = () => (
    <div className="h-full flex flex-col bg-[var(--bg-rail)] select-none">
      {/* Search / Command trigger */}
      <div className="p-2.5 pb-2">
        <button
          type="button"
          data-testid="open-cmd-palette"
          onClick={() => setCmdOpen(true)}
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
              onClick={() => { onNavigate(item.id); setHoverPeek(false) }}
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
              onClick={() => { onNewThread('work'); setHoverPeek(false) }}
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
                  onClick={() => { setNewMenuOpen(false); onNewThread('work'); setHoverPeek(false) }}
                  className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                >
                  <span>新建工作对话</span>
                  <span className="font-mono text-[10px] text-[var(--ink-tertiary)]">⌘N</span>
                </button>
                <button
                  type="button"
                  data-testid="new-thread-personal"
                  onClick={() => { setNewMenuOpen(false); onNewThread('personal'); setHoverPeek(false) }}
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
              title={groupByMatter ? '当前按事项维度分组，点击切回按时间' : '当前按时间排序，点击按事项维度分组'}
              className={`shrink-0 px-1.5 py-1 rounded-[var(--r-micro)] border text-[10.5px] transition-colors ${
                groupByMatter
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border-subtle)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {groupByMatter ? '按事项' : '按时间'}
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
                              title={`打开单事主视图：${g.label}`}
                              onClick={() => {
                                onOpenMatter?.(String(g.matterId))
                                setHoverPeek(false)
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
                                setHoverPeek(false)
                              }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] transition-opacity shrink-0"
                            >
                              <Icon name="plus" size={11} />
                            </button>
                          </div>
                          {!collapsed ? (
                            <div className="mt-0.5 flex flex-col gap-0.5 pl-1.5">
                              {g.items.map((rec) => renderThreadRow(rec, false))}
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
                      暂无归属事项的对话，可在事项视图发起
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
              setHoverPeek(false)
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
                  : c.s === 'live'
                    ? '主节点已连通'
                    : connMeta.label}
            </div>
          </button>
        ) : null}
        <button
          type="button"
          data-testid="nav-settings"
          onClick={() => { onNavigate('settings'); setHoverPeek(false) }}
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

  const retryCountdownSec =
    (c.s === 'retry' || c.s === 'waiting_hub') ? Math.max(0, Math.ceil((c.at - nowMs) / 1000)) : null

  return (
    <div className="h-full w-full flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-hidden">
      {/* ── Top Titlebar (42px macOS-native draggable chrome) ── */}
      <header
        data-testid="workbench-titlebar"
        className={`relative z-30 h-[42px] shrink-0 flex items-center justify-between px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)]/90 backdrop-blur-md ut-drag select-none ${
          IS_ELECTRON_MAC ? 'pl-[78px]' : ''
        }`}
      >
        {/* Left cluster */}
        <div className="flex items-center gap-1.5 ut-no-drag min-w-0">
          <button
            type="button"
            data-testid="toggle-sidebar"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title="折叠 / 展开左侧栏 (⌘B)"
            className="p-1.5 rounded-[var(--r-inset)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <Icon name="sidebar" size={15} />
          </button>
          <button
            type="button"
            data-testid="titlebar-new-thread"
            onClick={() => onNewThread('work')}
            title="新建工作对话 (⌘N；⌘⇧N 私人对话)"
            className="p-1.5 rounded-[var(--r-inset)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <Icon name="plus" size={15} />
          </button>

          <div className="h-3.5 w-px bg-[var(--border-subtle)] mx-1" />

          <div className="flex items-center gap-2 min-w-0">
            <BrandMark size={20} />
            <span className="text-[12.5px] font-semibold tracking-tight text-[var(--ink-primary)] shrink-0">
              UnTread
            </span>
            <span className="text-[var(--ink-tertiary)] text-xs">/</span>
            <span className="text-[12.5px] text-[var(--ink-secondary)] truncate">{workspaceTitle}</span>
          </div>
        </div>

        {/* Right cluster */}
        <div className="flex items-center gap-1.5 ut-no-drag shrink-0">
          {/* Connection Status Pill + Diagnostics Popover */}
          {(() => {
            const isLocalMode = Boolean(pairing && pairMeta?.mode === 'local')
            const remoteHost = pairMeta?.host || tunnel?.host || null
            return (
              <div ref={diagRef} className="relative">
                <button
                  type="button"
                  data-testid="conn-status-pill"
                  onClick={() => setDiagOpen((v) => !v)}
                  title="查看连接诊断、运行形态与主节点版本"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:border-[var(--border-strong)] text-[11px] text-[var(--ink-secondary)] transition-colors"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${connMeta.dot}`} />
                  <span>{connMeta.label}</span>
                  {pairing ? (
                    <span
                      data-testid="run-mode-badge"
                      className={[
                        'ml-0.5 px-1.5 py-px rounded-full text-[10px] font-medium border',
                        isLocalMode
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/25'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border-subtle)]',
                      ].join(' ')}
                    >
                      {isLocalMode
                        ? localStatus?.managedBy === 'launchd'
                          ? 'Mac 常驻'
                          : '本机运行'
                        : 'VPS 常驻'}
                    </span>
                  ) : null}
                </button>

                {diagOpen ? (
                  <div
                    data-testid="conn-diag-popover"
                    className="ut-pop origin-top-right absolute right-0 top-full mt-1.5 z-40 w-[316px] ut-card shadow-[var(--shadow-lg)] p-3.5 flex flex-col gap-2.5 text-xs select-text"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
                        <span className={`w-2 h-2 rounded-full ${connMeta.dot}`} />
                        <span>{connMeta.label}</span>
                      </div>
                      {hubMeta?.hub_sha ? (
                        <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                          hub {hubMeta.hub_sha.slice(0, 7)}
                        </span>
                      ) : null}
                    </div>

                    {/* Run Mode Banner (Local vs Remote VPS) */}
                    {pairing ? (
                      isLocalMode ? (
                        <div className="rounded-[var(--r-inset)] border border-[var(--accent)]/25 bg-[var(--accent-soft)]/45 p-2.5 flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)]">
                              {localStatus?.managedBy === 'launchd' ? 'Mac launchd 常驻服务' : '本机内置运行'}
                            </span>
                            <button
                              type="button"
                              data-testid="diag-migrate-vps"
                              onClick={() => { setDiagOpen(false); onOpenSettings('devices') }}
                              className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                            >
                              服务与迁移 →
                            </button>
                          </div>
                          <div className="text-[11px] text-[var(--ink-secondary)] leading-snug">
                            {localStatus?.managedBy === 'launchd'
                              ? '独立于客户端生命周期，关闭窗口后后端仍持续在线 · 回环 Noise NK'
                              : '随桌面端启动 · 可运行 scripts/install-mac-services.sh 升级为 launchd 常驻'}
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/65 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-[var(--ink-primary)]">VPS 常驻</span>
                          <span className="font-mono text-[var(--ink-secondary)] truncate max-w-[180px]">
                            {remoteHost ? remoteHost : '7×24 云端主节点'}
                          </span>
                        </div>
                      )
                    ) : null}

                    {c.s === 'retry' || c.s === 'pair_failed' ? (
                      <div className="px-2.5 py-1.5 rounded-[var(--r-micro)] bg-[var(--status-danger-bg)] text-[11px] text-[var(--status-danger)] break-words">
                        {c.why}
                      </div>
                    ) : null}

                    {retryCountdownSec !== null ? (
                      <div className="text-[11px] text-[var(--ink-tertiary)] ut-num">
                        预计 {retryCountdownSec}s 后自动重连…
                      </div>
                    ) : null}

                    <div className="border-t border-[var(--border-subtle)] pt-2 flex flex-col gap-1 text-[11px] text-[var(--ink-secondary)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--ink-tertiary)]">配对中继</span>
                        <span className="font-mono truncate max-w-[185px]">{pairing?.relay ?? '未配对'}</span>
                      </div>
                      {!isLocalMode && tunnel ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--ink-tertiary)]">SSH 隧道</span>
                          <span className="font-mono">
                            {tunnel.state}{tunnel.host ? ` · ${tunnel.host}` : ''}
                          </span>
                        </div>
                      ) : null}
                      {hubMeta ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--ink-tertiary)]">协议版本</span>
                          <span className="font-mono ut-num">v{hubMeta.protocol.current} (min v{hubMeta.protocol.min})</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                      {connMeta.clickable ? (
                        <button
                          type="button"
                          onClick={() => { conn.retryNow(); setDiagOpen(false) }}
                          className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium"
                        >
                          立即重连
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => { setDiagOpen(false); onOpenSettings('devices') }}
                        className="ut-btn-sec px-2.5 py-1 text-[11px]"
                      >
                        主节点与迁移
                      </button>
                      <button
                        type="button"
                        onClick={() => { setDiagOpen(false); onOpenSettings('status') }}
                        className="ut-btn-ghost px-2.5 py-1 text-[11px]"
                      >
                        运行状态
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )
          })()}

          <button
            type="button"
            data-testid="theme-toggle"
            onClick={toggle}
            title={resolved === 'dark' ? '切到浅色 · 素瓷靛水' : '切到深色 · 寒山银墨'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--r-inset)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <Icon name={resolved === 'dark' ? 'sun' : 'moon'} size={14} />
            <span className="hidden sm:inline">{resolved === 'dark' ? '素瓷' : '寒山'}</span>
          </button>

          {activeTab !== 'settings' ? (
            <button
              ref={inspectorToggleRef}
              type="button"
              data-testid="toggle-inspector"
              aria-pressed={inspectorShown}
              aria-label="显示 / 隐藏右侧检查器"
              onClick={toggleInspector}
              title="显示 / 隐藏右侧检查器 (⌘\)"
              className={`p-1.5 rounded-[var(--r-inset)] transition-colors ${
                inspectorShown
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Icon name="inspector" size={15} />
            </button>
          ) : null}
        </div>
      </header>

      <UpdateBanner />

      {/* ── 3-Pane Desktop Workbench Body ── */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Left Sidebar */}
        {!sidebarCollapsed ? (
          <>
            <aside
              data-testid="left-sidebar"
              style={{ width: `${sidebarW}px` }}
              className="h-full shrink-0 border-r border-[var(--border-subtle)] overflow-hidden"
            >
              {renderSidebarBody()}
            </aside>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整左侧栏宽度"
              onPointerDown={startDrag('left')}
              onDoubleClick={resetSidebarW}
              className="ut-resizer -ml-[3px] -mr-[2px]"
            />
          </>
        ) : (
          /* Left-edge Hover-Peek trigger when collapsed */
          <div
            onMouseEnter={() => setHoverPeek(true)}
            onMouseLeave={() => setHoverPeek(false)}
            className="absolute inset-y-0 left-0 z-30 flex"
          >
            <div className="w-2 h-full" />
            {hoverPeek ? (
              <div
                style={{ width: `${sidebarW}px` }}
                className="ut-panel ut-panel-left h-full border-r border-[var(--border-strong)] shadow-[var(--shadow-lg)] overflow-hidden"
              >
                {renderSidebarBody()}
              </div>
            ) : null}
          </div>
        )}

        {/* Center Main Stage */}
        <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col bg-[var(--bg-canvas)]">
          {children}
        </main>

        {/* Right Workbench Inspector (hidden in Settings for spacious 2-pane Cindy/Paseo layout) */}
        {docked.mounted ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整检查器宽度"
              onPointerDown={startDrag('right')}
              onDoubleClick={resetInspectorW}
              className="ut-resizer -ml-[2px] -mr-[3px]"
            />
            <div ref={inspectorHostRef} style={{ width: `${inspectorW}px` }} className="h-full shrink-0 overflow-hidden">
              <div data-closing={docked.closing || undefined} className="ut-panel h-full">
                <InspectorPane
                  selection={selection}
                  activeMatterId={activeMatterId}
                  onClear={() => onSelect(null)}
                  onClose={handleCloseInspector}
                  onSelect={onSelect}
                  onNavigate={onNavigate}
                  onSelectThread={onSelectThread}
                  onOpenMatter={(id) => onOpenMatter?.(id)}
                  onOpenSettings={onOpenSettings}
                />
              </div>
            </div>
          </>
        ) : null}

        {overlay.mounted ? (
          <div
            data-closing={overlay.closing || undefined}
            className="ut-fade absolute inset-0 z-30 flex justify-end bg-black/20 backdrop-blur-[1px]"
            onClick={handleCloseInspector}
          >
            <div
              ref={inspectorHostRef}
              role="dialog"
              aria-label="检查器"
              data-closing={overlay.closing || undefined}
              style={{ width: `min(${inspectorW}px, 86vw)` }}
              className="ut-panel h-full shadow-[var(--shadow-lg)]"
              onClick={(e) => e.stopPropagation()}
            >
              <InspectorPane
                selection={selection}
                activeMatterId={activeMatterId}
                onClear={() => onSelect(null)}
                onClose={handleCloseInspector}
                onSelect={onSelect}
                onNavigate={onNavigate}
                onSelectThread={onSelectThread}
                onOpenMatter={(id) => onOpenMatter?.(id)}
                onOpenSettings={onOpenSettings}
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Native <dialog closedby="any"> Command Palette */}
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onNavigate={onNavigate}
        onSelectThread={onSelectThread}
        onNewThread={onNewThread}
        onOpenMatter={(id) => onOpenMatter?.(id)}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onToggleInspector={toggleInspector}
        onOpenSettings={onOpenSettings}
      />
    </div>
  )
}
