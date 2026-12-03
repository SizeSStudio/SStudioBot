import { store } from '../../conn/client.ts'
import { isEnded, taskLine } from '../../../../shared/src/task/status.ts'
import { useList } from '../../store/hooks.ts'
import { Icon } from '../../lib/icons.tsx'
import { fmtTime } from '../../lib/runtime.tsx'
import type { InspectorSelection, NavTab } from '../../lib/workbench.ts'
import { SectionLabel } from './SectionLabel.tsx'

export function DefaultFocusSummary({
  onSelect,
  onNavigate,
  onOpenMatter,
}: {
  onSelect: (sel: InspectorSelection) => void
  onNavigate: (tab: NavTab) => void
  onOpenMatter?: (matterId: string) => void
}) {
  const approvals = useList(store, 'approval', (r) => r.data.status === 'pending')
  const tasks = useList(store, 'task', (r) => !isEnded(r.data))
  const matters = useList(store, 'matter', (r) => r.data.status === 'open' || r.data.status === 'active')

  return (
    <div className="flex flex-col gap-4">
      <div>
        <SectionLabel>等你点头 ({approvals.length})</SectionLabel>
        {approvals.length === 0 ? (
          <div className="px-3 py-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/60 text-xs text-[var(--ink-tertiary)]">
            眼下没有待审批事项，清净。
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {approvals.slice(0, 5).map((r) => (
              <button
                key={r.data.id}
                type="button"
                onClick={() => onSelect({ kind: 'approval', id: r.data.id })}
                className="w-full text-left px-3 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 transition-colors"
              >
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--status-warn)] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-warn)]" />
                  <span>{r.data.kind}</span>
                  <span className="ml-auto text-[var(--ink-tertiary)] font-normal ut-num">{fmtTime(r.data.ts)}</span>
                </div>
                <div className="text-xs font-medium text-[var(--ink-primary)] truncate mt-0.5">
                  {r.data.title || r.data.draft?.slice(0, 48) || `审批 #${r.data.id}`}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <SectionLabel>运行中任务 ({tasks.length})</SectionLabel>
          {tasks.length > 0 ? (
            <button type="button" onClick={() => onNavigate('work')} className="text-[11px] text-[var(--accent)] hover:underline">
              全部
            </button>
          ) : null}
        </div>
        {tasks.length === 0 ? (
          <div className="px-3 py-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/60 text-xs text-[var(--ink-tertiary)]">
            没有运行中的节点任务
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {tasks.slice(0, 5).map((r) => {
              const tl = taskLine(r.data)
              return (
                <button
                  key={r.data.id}
                  type="button"
                  onClick={() => onSelect({ kind: 'task', id: r.data.id })}
                  className="w-full text-left px-3 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40 transition-colors"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--accent)] font-medium">{tl.label}</span>
                    <span className="font-mono text-[var(--ink-tertiary)]">{r.data.agent || 'agent'}</span>
                  </div>
                  <div className="text-xs text-[var(--ink-primary)] truncate mt-0.5">{r.data.goal}</div>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div>
        <SectionLabel>在办事项 ({matters.length})</SectionLabel>
        {matters.length === 0 ? (
          <div className="px-3 py-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/60 text-xs text-[var(--ink-tertiary)]">
            暂无进行中的主线事项
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {matters.slice(0, 5).map((m) => (
              <button
                key={m.data.id}
                type="button"
                onClick={() => {
                  if (onOpenMatter) onOpenMatter(m.data.id)
                  else onSelect({ kind: 'matter', id: m.data.id })
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[var(--r-inset)] text-left text-xs hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="truncate text-[var(--ink-primary)]">{m.data.title || `事项 #${m.data.id}`}</span>
                <Icon name="chevron" size={12} className="text-[var(--ink-tertiary)]" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col gap-1.5 text-[11px] text-[var(--ink-tertiary)]">
        <div className="flex items-center justify-between"><span>命令面板</span><kbd className="ut-kbd">⌘K</kbd></div>
        <div className="flex items-center justify-between"><span>新建对话</span><kbd className="ut-kbd">⌘N</kbd></div>
        <div className="flex items-center justify-between"><span>折叠侧栏</span><kbd className="ut-kbd">⌘B</kbd></div>
        <div className="flex items-center justify-between"><span>右侧检查器</span><kbd className="ut-kbd">⌘\</kbd></div>
        <div className="flex items-center justify-between"><span>设置中心</span><kbd className="ut-kbd">⌘,</kbd></div>
      </div>
    </div>
  )
}
