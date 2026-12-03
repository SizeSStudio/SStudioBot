import { useMemo, useState } from 'react'
import type { Rec } from '../../../../shared/src/store/store.ts'
import { agentProbesOf, isEnded, nodeStatusText, quotaLines, taskLine, taskRank } from '../../../../shared/src/task/status.ts'
import { CompactDispatchBar } from '../../components/CompactDispatchBar.tsx'
import { TaskStatusCapsule } from '../../components/TaskStatusCapsule.tsx'
import { Icon } from '../../lib/icons.tsx'
import type { InspectorSelection } from '../../lib/workbench.ts'

export function TasksTab({
  tasks,
  nodes,
  reads,
  selection,
  onSelect,
}: {
  tasks: Rec<'task'>[]
  nodes: Rec<'node'>[]
  reads: Rec<'read'>[]
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
}) {
  const [taskFilter, setTaskFilter] = useState<'all' | 'you' | 'run' | 'done'>('all')
  const [dispatchOpen, setDispatchOpen] = useState(false)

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

  return (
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

      <CompactDispatchBar
        open={dispatchOpen}
        onClose={() => setDispatchOpen(false)}
        onDispatched={(id) => onSelect({ kind: 'task', id })}
      />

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
            const nodeName = t.node ? nodes.find((n) => n.data.id === t.node)?.data.name ?? t.node : undefined
            const selected = selection?.kind === 'task' && selection.id === t.id
            return (
              <TaskStatusCapsule
                key={t.id}
                task={t}
                variant="row"
                nodeName={nodeName}
                selected={selected}
                onInspect={() => onSelect({ kind: 'task', id: t.id })}
              />
            )
          })}
        </div>
      )}
    </>
  )
}
