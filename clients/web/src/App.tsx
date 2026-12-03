import { useCallback, useEffect, useState } from 'react'
import type { Thread } from '../../../protocol/api/entities.ts'
import { actions, store } from '../../app/src/conn/client.ts'
import { useList } from '../../app/src/store/hooks.ts'
import { useAppRuntime, useDesktopNotifications } from './lib/runtime.tsx'
import type { InspectorSelection, NavTab, OpenSettingsOpts, SettingsPane } from './lib/workbench.ts'
import { LinkGateProvider } from './shell/LinkGate.tsx'
import { WorkbenchShell } from './shell/WorkbenchShell.tsx'
import { ChatView } from './views/ChatView.tsx'
import { ReflectView } from './views/ReflectView.tsx'
import { SelfView } from './views/SelfView.tsx'
import { SelftestView } from './views/SelftestView.tsx'
import { SettingsView } from './views/SettingsView.tsx'
import { WorkView } from './views/WorkView.tsx'

function isSelftestPath(): boolean {
  if (typeof window === 'undefined') return false
  const p = window.location.pathname
  return p === '/selftest' || p.endsWith('/selftest')
}

function WorkbenchApp() {
  const [activeTab, setActiveTab] = useState<NavTab>('chat')
  const [settingsPane, setSettingsPane] = useState<SettingsPane>('profile')
  const [settingsConfigFile, setSettingsConfigFile] = useState<string | null>(null)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [activeMatterId, setActiveMatterId] = useState<string | null>(null)
  const [selection, setSelection] = useState<InspectorSelection>(null)
  const [incomingPairLink, setIncomingPairLink] = useState<string | null>(null)

  const onPairLink = useCallback((link: string) => {
    setIncomingPairLink(link)
    setActiveTab('chat')
  }, [])

  const handleOpenMatter = useCallback((id: string | null) => {
    setActiveMatterId(id)
    if (id != null) {
      setActiveTab('work')
      setSelection((cur) => (cur?.kind === 'matter' ? null : cur))
    }
  }, [])

  const handleOpenThread = useCallback((id: string) => {
    setActiveThreadId(id)
    setActiveTab('chat')
  }, [])

  const handleNavigateRef = useCallback((ref: string) => {
    const idx = ref.indexOf(':')
    if (idx <= 0) return
    const kind = ref.slice(0, idx)
    const id = ref.slice(idx + 1)
    if (!id) return
    if (kind === 'approval') {
      setActiveTab('work')
      setSelection({ kind: 'approval', id })
    } else if (kind === 'task') {
      setActiveTab('work')
      setSelection({ kind: 'task', id })
    } else if (kind === 'matter') {
      handleOpenMatter(id)
    } else if (kind === 'thread') {
      setActiveThreadId(id)
      setActiveTab('chat')
    }
  }, [handleOpenMatter])

  useAppRuntime(onPairLink)
  useDesktopNotifications(handleNavigateRef)

  const threads = useList(store, 'thread', (r) => r.data.status !== 'archived')

  // Keep an active thread selected automatically once bootstrap arrives
  useEffect(() => {
    if (activeThreadId && store.get('thread', activeThreadId)) return
    if (threads.length === 0) return
    const main = threads.find((t) => t.data.lane === 'console:main')
    if (main) {
      setActiveThreadId(main.data.id)
      return
    }
    const newest = [...threads].sort(
      (a, b) => (b.data.last_item_at ?? b.data.created_at) - (a.data.last_item_at ?? a.data.created_at),
    )[0]
    if (newest) setActiveThreadId(newest.data.id)
  }, [threads, activeThreadId])

  const handleNewThread = useCallback(
    (opts: 'work' | 'personal' | { domain?: 'work' | 'personal'; matterId?: number } = 'work') => {
      const domain = typeof opts === 'string' ? opts : (opts.domain ?? 'work')
      const matterId = typeof opts === 'string' ? undefined : opts.matterId
      setActiveTab('chat')
      void actions
        .createThread({
          domain,
          ...(matterId != null && Number.isFinite(matterId) && matterId > 0 ? { matter_id: matterId } : {}),
        })
        .then((r) => {
          if (r.ok) {
            const created = (r.body as { thread?: Thread } | null)?.thread
            if (created?.id) setActiveThreadId(created.id)
          }
        })
    },
    [],
  )

  const handleNewMatterThread = useCallback(
    (matterId: number, domain: 'work' | 'personal' = 'work') => {
      handleNewThread({ domain, matterId })
    },
    [handleNewThread],
  )

  const handleOpenSettings = useCallback((pane: SettingsPane, opts?: OpenSettingsOpts) => {
    setSettingsConfigFile(opts?.configFile ?? null)
    setSettingsPane(pane)
    setActiveTab('settings')
  }, [])

  return (
    <WorkbenchShell
      activeTab={activeTab}
      onNavigate={setActiveTab}
      activeThreadId={activeThreadId}
      onSelectThread={setActiveThreadId}
      onNewThread={handleNewThread}
      activeMatterId={activeMatterId}
      onOpenMatter={handleOpenMatter}
      selection={selection}
      onSelect={setSelection}
      onOpenSettings={handleOpenSettings}
    >
      {activeTab === 'chat' ? (
        <ChatView
          threadId={activeThreadId}
          incomingPairLink={incomingPairLink}
          onSelect={setSelection}
          onOpenSettings={handleOpenSettings}
        />
      ) : activeTab === 'work' ? (
        <WorkView
          selection={selection}
          onSelect={setSelection}
          onOpenSettings={handleOpenSettings}
          activeMatterId={activeMatterId}
          onOpenMatter={handleOpenMatter}
          onOpenThread={handleOpenThread}
          onNewMatterThread={handleNewMatterThread}
        />
      ) : activeTab === 'reflect' ? (
        <ReflectView selection={selection} onSelect={setSelection} onOpenSettings={handleOpenSettings} />
      ) : activeTab === 'self' ? (
        <SelfView selection={selection} onSelect={setSelection} onOpenSettings={handleOpenSettings} />
      ) : (
        <SettingsView
          activePane={settingsPane}
          onSelectPane={setSettingsPane}
          selection={selection}
          onSelect={setSelection}
          initialConfigFile={settingsConfigFile}
        />
      )}
    </WorkbenchShell>
  )
}

export function App() {
  if (isSelftestPath()) {
    return (
      <LinkGateProvider>
        <SelftestView />
      </LinkGateProvider>
    )
  }
  return (
    <LinkGateProvider>
      <WorkbenchApp />
    </LinkGateProvider>
  )
}
