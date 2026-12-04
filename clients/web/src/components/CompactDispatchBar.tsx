// Shared compact task-dispatch bar (#124 & #126).
// Keeps "quiet first": mounts nothing when closed, fetches repos.yaml on demand,
// auto-selects an online node, surfaces executor probe status, and closes immediately on dispatch.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormPayload } from '../../../../protocol/api/config-form.ts'
import { actions, store } from '../conn/client.ts'
import { isComposingKey } from '../../../shared/src/render/ime.ts'
import { useList } from '../store/hooks.ts'
import { agentProbesOf, agentsOf } from '../../../shared/src/task/status.ts'
import { Icon } from '../lib/icons.tsx'
import { RefusalBanner, useTarget } from '../lib/runtime.tsx'
import { displayExecutorHost, isLocalOnlyNodes } from '../lib/task-capsule.ts'
import { useHubGet } from '../lib/workbench.ts'

export type AgentChoice = {
  kind: string
  available: boolean | null
  version: string | null
  reason: string | null
}

const BUILTIN_AGENT_ORDER = ['agy', 'claude', 'codex', 'pi'] as const

/**
 * Shared repo + node + executor options hook for CompactDispatchBar (#124 & #126).
 * Only fetches `/api/v1/config/repos.yaml/form` while `open === true`.
 */
export function useDispatchOptions(open: boolean, selectedNode: string) {
  const nodes = useList(store, 'node')
  const { data: reposForm } = useHubGet<FormPayload>(open ? '/api/v1/config/repos.yaml/form' : null)

  const repoChoices = useMemo(() => {
    const v = reposForm?.values
    if (!v || typeof v !== 'object' || Array.isArray(v)) return [] as string[]
    return Object.keys(v as Record<string, unknown>).sort()
  }, [reposForm])

  const defaultNodeId = useMemo(() => {
    const onlineLocal = nodes.find((n) => n.data.id === 'local' && n.data.status === 'online')
    if (onlineLocal) return onlineLocal.data.id
    const anyOnline = nodes.find((n) => n.data.status === 'online')
    if (anyOnline) return anyOnline.data.id
    return nodes.find((n) => n.data.id === 'local')?.data.id ?? nodes[0]?.data.id ?? ''
  }, [nodes])

  const targetNode = useMemo(() => {
    const id = selectedNode || defaultNodeId
    if (id) return nodes.find((n) => n.data.id === id)?.data
    return nodes[0]?.data
  }, [nodes, selectedNode, defaultNodeId])

  const agentChoices = useMemo<AgentChoice[]>(() => {
    const probes = agentProbesOf(targetNode)
    const probeMap = new Map(probes.map((p) => [p.kind, p]))
    const kinds: string[] = [...BUILTIN_AGENT_ORDER]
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
  }, [nodes, selectedNode, targetNode])

  return { nodes, repoChoices, defaultNodeId, targetNode, agentChoices }
}

export type CompactDispatchBarProps = {
  open: boolean
  originLane?: string | null
  matterId?: number | null
  matterTitle?: string | null
  initialGoal?: string
  /** Optional callback to create a thread before dispatching from an empty chat welcome state. */
  ensureOriginLane?: () => Promise<string | null>
  onDispatched?: (taskId: string) => void
  onClose: () => void
}

export function CompactDispatchBar({
  open,
  originLane,
  matterId,
  matterTitle,
  initialGoal,
  ensureOriginLane,
  onDispatched,
  onClose,
}: CompactDispatchBarProps) {
  const [goal, setGoal] = useState('')
  const [repo, setRepo] = useState('')
  const [customRepo, setCustomRepo] = useState(false)
  const [selectedNode, setSelectedNode] = useState('')
  const [selectedAgent, setSelectedAgent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const prevOpenRef = useRef(false)

  const { nodes, repoChoices, defaultNodeId, agentChoices } = useDispatchOptions(open, selectedNode)
  const { busy, refusal } = useTarget('task-new')
  const localOnly = useMemo(() => isLocalOnlyNodes(nodes.map((n) => n.data)), [nodes])

  // Prefill goal & focus when opening; pick default online node when unset.
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      if (initialGoal) setGoal(initialGoal)
      requestAnimationFrame(() => textareaRef.current?.focus())
    }
    prevOpenRef.current = open
  }, [open, initialGoal])

  useEffect(() => {
    if (open && !selectedNode && defaultNodeId) {
      setSelectedNode(defaultNodeId)
    }
  }, [open, selectedNode, defaultNodeId])

  const selectedAgentInfo = useMemo(
    () => (selectedAgent ? agentChoices.find((c) => c.kind === selectedAgent) : undefined),
    [agentChoices, selectedAgent],
  )

  if (!open) return null

  const effectiveNode = selectedNode || defaultNodeId
  const canSubmit = Boolean(goal.trim()) && !busy && !submitting

  const handleSubmit = async () => {
    const trimmed = goal.trim()
    if (!trimmed || busy || submitting) return
    setSubmitting(true)
    try {
      let lane = originLane ?? null
      if (!lane && ensureOriginLane) {
        lane = await ensureOriginLane()
      }
      const res = await actions.startTask({
        goal: trimmed,
        ...(repo.trim() ? { repo: repo.trim() } : {}),
        ...(effectiveNode ? { node: effectiveNode } : {}),
        ...(selectedAgent ? { agent: selectedAgent } : {}),
        ...(lane ? { origin_lane: lane } : {}),
        ...(matterId != null && Number.isFinite(matterId) && matterId > 0 ? { matter_id: matterId } : {}),
      })
      if (res.ok) {
        setGoal('')
        const createdId = (res.body as { task?: { id?: string } } | null)?.task?.id
        if (createdId) onDispatched?.(createdId)
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      data-testid="compact-dispatch-bar"
      className="ut-card p-3.5 border-[var(--accent)]/35 flex flex-col gap-2.5"
    >
      {/* Context strip + ESC dismiss */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon name="tasks" size={12} className="text-[var(--accent)] shrink-0" />
          <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium truncate">
            {matterId != null
              ? `归属事项：#${matterId}${matterTitle ? ` ${matterTitle}` : ''}`
              : originLane
                ? '回传至当前对话'
                : localOnly
                  ? '后台任务 · 本机执行器'
                  : '派给节点执行'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="收起派活条 (ESC)"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--r-micro)] text-xs text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors shrink-0"
        >
          <span className="font-mono">ESC</span>
          <Icon name="close" size={11} />
        </button>
      </div>

      {/* Goal input */}
      <textarea
        ref={textareaRef}
        rows={2}
        data-testid="compact-dispatch-goal"
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        onKeyDown={(e) => {
          if (isComposingKey(e.nativeEvent)) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
            return
          }
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault()
            void handleSubmit()
          }
        }}
        placeholder={
          localOnly
            ? '写清要在后台完成的一件具体事（⌘Enter 派发，ESC 收起）…'
            : '写清要节点完成的一件具体事（⌘Enter 派发，ESC 收起）…'
        }
        className="w-full px-3 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none focus:border-[var(--accent)] resize-none leading-relaxed"
      />

      {/* Compact selector row + submit */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Repo selector or manual path */}
        <div className="flex items-center gap-1 min-w-[140px] flex-1">
          {!customRepo && repoChoices.length > 0 ? (
            <select
              aria-label="选择仓库"
              data-testid="compact-dispatch-repo"
              value={repo}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomRepo(true)
                  setRepo('')
                } else {
                  setRepo(e.target.value)
                }
              }}
              className="w-full px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="">仓库：自动 / 不指定</option>
              {repoChoices.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
              <option value="__custom__">手填路径…</option>
            </select>
          ) : (
            <div className="flex items-center gap-1 w-full">
              <input
                type="text"
                aria-label="仓库或目录路径"
                data-testid="compact-dispatch-repo"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="仓库名或路径（可选）"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none focus:border-[var(--accent)]"
              />
              {repoChoices.length > 0 ? (
                <button
                  type="button"
                  onClick={() => { setCustomRepo(false); setRepo('') }}
                  className="px-1.5 py-1 text-xs text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] shrink-0"
                >
                  列表
                </button>
              ) : null}
            </div>
          )}
        </div>

        {/* Node / execution host selector */}
        <select
          aria-label={localOnly ? '选择执行环境' : '选择执行节点'}
          data-testid="compact-dispatch-node"
          value={effectiveNode}
          onChange={(e) => setSelectedNode(e.target.value)}
          className="px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
        >
          {nodes.length === 0 ? (
            <option value="">本机执行器（默认）</option>
          ) : (
            nodes.map((n) => {
              const hostLabel = displayExecutorHost(n.data.id, n.data.name, localOnly) ?? n.data.name
              return (
                <option key={n.data.id} value={n.data.id}>
                  {hostLabel}（{n.data.status === 'online' ? '在线' : n.data.status}）
                </option>
              )
            })
          )}
        </select>

        {/* Executor selector */}
        <select
          aria-label="选择执行器"
          data-testid="compact-dispatch-agent"
          value={selectedAgent}
          onChange={(e) => setSelectedAgent(e.target.value)}
          className="px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
        >
          <option value="">执行器：自动</option>
          {agentChoices.map((c) => (
            <option key={c.kind} value={c.kind}>
              {c.kind}
              {c.available === true
                ? c.version
                  ? ` (${c.version})`
                  : ' · 就绪'
                : c.available === false
                  ? ' · 不可用'
                  : ''}
            </option>
          ))}
        </select>

        {/* Submit */}
        <button
          type="button"
          data-testid="compact-dispatch-submit"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
          className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0 ml-auto disabled:opacity-45"
        >
          {busy || submitting ? '派发中…' : '确认派活'}
        </button>
      </div>

      {selectedAgentInfo && selectedAgentInfo.available === false ? (
        <div className="text-xs text-[var(--status-warn)] leading-snug">
          执行器 {selectedAgentInfo.kind} 在{localOnly ? '本机' : '所选节点'}暂不可用：{selectedAgentInfo.reason || '未检测到可执行环境'}
        </div>
      ) : null}

      <RefusalBanner op={refusal} />
    </div>
  )
}
