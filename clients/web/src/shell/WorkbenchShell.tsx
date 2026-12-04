import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels'
import type { MattersRes } from '../../../../protocol/api/ledgers.ts'
import { bridge, type LocalHubState, type Pairing as BridgePairing, type TunnelStatus } from '../../../shared/src/bridge.ts'
import { store, useConn, useHubMeta, usePairing } from '../conn/client.ts'
import { useList } from '../store/hooks.ts'
import { buildMatterLookups, defaultSidebarThreadTitle, shouldShowWorkbenchInspector } from '../lib/matter-detail.ts'
import type { SpecialistProfile } from '../lib/sidebar-topology.ts'
import { usePresence } from '../lib/motion.ts'
import { UpdateBanner } from '../lib/runtime.tsx'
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
import { WorkbenchSidebar } from './workbench/WorkbenchSidebar.tsx'
import { connStatusMeta, WorkbenchTitlebar } from './workbench/WorkbenchTitlebar.tsx'

export function WorkbenchShell({
  activeTab,
  onNavigate,
  activeThreadId,
  onSelectThread,
  onNewThread,
  specialists = [],
  onOpenSpecialist,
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
  specialists?: SpecialistProfile[]
  onOpenSpecialist?: (sp: SpecialistProfile, opts?: { forceNew?: boolean }) => void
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

  const [sidebarW, setSidebarW, resetSidebarW] = usePersistedWidth('ut.sidebarW', 248, 210, 340)
  const [inspectorW, setInspectorW, resetInspectorW] = usePersistedWidth('ut.inspectorW', 328, 280, 460)
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedBool('ut.sidebarCollapsed', false)
  const [inspectorOpen, setInspectorOpen] = usePersistedBool('ut.inspectorOpen', true)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [hoverPeek, setHoverPeek] = useState(false)
  const [narrowWindow, setNarrowWindow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1040 : false,
  )
  const [inspectorManualInMatter, setInspectorManualInMatter] = useState(false)

  // Live SSH tunnel status, local launchd daemon state, and pairing mode metadata
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null)
  const [localStatus, setLocalStatus] = useState<LocalHubState | null>(null)
  const [pairMeta, setPairMeta] = useState<BridgePairing | null>(null)

  const allThreads = useList(store, 'thread')
  const allMatters = useList(store, 'matter')

  // #124: hydrate all matters once paired so sidebar matter group headers never fall back to "事项 #N" on initial Chat load.
  const { data: mattersRes } = useHubGet<MattersRes>(pairing ? '/api/v1/matters' : null, { status: 'all' })
  useEffect(() => {
    if (mattersRes?.matters) {
      for (const m of mattersRes.matters) store.current('matter', m, mattersRes.seq)
    }
  }, [mattersRes])

  const { titleMap: matterTitleMap, domainMap: matterDomainMap } = useMemo(
    () => buildMatterLookups(allMatters.map((r) => r.data)),
    [allMatters],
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
        // defaultPrevented: a local Escape (popover, inline edit, menu) already consumed it.
        if (selection) onSelect(null)
        else if (narrowWindow && inspectorOpen) setInspectorOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cmdOpen, selection, narrowWindow, inspectorOpen, onNavigate, onNewThread, onOpenSettings, onSelect, setSidebarCollapsed, setInspectorOpen, toggleInspector])

  const sidebarPanelRef = usePanelRef()
  const inspectorPanelRef = usePanelRef()

  const handleLayoutChanged = useCallback(
    (_layout: Record<string, number>, meta: { isUserInteraction: boolean }) => {
      if (!meta.isUserInteraction) return
      const sbPx = sidebarPanelRef.current?.getSize().inPixels
      if (sbPx !== undefined && sbPx >= 200) setSidebarW(sbPx)
      const insPx = inspectorPanelRef.current?.getSize().inPixels
      if (insPx !== undefined && insPx >= 260) setInspectorW(insPx)
    },
    [sidebarPanelRef, inspectorPanelRef, setSidebarW, setInspectorW],
  )

  const handleResetSidebar = useCallback(() => {
    resetSidebarW()
    sidebarPanelRef.current?.resize('248px')
  }, [resetSidebarW, sidebarPanelRef])

  const handleResetInspector = useCallback(() => {
    resetInspectorW()
    inspectorPanelRef.current?.resize('328px')
  }, [resetInspectorW, inspectorPanelRef])

  const connMeta = connStatusMeta(c)
  const activeThread = allThreads.find((t) => t.data.id === activeThreadId)?.data
  const workspaceTitle =
    activeTab === 'chat'
      ? activeThread
        ? defaultSidebarThreadTitle(activeThread)
        : '对话'
      : activeTab === 'work'
        ? activeMatterId != null
          ? matterTitleMap.get(Number(activeMatterId)) ?? `事项 #${activeMatterId}`
          : '办事工作台'
        : activeTab === 'reflect'
          ? '回看工作台'
          : activeTab === 'self'
            ? '自己 · 功课与觉察'
            : '设置中心'

  const sidebarElement = (
    <WorkbenchSidebar
      activeTab={activeTab}
      onNavigate={onNavigate}
      activeThreadId={activeThreadId}
      onSelectThread={onSelectThread}
      onNewThread={onNewThread}
      specialists={specialists}
      onOpenSpecialist={onOpenSpecialist}
      onOpenSettings={onOpenSettings}
      activeMatterId={activeMatterId}
      onOpenMatter={onOpenMatter}
      selection={selection}
      onSelect={onSelect}
      allThreads={allThreads}
      matterTitleMap={matterTitleMap}
      matterDomainMap={matterDomainMap}
      pairing={pairing}
      pairMeta={pairMeta}
      localStatus={localStatus}
      connState={c}
      connMeta={connMeta}
      cmdOpen={cmdOpen}
      onOpenCommandPalette={() => setCmdOpen(true)}
      onDismissPeek={() => setHoverPeek(false)}
    />
  )

  return (
    <div className="h-full w-full flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-hidden">
      <WorkbenchTitlebar
        workspaceTitle={workspaceTitle}
        activeTab={activeTab}
        connState={c}
        connMeta={connMeta}
        pairing={pairing}
        pairMeta={pairMeta}
        tunnel={tunnel}
        localStatus={localStatus}
        hubMeta={hubMeta}
        cmdOpen={cmdOpen}
        inspectorShown={inspectorShown}
        inspectorToggleRef={inspectorToggleRef}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onNewThread={onNewThread}
        onToggleInspector={toggleInspector}
        onOpenSettings={onOpenSettings}
      />

      <UpdateBanner />

      {/* ── 3-Pane Desktop Workbench Body (react-resizable-panels v4) ── */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Left-edge Hover-Peek overlay kept outside Group so Group children stay strictly Panel/Separator */}
        {sidebarCollapsed ? (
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
                {sidebarElement}
              </div>
            ) : null}
          </div>
        ) : null}

        <Group
          id="ut-workbench-panes"
          orientation="horizontal"
          onLayoutChanged={handleLayoutChanged}
          className="flex-1 min-w-0 h-full overflow-hidden"
        >
          {/* Left Sidebar */}
          {!sidebarCollapsed ? (
            <>
              <Panel
                id="ut-sidebar-panel"
                panelRef={sidebarPanelRef}
                defaultSize={`${sidebarW}px`}
                minSize="210px"
                maxSize="340px"
                groupResizeBehavior="preserve-pixel-size"
                className="h-full overflow-hidden"
              >
                <aside
                  data-testid="left-sidebar"
                  className="h-full w-full border-r border-[var(--border-subtle)] overflow-hidden"
                >
                  {sidebarElement}
                </aside>
              </Panel>
              <Separator
                id="ut-sidebar-resizer"
                data-testid="sidebar-resizer"
                aria-label="调整左侧栏宽度"
                disableDoubleClick
                onDoubleClick={handleResetSidebar}
                className="ut-resizer"
              />
            </>
          ) : null}

          {/* Center Main Stage */}
          <Panel
            id="ut-main-panel"
            minSize="320px"
            groupResizeBehavior="preserve-relative-size"
            className="min-w-0 h-full overflow-hidden"
          >
            <main className="w-full h-full overflow-hidden flex flex-col bg-[var(--bg-canvas)]">
              {children}
            </main>
          </Panel>

          {/* Right Workbench Inspector (hidden in Settings for spacious 2-pane Cindy/Paseo layout) */}
          {docked.mounted ? (
            <>
              <Separator
                id="ut-inspector-resizer"
                data-testid="inspector-resizer"
                aria-label="调整检查器宽度"
                disableDoubleClick
                onDoubleClick={handleResetInspector}
                className="ut-resizer"
              />
              <Panel
                id="ut-inspector-panel"
                panelRef={inspectorPanelRef}
                defaultSize={`${inspectorW}px`}
                minSize="280px"
                maxSize="460px"
                groupResizeBehavior="preserve-pixel-size"
                className="h-full overflow-hidden"
              >
                <div ref={inspectorHostRef} className="h-full w-full overflow-hidden">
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
              </Panel>
            </>
          ) : null}
        </Group>

        {/* Narrow-window (<1040px) Inspector Overlay */}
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
