import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormPayload } from '../../../../protocol/api/config-form.ts'
import type { Event, Matter, Tidy } from '../../../../protocol/api/entities.ts'
import type { FeishuConnectorStatusRes } from '../../../../protocol/api/itself.ts'
import type { EventsRes, MattersRes } from '../../../../protocol/api/ledgers.ts'
import type { TracesRes } from '../../../../protocol/api/traces.ts'
import { bridge, type LocalHubState } from '../../../app/src/bridge.ts'
import { actions, reviewFeishuGroups, store, useConn, w5 } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { useList } from '../../../app/src/store/hooks.ts'
import { agentProbesOf, agentsOf, isEnded, nodeStatusText, quotaLines, taskLine, taskRank } from '../../../app/src/task/status.ts'
import { ActionTracePanel } from '../components/ActionTracePanel.tsx'
import { ApprovalCard } from '../components/ApprovalCard.tsx'
import { MatterDetailView } from '../components/MatterDetailView.tsx'
import {
  compareActiveApprovals,
  hasAlertDelivery,
  isRetainedApproval,
  useDismissedDeliveries,
} from '../lib/approvals.ts'
import { Icon } from '../lib/icons.tsx'
import { MotionIndicator, useFlipList } from '../lib/motion.ts'
import { fmtTime, RefusalBanner, useTarget, useViewing } from '../lib/runtime.tsx'
import { useHubGet, type InspectorSelection, type OpenSettingsHandler } from '../lib/workbench.ts'

type WorkTab = 'approvals' | 'matters' | 'tasks' | 'tidy'

const LEVEL_META: Record<string, { label: string; cls: string }> = {
  fyi: { label: '知道就行', cls: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]' },
  watch: { label: '要盯', cls: 'bg-[var(--accent-soft)] text-[var(--accent)]' },
  reply: { label: '要你回', cls: 'bg-[var(--status-warn)]/14 text-[var(--status-warn)]' },
  decide: { label: '要你拍板', cls: 'bg-[var(--status-danger)]/12 text-[var(--status-danger)]' },
}

const STATE_ZH: Record<string, string> = {
  open: '待收口',
  seen: '已阅',
  done: '已办',
  dropped: '已忽略',
}

export function WorkView({
  selection,
  onSelect,
  onOpenSettings,
  activeMatterId = null,
  onOpenMatter,
  onOpenThread,
  onNewMatterThread,
}: {
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings?: OpenSettingsHandler
  activeMatterId?: string | null
  onOpenMatter?: (id: string | null) => void
  onOpenThread?: (threadId: string) => void
  onNewMatterThread?: (matterId: number, domain: 'work' | 'personal') => void
}) {
  useViewing('work')
  const [tab, setTab] = useState<WorkTab>('approvals')
  const [showTraces, setShowTraces] = useState(false)
  const [showHistoryApprovals, setShowHistoryApprovals] = useState(false)
  const [matterFilter, setMatterFilter] = useState<'open' | 'all'>('open')
  const [taskFilter, setTaskFilter] = useState<'all' | 'you' | 'run' | 'done'>('all')
  const [dispatchOpen, setDispatchOpen] = useState(false)
  const [goal, setGoal] = useState('')
  const [repo, setRepo] = useState('')
  const [customRepo, setCustomRepo] = useState(false)
  const [selectedNode, setSelectedNode] = useState('')
  const [selectedAgent, setSelectedAgent] = useState('')
  const [customAgent, setCustomAgent] = useState(false)
  const [eventView, setEventView] = useState<'auto' | 'open' | 'all'>('auto')
  const [eventSourceFilter, setEventSourceFilter] = useState<'all' | 'feishu' | 'mail' | 'other'>('all')
  const [localStatus, setLocalStatus] = useState<LocalHubState | null>(null)
  const [feishuReviewBusy, setFeishuReviewBusy] = useState(false)
  const [feishuReviewMsg, setFeishuReviewMsg] = useState<string | null>(null)
  const [feishuReviewErr, setFeishuReviewErr] = useState<string | null>(null)
  const [linkingEventId, setLinkingEventId] = useState<string | null>(null)
  const [linkTargetMatterId, setLinkTargetMatterId] = useState<string>('')

  const connState = useConn()
  const approvals = useList(store, 'approval')
  const tasks = useList(store, 'task')
  const nodes = useList(store, 'node')
  const reads = useList(store, 'read')

  useEffect(() => {
    const lh = bridge?.localHub
    if (!lh) return
    void lh.status().then(setLocalStatus).catch(() => {})
    return lh.onStatus(setLocalStatus)
  }, [])

  // Fetch Matters, Tidy, all recent Events (including fyi/seen), Feishu Observer status, and registered Repos
  const { data: mattersRes, reload: reloadMatters } = useHubGet<MattersRes>('/api/v1/matters', { status: matterFilter })
  const { data: tidyRes, reload: reloadTidy } = useHubGet<{ seq: number; items: Tidy[] }>('/api/v1/tidy')
  const { data: eventsRes, reload: reloadEvents } = useHubGet<EventsRes>('/api/v1/events')
  const { data: feishuStatus, reload: reloadFeishuStatus } = useHubGet<FeishuConnectorStatusRes>('/api/v1/connectors/feishu/status')
  const { data: traceSummary } = useHubGet<TracesRes>('/api/v1/traces', { limit: '1' })
  const { data: reposForm } = useHubGet<FormPayload>(dispatchOpen ? '/api/v1/config/repos.yaml/form' : null)
  const storeMatters = useList(store, 'matter')

  const repoChoices = useMemo(() => {
    const v = reposForm?.values
    if (!v || typeof v !== 'object' || Array.isArray(v)) return []
    return Object.keys(v as Record<string, unknown>).sort()
  }, [reposForm])

  const targetNodeForDispatch = useMemo(() => {
    if (selectedNode) return nodes.find((n) => n.data.id === selectedNode)?.data
    return nodes.find((n) => n.data.id === 'local')?.data ?? nodes[0]?.data
  }, [nodes, selectedNode])

  const agentChoices = useMemo(() => {
    const BUILTIN_ORDER = ['agy', 'claude', 'codex', 'pi']
    const probes = agentProbesOf(targetNodeForDispatch)
    const probeMap = new Map(probes.map((p) => [p.kind, p]))
    const kinds: string[] = [...BUILTIN_ORDER]
    for (const p of probes) {
      if (!kinds.includes(p.kind)) kinds.push(p.kind)
    }
    const pickedNodes = selectedNode ? nodes.filter((n) => n.data.id === selectedNode) : nodes
    for (const n of pickedNodes) {
      for (const a of agentsOf(n.data)) {
        if (!kinds.includes(a.kind)) kinds.push(a.kind)
      }
    }
    return kinds.map((kind) => {
      const probe = probeMap.get(kind)
      return {
        kind,
        available: probe ? probe.available : null,
        version: probe?.version ?? null,
        reason: probe?.reason ?? null,
      }
    })
  }, [nodes, selectedNode, targetNodeForDispatch])

  const selectedAgentInfo = useMemo(
    () => (selectedAgent ? agentChoices.find((c) => c.kind === selectedAgent) : undefined),
    [agentChoices, selectedAgent],
  )

  useEffect(() => {
    if (mattersRes?.matters) {
      for (const m of mattersRes.matters) store.current('matter', m, mattersRes.seq)
    }
  }, [mattersRes])

  useEffect(() => {
    if (tidyRes?.items) {
      for (const t of tidyRes.items) store.current('tidy', t, tidyRes.seq)
    }
  }, [tidyRes])

  const { dismissed: dismissedDeliveries, storageWarning: dismissStorageWarning, dismiss: dismissDelivery } = useDismissedDeliveries()
  const pendingApprovals = useMemo(
    () =>
      approvals
        .filter((a) => isRetainedApproval(a.data, dismissedDeliveries))
        .sort((a, b) => compareActiveApprovals(a.data, b.data)),
    [approvals, dismissedDeliveries],
  )
  const historyApprovals = useMemo(
    () =>
      approvals
        .filter((a) => !isRetainedApproval(a.data, dismissedDeliveries))
        .sort((a, b) => b.data.ts - a.data.ts),
    [approvals, dismissedDeliveries],
  )
  const hasApprovalDeliveryAlert = useMemo(
    () => pendingApprovals.some((a) => hasAlertDelivery(a.data)),
    [pendingApprovals],
  )

  const shownMatters: Matter[] = useMemo(() => {
    const list = mattersRes?.matters ?? storeMatters.map((r) => r.data)
    const filtered = matterFilter === 'open' ? list.filter((m) => m.status !== 'done' && m.status !== 'dropped' && m.status !== 'merged') : list
    return [...filtered].sort((a, b) => (b.last_activity_at ?? b.opened_at ?? 0) - (a.last_activity_at ?? a.opened_at ?? 0))
  }, [mattersRes, storeMatters, matterFilter])

  const sortedTasks = useMemo(() => {
    const readMap = new Map(reads.map((r) => [r.data.ref, r.data.upto_ts ?? 0]))
    return [...tasks]
      .sort((a, b) => {
        const ra = taskRank(a.data, readMap.get(`task:${a.data.id}`))
        const rb = taskRank(b.data, readMap.get(`task:${b.data.id}`))
        if (ra !== rb) return ra - rb
        return b.data.ts - a.data.ts
      })
      .filter((r) => {
        const tl = taskLine(r.data)
        if (taskFilter === 'you') return tl.tone === 'you'
        if (taskFilter === 'run') return tl.tone === 'run' || tl.tone === 'wait'
        if (taskFilter === 'done') return isEnded(r.data)
        return true
      })
  }, [tasks, reads, taskFilter])

  const tidyItems: Tidy[] = tidyRes?.items ?? []
  const allEvents: Event[] = eventsRes?.events ?? []
  const openEvents: Event[] = useMemo(() => allEvents.filter((e) => e.state === 'open'), [allEvents])
  const effectiveEventView: 'open' | 'all' =
    eventView === 'auto' ? (openEvents.length === 0 && allEvents.length > 0 ? 'all' : 'open') : eventView
  const eventBaseList: Event[] = effectiveEventView === 'all' ? allEvents : openEvents
  const shownEvents: Event[] = useMemo(() => {
    if (eventSourceFilter === 'all') return eventBaseList
    return eventBaseList.filter((ev) => {
      const src = (ev.source || '').toLowerCase()
      if (eventSourceFilter === 'feishu') return src.includes('feishu') || src.includes('lark')
      if (eventSourceFilter === 'mail') return src.includes('mail') || src.includes('email') || src.includes('imap')
      return !src.includes('feishu') && !src.includes('lark') && !src.includes('mail') && !src.includes('email') && !src.includes('imap')
    })
  }, [eventBaseList, eventSourceFilter])
  const feishuEventCount = useMemo(
    () => eventBaseList.filter((ev) => /feishu|lark/i.test(ev.source || '')).length,
    [eventBaseList],
  )
  const onlineNodesCount = useMemo(() => nodes.filter((n) => n.data.status === 'online').length, [nodes])
  const localKbOnline = useMemo(() => nodes.some((n) => n.data.id === 'local' && n.data.status === 'online'), [nodes])
  const showFeishuReviewBanner = Boolean(
    feishuStatus?.lark_user_ready && feishuStatus.groups && !feishuStatus.groups.reviewed,
  )
  const { busy: dispatchBusy, refusal: dispatchRefusal } = useTarget('task-new')

  // Approve/reject removes a card: the rest glide up instead of snapping; new ones fade in.
  const approvalListRef = useRef<HTMLDivElement>(null)
  const matterGridRef = useRef<HTMLDivElement>(null)
  useFlipList(approvalListRef, pendingApprovals.map((r) => r.data.id).join('|'))
  useFlipList(matterGridRef, shownMatters.map((m) => m.id).join('|'))

  const confirmFeishuObserver = async (defaultAct: 'always' | 'when_mentioned') => {
    if (feishuReviewBusy) return
    setFeishuReviewBusy(true)
    setFeishuReviewErr(null)
    setFeishuReviewMsg(null)
    const r = await reviewFeishuGroups(defaultAct)
    setFeishuReviewBusy(false)
    if (!r.ok) {
      setFeishuReviewErr(r.error)
      return
    }
    setFeishuReviewMsg(
      defaultAct === 'always'
        ? '已开启飞书群与私聊自动观察（按默认规则分拣新消息，不回填历史）'
        : '已开启飞书群与私聊自动观察（先只看 @我，不回填历史）',
    )
    reloadFeishuStatus()
  }

  const linkEventTopicToMatter = async (topic: string, matterIdStr: string) => {
    const mid = Number(matterIdStr)
    if (!topic || !Number.isFinite(mid) || mid <= 0) return
    const r = await w5.linkTopic(topic, mid)
    if (r.ok) {
      setLinkingEventId(null)
      setLinkTargetMatterId('')
      reloadMatters()
      reloadEvents()
    }
  }

  const handleDispatch = async () => {
    const g = goal.trim()
    if (!g) return
    const r = await actions.startTask({
      goal: g,
      ...(repo.trim() ? { repo: repo.trim() } : {}),
      ...(selectedNode ? { node: selectedNode } : {}),
      ...(selectedAgent ? { agent: selectedAgent } : {}),
    })
    if (r.ok) {
      setGoal('')
      setRepo('')
      setDispatchOpen(false)
      const createdId = (r.body as { task?: { id?: string } } | null)?.task?.id
      if (createdId) onSelect({ kind: 'task', id: createdId })
    }
  }

  const tabs: { id: WorkTab; label: string; count: number }[] = [
    { id: 'approvals', label: '等你点头', count: pendingApprovals.length },
    { id: 'matters', label: '在办的事', count: shownMatters.length },
    { id: 'tasks', label: '任务与节点', count: tasks.filter((t) => !isEnded(t.data)).length },
    { id: 'tidy', label: '整理与收件', count: tidyItems.length + openEvents.length },
  ]

  // #124: Wide-canvas single-matter primary view takes full main stage when a matter is opened.
  if (activeMatterId != null) {
    return (
      <MatterDetailView
        matterId={activeMatterId}
        onBack={() => {
          setShowTraces(false)
          setTab('matters')
          onOpenMatter?.(null)
        }}
        onSelect={onSelect}
        onOpenMatter={(id) => onOpenMatter?.(id)}
        onOpenThread={(tid) => onOpenThread?.(tid)}
        onNewMatterThread={(mid, domain) => onNewMatterThread?.(mid, domain)}
      />
    )
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header + Segmented Tabs */}
      <div className="shrink-0 px-6 pt-5 pb-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[var(--ink-primary)]">办事工作台</h1>
            <p className="text-xs text-[var(--ink-tertiary)] mt-0.5">
              审批授权、主线事项、节点派活与每日整理 · 点击任意条目在右侧检查器实时处理
            </p>
          </div>
          <div data-motion-group role="tablist" aria-label="办事分区" className="flex items-center gap-1 p-1 rounded-[var(--r-card)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={!showTraces && tab === t.id}
                data-testid={`work-tab-${t.id}`}
                onClick={() => { setShowTraces(false); setTab(t.id) }}
                className={`relative isolate px-3 py-1.5 rounded-[var(--r-inset)] text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  !showTraces && tab === t.id
                    ? 'text-[var(--ink-primary)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {!showTraces && tab === t.id ? (
                  <MotionIndicator className="rounded-[var(--r-inset)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]" />
                ) : null}
                <span>{t.label}</span>
                {t.count > 0 ? (
                  <span
                    className={`px-1.5 rounded-full text-[10px] ut-num ${
                      t.id === 'approvals'
                        ? hasApprovalDeliveryAlert
                          ? 'bg-[var(--status-danger)] text-white'
                          : 'bg-[var(--status-warn)] text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)]'
                    }`}
                  >
                    {t.count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        {/* Always-on local backend, connected nodes & Feishu observer status strip */}
        <div
          data-testid="work-runtime-strip"
          className="mt-3 flex items-center gap-2 flex-wrap text-[11.5px]"
        >
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]">
            <span className={`w-1.5 h-1.5 rounded-full ${connState.s === 'live' ? 'bg-[var(--status-ok)]' : 'bg-[var(--status-warn)] animate-pulse'}`} />
            <span className="font-medium text-[var(--ink-primary)]">
              {localStatus?.managedBy === 'launchd'
                ? 'Mac launchd 常驻后端'
                : localStatus?.state === 'running'
                  ? '本机内置后端'
                  : '主节点'}
            </span>
            {localStatus?.port ? <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">:{localStatus.port}</span> : null}
          </span>
          <button
            type="button"
            onClick={() => {
              setShowTraces(false)
              setTab('tasks')
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 text-[var(--ink-secondary)] transition-colors"
          >
            <Icon name="server" size={11} className={onlineNodesCount > 0 ? 'text-[var(--status-ok)]' : 'text-[var(--ink-tertiary)]'} />
            <span>节点 {onlineNodesCount}/{nodes.length} 在线</span>
            {localKbOnline ? <span className="text-[10.5px] text-[var(--accent)]">· KB 已挂载</span> : null}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowTraces(false)
              setTab('tidy')
              setEventSourceFilter('feishu')
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 text-[var(--ink-secondary)] transition-colors"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                feishuStatus?.lark_user_ready && feishuStatus.groups?.reviewed
                  ? 'bg-[var(--status-ok)]'
                  : feishuStatus?.lark_user_ready
                    ? 'bg-[var(--status-warn)]'
                    : 'bg-[var(--ink-tertiary)]'
              }`}
            />
            <span>
              {feishuStatus?.lark_user_ready
                ? feishuStatus.groups?.reviewed
                  ? `飞书监听中（${feishuStatus.groups.total} 群）`
                  : '飞书待确认监听'
                : '飞书未接入'}
            </span>
            {feishuEventCount > 0 ? (
              <span className="px-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] ut-num">
                {feishuEventCount}
              </span>
            ) : null}
          </button>
          {(() => {
            const blocked = traceSummary?.blocked_count ?? 0
            const failed = traceSummary?.failed_count ?? 0
            const issues = blocked + failed
            const total = traceSummary?.counts.total ?? 0
            return (
              <button
                type="button"
                data-testid="work-trace-pill"
                aria-pressed={showTraces}
                onClick={() => setShowTraces((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition-colors ${
                  showTraces
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : issues > 0
                      ? 'border-[var(--status-warn)]/40 bg-[var(--status-pending-bg)] text-[var(--status-warn)] font-medium hover:border-[var(--status-warn)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 text-[var(--ink-secondary)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    failed > 0
                      ? 'bg-[var(--status-danger)]'
                      : blocked > 0
                        ? 'bg-[var(--status-warn)]'
                        : 'bg-[var(--status-ok)]'
                  }`}
                />
                <span>{issues > 0 ? `行为轨迹 · ${issues} 处异常` : '行为轨迹'}</span>
                {issues > 0 ? (
                  <span className="px-1.5 rounded-full bg-[var(--status-warn)] text-white text-[10px] ut-num">
                    {issues}
                  </span>
                ) : total > 0 ? (
                  <span className="text-[10.5px] text-[var(--ink-tertiary)] ut-num">{total}</span>
                ) : null}
              </button>
            )
          })()}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="max-w-[920px] flex flex-col gap-4">
          {showTraces ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="text-sm font-semibold text-[var(--ink-primary)]">胶水层行为轨迹</div>
                  <div className="text-xs text-[var(--ink-tertiary)] mt-0.5">
                    分拣、推送、审批、镜头、任务与守卫全链路留痕；点击任意条目在右侧检查器查看时间线。
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTraces(false)}
                  className="ut-btn-ghost px-2.5 py-1 text-xs"
                >
                  返回办事视图
                </button>
              </div>
              <ActionTracePanel
                selection={selection}
                onSelect={onSelect}
                onOpenSettings={onOpenSettings}
              />
            </div>
          ) : null}

          {/* 1. Approvals */}
          {!showTraces && tab === 'approvals' ? (
            <>
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">
                  待处理审批（{pendingApprovals.length}）
                </div>
                {historyApprovals.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowHistoryApprovals((v) => !v)}
                    className="text-xs text-[var(--accent)] hover:underline"
                  >
                    {showHistoryApprovals ? '隐藏历史记录' : `查看已处理记录（${historyApprovals.length}）`}
                  </button>
                ) : null}
              </div>
              {dismissStorageWarning ? (
                <div className="px-3 py-2 rounded-[var(--r-inset)] border border-[var(--status-warn)]/30 bg-[var(--status-pending-bg)] text-xs text-[var(--status-warn)]">
                  {dismissStorageWarning}
                </div>
              ) : null}
              {pendingApprovals.length === 0 ? (
                <div className="ut-card p-8 text-center">
                  <div className="text-sm font-medium text-[var(--ink-primary)]">眼下没有等你点头的审批</div>
                  <div className="text-xs text-[var(--ink-tertiary)] mt-1">
                    涉及对外发消息、节点授权或方案改动时，审批卡会自动出现在这里和对话流里。
                  </div>
                </div>
              ) : (
                // Same gap as the parent column, so the wrapper is layout-neutral; it scopes the FLIP.
                <div ref={approvalListRef} className="flex flex-col gap-4">
                  {pendingApprovals.map((r) => (
                    <div key={r.data.id} data-flip-key={r.data.id}>
                      <ApprovalCard
                        approval={r.data}
                        onInspect={() => onSelect({ kind: 'approval', id: r.data.id })}
                        onDismissDelivery={() => dismissDelivery(r.data)}
                      />
                    </div>
                  ))}
                </div>
              )}

              {showHistoryApprovals && historyApprovals.length > 0 ? (
                <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col gap-3">
                  <div className="text-xs font-medium text-[var(--ink-tertiary)]">已处理审批</div>
                  {historyApprovals.slice(0, 20).map((r) => (
                    <ApprovalCard
                      key={r.data.id}
                      approval={r.data}
                      compact
                      onInspect={() => onSelect({ kind: 'approval', id: r.data.id })}
                    />
                  ))}
                </div>
              ) : null}
            </>
          ) : null}

          {/* 2. Matters */}
          {!showTraces && tab === 'matters' ? (
            <>
              <div className="flex items-center justify-between">
                <div className="flex gap-1.5">
                  {(['open', 'all'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setMatterFilter(f)}
                      className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                        matterFilter === f
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {f === 'open' ? '进行中' : '全部事项'}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={reloadMatters} className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1">
                  <Icon name="refresh" size={12} />
                  <span>刷新</span>
                </button>
              </div>

              {shownMatters.length === 0 ? (
                <div className="ut-card p-8 text-center text-xs text-[var(--ink-tertiary)]">暂无主线事项</div>
              ) : (
                <div ref={matterGridRef} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {shownMatters.map((m) => {
                    const selected = activeMatterId === m.id || (selection?.kind === 'matter' && selection.id === m.id)
                    return (
                      <button
                        key={m.id}
                        data-flip-key={m.id}
                        type="button"
                        data-testid={`matter-card-${m.id}`}
                        onClick={() => {
                          if (onOpenMatter) onOpenMatter(m.id)
                          else onSelect({ kind: 'matter', id: m.id })
                        }}
                        className={`ut-card ut-card-hover p-4 text-left flex flex-col gap-2 ${
                          selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">
                            {m.status}
                          </span>
                          <span className="text-[11px] text-[var(--ink-tertiary)] ut-num">
                            {fmtTime(m.last_activity_at ?? m.opened_at)}
                          </span>
                        </div>
                        <div className="text-[14px] font-semibold text-[var(--ink-primary)] line-clamp-2 leading-snug">
                          {m.title || `事项 #${m.id}`}
                        </div>
                        {m.close_condition ? (
                          <div className="text-xs text-[var(--ink-secondary)] line-clamp-2">{m.close_condition}</div>
                        ) : null}
                        <div className="mt-auto pt-1 flex items-center gap-2 text-[11px] text-[var(--ink-tertiary)]">
                          {m.open_events ? <span>{m.open_events} 条未处理事件</span> : null}
                          {m.domain ? <span className="ml-auto">{m.domain}</span> : null}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          ) : null}

          {/* 3. Tasks & Nodes */}
          {!showTraces && tab === 'tasks' ? (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex gap-1.5">
                  {[
                    { id: 'all', label: '全部' },
                    { id: 'you', label: '需要你处理' },
                    { id: 'run', label: '运行/排队' },
                    { id: 'done', label: '已结束' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTaskFilter(f.id as typeof taskFilter)}
                      className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                        taskFilter === f.id
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setDispatchOpen((v) => !v)}
                  className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
                >
                  <Icon name="plus" size={13} />
                  <span>派个新活</span>
                </button>
              </div>

              {dispatchOpen ? (
                <div className="ut-card p-4 flex flex-col gap-3">
                  <div className="text-xs font-semibold text-[var(--ink-primary)]">派活给节点 Agent</div>
                  <textarea
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    rows={2}
                    placeholder="清楚描述你要它完成的目标…"
                    className="w-full px-3 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {repoChoices.length > 0 && !customRepo ? (
                      <select
                        value={repo}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomRepo(true)
                            setRepo('')
                          } else {
                            setRepo(e.target.value)
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                      >
                        <option value="">不指定仓库（可选）</option>
                        {repoChoices.map((name) => (
                          <option key={name} value={name}>{name}</option>
                        ))}
                        <option value="__custom__">手动填写路径…</option>
                      </select>
                    ) : (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={repo}
                          onChange={(e) => setRepo(e.target.value)}
                          placeholder="仓库名或路径（可选）"
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
                        />
                        {repoChoices.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => { setCustomRepo(false); setRepo('') }}
                            className="ut-btn-ghost px-1.5 py-1 text-[11px] shrink-0"
                            title="从 repos.yaml 选择"
                          >
                            列表
                          </button>
                        ) : null}
                      </div>
                    )}
                    <select
                      value={selectedNode}
                      onChange={(e) => setSelectedNode(e.target.value)}
                      className="px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                    >
                      <option value="">自动选择节点</option>
                      {nodes.map((n) => (
                        <option key={n.data.id} value={n.data.id}>
                          {n.data.name} ({nodeStatusText(n.data.status)})
                        </option>
                      ))}
                    </select>
                    {!customAgent ? (
                      <select
                        data-testid="dispatch-agent-select"
                        value={selectedAgent}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomAgent(true)
                            setSelectedAgent('')
                          } else {
                            setSelectedAgent(e.target.value)
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                      >
                        <option value="">默认执行器（按设置自动选择）</option>
                        {agentChoices.map((c) => {
                          const ver = c.version ? ` · ${/^\d/.test(c.version) ? `v${c.version}` : c.version}` : ''
                          const state = c.available === true ? `（就绪${ver}）` : c.available === false ? '（未就绪）' : ''
                          return (
                            <option key={c.kind} value={c.kind}>
                              {c.kind}{state}
                            </option>
                          )
                        })}
                        <option value="__custom__">手动输入执行器…</option>
                      </select>
                    ) : (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={selectedAgent}
                          onChange={(e) => setSelectedAgent(e.target.value)}
                          placeholder="执行器（如 agy / claude / codex / pi）"
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
                        />
                        <button
                          type="button"
                          onClick={() => { setCustomAgent(false); setSelectedAgent('') }}
                          className="ut-btn-ghost px-1.5 py-1 text-[11px] shrink-0"
                          title="从执行器列表选择"
                        >
                          列表
                        </button>
                      </div>
                    )}
                  </div>
                  {selectedAgentInfo && selectedAgentInfo.available === false ? (
                    <div className="px-2.5 py-1.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/25 text-[11px] text-[var(--status-warn)] leading-relaxed">
                      目标节点上 <code className="font-mono">{selectedAgentInfo.kind}</code> 当前未就绪
                      {selectedAgentInfo.reason ? `：${selectedAgentInfo.reason}` : '。'}
                    </div>
                  ) : null}
                  <RefusalBanner op={dispatchRefusal} />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setDispatchOpen(false)} className="ut-btn-ghost px-3 py-1.5 text-xs">
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(dispatchBusy) || !goal.trim()}
                      onClick={() => void handleDispatch()}
                      className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                    >
                      {dispatchBusy ? '正在派发…' : '确认派活'}
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Connected Nodes Strip */}
              {nodes.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {nodes.map((n) => {
                    const nd = n.data
                    const online = nd.status === 'online'
                    const probes = agentProbesOf(nd)
                    const unavailable = probes.filter((p) => !p.available && p.reason)
                    const quotas = quotaLines(nd)
                    return (
                      <div key={nd.id} className="ut-card p-3 flex flex-col gap-1.5" data-testid={`work-node-card-${nd.id}`}>
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${online ? 'bg-[var(--status-ok)]' : 'bg-[var(--ink-tertiary)]'}`} />
                          <span className="text-xs font-semibold text-[var(--ink-primary)] truncate">{nd.name}</span>
                          <span className="ml-auto text-[10.5px] text-[var(--ink-tertiary)]">{nodeStatusText(nd.status)}</span>
                        </div>
                        <div className="text-[11px] text-[var(--ink-secondary)] flex flex-wrap gap-1.5">
                          <span>运行中 {nd.running}</span>
                          {nd.cleanable > 0 ? <span>· 可清理 {nd.cleanable}</span> : null}
                        </div>
                        {probes.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {probes.map((p) => (
                              <span
                                key={p.kind}
                                title={p.reason ?? p.bin ?? undefined}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--r-micro)] font-mono text-[10px] border ${
                                  p.available
                                    ? 'border-[var(--status-ok)]/25 bg-[var(--status-online-bg)]/55 text-[var(--ink-primary)]'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 text-[var(--ink-tertiary)]'
                                }`}
                              >
                                <span className={`w-1 h-1 rounded-full ${p.available ? 'bg-[var(--status-ok)]' : 'bg-[var(--status-warn)]'}`} />
                                <span>{p.kind}</span>
                                {!p.available ? <span className="font-sans text-[9.5px] text-[var(--status-warn)]">未就绪</span> : null}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        {unavailable.length > 0 ? (
                          <div className="text-[10.5px] text-[var(--ink-tertiary)] line-clamp-2 leading-snug" title={unavailable.map((p) => `${p.kind}：${p.reason}`).join('\n')}>
                            {unavailable[0]!.kind}：{unavailable[0]!.reason}
                          </div>
                        ) : null}
                        {quotas.length > 0 ? (
                          <div className="text-[10.5px] text-[var(--ink-tertiary)]">{quotas[0]}</div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ) : null}

              {/* Task Rows */}
              {sortedTasks.length === 0 ? (
                <div className="ut-card p-8 text-center text-xs text-[var(--ink-tertiary)]">暂无符合条件的任务</div>
              ) : (
                <div className="flex flex-col gap-2">
                  {sortedTasks.map((r) => {
                    const t = r.data
                    const tl = taskLine(t, nodes.find((n) => n.data.id === t.node)?.data.name)
                    const selected = selection?.kind === 'task' && selection.id === t.id
                    const toneCls =
                      tl.tone === 'you'
                        ? 'bg-[var(--status-warn)]/12 text-[var(--status-warn)]'
                        : tl.tone === 'bad'
                          ? 'bg-[var(--status-danger)]/10 text-[var(--status-danger)]'
                          : tl.tone === 'run'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)]'
                    return (
                      <button
                        key={t.id}
                        type="button"
                        data-testid={`task-row-${t.id}`}
                        onClick={() => onSelect({ kind: 'task', id: t.id })}
                        className={`ut-card ut-card-hover p-3.5 text-left flex items-center gap-3 ${
                          selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                        }`}
                      >
                        <span className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] font-medium shrink-0 ${toneCls}`}>
                          {tl.label}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">{t.goal}</div>
                          <div className="text-[11px] text-[var(--ink-tertiary)] flex items-center gap-2 mt-0.5">
                            {t.agent ? <span className="font-mono">{t.agent}</span> : null}
                            {t.repo ? <span className="font-mono truncate">{t.repo}</span> : null}
                            {t.diff_stat ? (
                              <span className="ut-num">
                                {t.diff_stat.files.length} 文件 +{t.diff_stat.added} −{t.diff_stat.removed}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <span className="text-[11px] text-[var(--ink-tertiary)] ut-num shrink-0">{fmtTime(t.ts)}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          ) : null}

          {/* 4. Tidy & Captured Events */}
          {!showTraces && tab === 'tidy' ? (
            <div className="flex flex-col gap-5">
              {/* Feishu Group & DM Observer Explicit Confirmation Card (DESIGN §触2.5) */}
              {showFeishuReviewBanner && feishuStatus?.groups ? (
                <div
                  data-testid="feishu-groups-review-banner"
                  className="ut-card border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0 flex flex-col gap-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Icon name="plug" size={14} className="text-[var(--status-warn)] shrink-0" />
                        <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          飞书群与私聊观察待确认
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[var(--status-warn)]/15 text-[var(--status-warn)]">
                          已识别本机 lark-cli · 待开启
                        </span>
                      </div>
                      <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                        {feishuStatus.groups.total > 0
                          ? `已同步发现 ${feishuStatus.groups.total} 个飞书群：按默认规则全部入分拣 ${feishuStatus.groups.always} 个、外部/免打扰仅摘要 ${feishuStatus.groups.digest} 个、敏感词自动关闭 ${feishuStatus.groups.disabled} 个。`
                          : '正在同步你的飞书群列表，确认后立即开始监听新消息。'}
                        <span className="ml-1 text-[var(--ink-tertiary)]">（仅从确认后开始监听新消息，不回填历史）</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      data-testid="feishu-review-always"
                      disabled={feishuReviewBusy}
                      onClick={() => void confirmFeishuObserver('always')}
                      className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                    >
                      {feishuReviewBusy ? '开启中…' : '按默认规则开始监听'}
                    </button>
                    <button
                      type="button"
                      data-testid="feishu-review-mention"
                      disabled={feishuReviewBusy}
                      onClick={() => void confirmFeishuObserver('when_mentioned')}
                      className="ut-btn-sec px-3 py-1.5 text-xs"
                    >
                      先只看 @我
                    </button>
                  </div>
                  {feishuReviewErr ? (
                    <div className="text-xs text-[var(--status-danger)]">{feishuReviewErr}</div>
                  ) : null}
                </div>
              ) : null}

              {feishuReviewMsg ? (
                <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)] flex items-center justify-between gap-2">
                  <span>{feishuReviewMsg}</span>
                  <button type="button" aria-label="关闭提示" onClick={() => setFeishuReviewMsg(null)} className="opacity-70 hover:opacity-100">
                    <Icon name="close" size={11} />
                  </button>
                </div>
              ) : null}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-[var(--ink-primary)]">每日整理（{tidyItems.length}）</span>
                  <button type="button" onClick={reloadTidy} className="text-xs text-[var(--accent)] hover:underline">刷新</button>
                </div>
                {tidyItems.length === 0 ? (
                  <div className="ut-card p-5 text-xs text-[var(--ink-tertiary)]">今日整理队列已清空。</div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {tidyItems.map((q) => (
                      <div key={q.id} className="ut-card p-4 flex flex-col gap-2.5">
                        <div className="text-[13.5px] font-medium text-[var(--ink-primary)] leading-snug">
                          {q.text || q.why || `整理项 #${q.id}`}
                        </div>
                        {q.why && q.text ? <div className="text-xs text-[var(--ink-secondary)]">{q.why}</div> : null}
                        <div className="flex flex-wrap gap-1.5">
                          {q.options.map((opt) => (
                            <button
                              key={opt.a}
                              type="button"
                              onClick={() => void w5.answerTidy(q.id, opt.a).then(() => reloadTidy())}
                              className="ut-btn-ghost px-3 py-1 text-xs"
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Captured & Open Events Section */}
              <div data-testid="work-events-section">
                <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-[var(--ink-primary)] mr-1">收件与抓取事件</span>
                    <button
                      type="button"
                      data-testid="events-filter-open"
                      onClick={() => setEventView('open')}
                      className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                        effectiveEventView === 'open'
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      待收口 ({openEvents.length})
                    </button>
                    <button
                      type="button"
                      data-testid="events-filter-all"
                      onClick={() => setEventView('all')}
                      className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                        effectiveEventView === 'all'
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      全部近期抓取 ({allEvents.length})
                    </button>
                    <span className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5" />
                    {([
                      { id: 'all', label: '全部来源' },
                      { id: 'feishu', label: `飞书${feishuEventCount ? ` (${feishuEventCount})` : ''}` },
                      { id: 'mail', label: '邮件' },
                      { id: 'other', label: '其他' },
                    ] as const).map((sf) => (
                      <button
                        key={sf.id}
                        type="button"
                        data-testid={`events-source-${sf.id}`}
                        onClick={() => setEventSourceFilter(sf.id)}
                        className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                          eventSourceFilter === sf.id
                            ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink-primary)] font-medium shadow-[var(--shadow-sm)]'
                            : 'border-transparent text-[var(--ink-tertiary)] hover:text-[var(--ink-secondary)]'
                        }`}
                      >
                        {sf.label}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={reloadEvents} className="text-xs text-[var(--accent)] hover:underline">刷新</button>
                </div>

                {shownEvents.length === 0 ? (
                  <div className="ut-card p-5 text-xs text-[var(--ink-tertiary)]">
                    {effectiveEventView === 'open'
                      ? allEvents.length > 0
                        ? `暂无待收口事件；近期共抓取 ${allEvents.length} 条记录，可切到「全部近期抓取」查看。`
                        : '暂无收件与抓取事件。'
                      : '近期暂无外部来源抓取记录。'}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {shownEvents.slice(0, 60).map((ev) => {
                      const lvl = LEVEL_META[ev.level] ?? { label: ev.level, cls: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]' }
                      const canPromoteWatch = ev.state === 'seen' || ev.level === 'fyi'
                      const canLinkTopic = Boolean(ev.topic && !ev.matter_id && shownMatters.length > 0)
                      const isLinking = linkingEventId === ev.id
                      const isUrgent = ev.state === 'open' && (ev.level === 'decide' || ev.level === 'reply')
                      return (
                        <div
                          key={ev.id}
                          data-testid={`work-event-${ev.id}`}
                          className={`ut-card p-3.5 flex flex-col gap-2 ${isUrgent ? 'border-l-2 border-l-[var(--status-warn)]' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[var(--ink-tertiary)]">
                                <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] font-mono text-[10.5px] text-[var(--ink-secondary)]">
                                  {ev.source}
                                </span>
                                <span className={`px-1.5 py-0.5 rounded-[var(--r-micro)] text-[10.5px] font-medium ${lvl.cls}`}>
                                  {lvl.label}
                                </span>
                                {ev.topic ? (
                                  <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] border border-[var(--border-subtle)] text-[10.5px] text-[var(--ink-secondary)]">
                                    #{ev.topic}
                                  </span>
                                ) : null}
                                {effectiveEventView === 'all' ? (
                                  <span className="text-[10.5px] text-[var(--ink-tertiary)]">
                                    · {STATE_ZH[ev.state] ?? ev.state}
                                  </span>
                                ) : null}
                                {ev.matter_id ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (onOpenMatter) onOpenMatter(String(ev.matter_id))
                                      else onSelect({ kind: 'matter', id: String(ev.matter_id) })
                                    }}
                                    className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] hover:underline"
                                  >
                                    所属事项 #{ev.matter_id}
                                  </button>
                                ) : null}
                                {ev.actor ? <span className="text-[var(--ink-secondary)]">· {ev.actor}</span> : null}
                                {ev.place ? <span className="truncate max-w-[180px]">@ {ev.place}</span> : null}
                                <span className="ut-num ml-auto">{fmtTime(ev.ts)}</span>
                              </div>
                              <div className="text-[13px] text-[var(--ink-primary)] mt-1.5 leading-relaxed break-words">
                                {ev.summary}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                              {canPromoteWatch ? (
                                <button
                                  type="button"
                                  data-testid={`event-watch-${ev.id}`}
                                  onClick={() => void w5.patchEvent(ev.id, { level: 'watch', state: 'open' }).then(() => reloadEvents())}
                                  className="ut-btn-sec px-2.5 py-1 text-[11px]"
                                >
                                  标为要盯
                                </button>
                              ) : null}
                              {canLinkTopic ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLinkingEventId(isLinking ? null : ev.id)
                                    setLinkTargetMatterId(shownMatters[0]?.id ?? '')
                                  }}
                                  className="ut-btn-ghost px-2.5 py-1 text-[11px] text-[var(--accent)]"
                                >
                                  转为在办的事
                                </button>
                              ) : null}
                              {ev.state === 'open' ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void w5.patchEvent(ev.id, { state: 'done' }).then(() => reloadEvents())}
                                    className="ut-btn-primary px-2.5 py-1 text-[11px]"
                                  >
                                    已办
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void w5.patchEvent(ev.id, { state: 'seen' }).then(() => reloadEvents())}
                                    className="ut-btn-ghost px-2 py-1 text-[11px]"
                                  >
                                    已看
                                  </button>
                                </>
                              ) : null}
                            </div>
                          </div>

                          {isLinking && ev.topic ? (
                            <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-2 flex-wrap text-xs">
                              <span className="text-[var(--ink-secondary)]">
                                将话头 <span className="font-mono">#{ev.topic}</span> 归入事项：
                              </span>
                              <select
                                value={linkTargetMatterId}
                                onChange={(e) => setLinkTargetMatterId(e.target.value)}
                                className="px-2 py-1 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                              >
                                {shownMatters.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.title || `事项 #${m.id}`}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!linkTargetMatterId}
                                onClick={() => void linkEventTopicToMatter(ev.topic!, linkTargetMatterId)}
                                className="ut-btn-primary px-2.5 py-1 text-[11px]"
                              >
                                确认归入
                              </button>
                              <button
                                type="button"
                                onClick={() => setLinkingEventId(null)}
                                className="ut-btn-ghost px-2 py-1 text-[11px]"
                              >
                                取消
                              </button>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
