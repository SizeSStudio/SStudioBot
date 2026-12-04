import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Approval, Input, Item, Run, Task, Thread } from '../../../../../protocol/api/entities.ts'
import type { Live, Rec, TimelineRow } from '../../../../shared/src/store/store.ts'
import { conn } from '../../conn/client.ts'
import { ApprovalCard } from '../../components/ApprovalCard.tsx'
import { TaskStatusCapsule } from '../../components/TaskStatusCapsule.tsx'
import { ToolActionsGroup } from '../../components/chat/ToolActionsGroup.tsx'
import { formatThinkingElapsed } from '../../lib/chat-ergonomics.ts'
import { BrandMark, Icon } from '../../lib/icons.tsx'
import { capsuleStage, displayExecutorHost, isLocalOnlyNodes } from '../../lib/task-capsule.ts'
import type { InspectorSelection, SettingsPane } from '../../lib/workbench.ts'
import { AssistantMessage, CopyButton, HtmlArtifactBar, LiveStreamBubble, UserMessage } from './ChatMessageItems.tsx'

const STARTERS = [
  '帮我整理今天最要紧的待办和等你点头的事项',
  '把这周我关心的几件事串成一条主线看看',
  '看看最近我身上反复出现的习气或耗神点',
]

type Segment =
  | { kind: 'row'; row: TimelineRow }
  | { kind: 'tools'; key: string; items: Item[] }
  | { kind: 'tasks'; key: string; rows: TimelineRow[] }

export function ChatTimeline({
  scrollRef,
  thread,
  rows,
  live,
  nodes,
  activeRun,
  latestFailedRun,
  lastOwnerText,
  nextBefore,
  paging,
  sticky,
  queuedCount = 0,
  missingModels,
  missingProfile,
  onStickyChange,
  onScrollToBottom,
  onLoadOlder,
  onSend,
  onSelect,
  onOpenSettings,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  thread: Thread | undefined
  rows: TimelineRow[]
  live: Live[]
  nodes: Rec<'node'>[]
  activeRun: Run | undefined
  latestFailedRun: Run | undefined
  lastOwnerText: string | null
  nextBefore: string | null | undefined
  paging: boolean
  sticky: boolean
  queuedCount?: number
  missingModels: boolean
  missingProfile: boolean
  onStickyChange: (sticky: boolean) => void
  onScrollToBottom: (smooth?: boolean) => void
  onLoadOlder: () => void
  onSend: (text: string) => void
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  const localOnly = useMemo(() => isLocalOnlyNodes(nodes.map((n) => n.data)), [nodes])

  // Track live ticking seconds while the model is thinking before the first stream token arrives.
  const isThinking = Boolean(activeRun && live.length === 0)
  const thinkingFallbackRef = useRef<{ runId: string | null; ts: number }>({ runId: null, ts: Date.now() })
  if (activeRun && thinkingFallbackRef.current.runId !== activeRun.id) {
    thinkingFallbackRef.current = { runId: activeRun.id, ts: Date.now() }
  }
  const [thinkingNowMs, setThinkingNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!isThinking) return
    setThinkingNowMs(Date.now())
    const timer = window.setInterval(() => setThinkingNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isThinking, activeRun?.id])
  const thinkingTiming = useMemo(
    () => (isThinking ? formatThinkingElapsed(activeRun, thinkingFallbackRef.current.ts, thinkingNowMs) : null),
    [isThinking, activeRun, thinkingNowMs],
  )

  // Group consecutive tool items into ToolActionsGroup and consecutive background tasks into a compact batch
  const segments = useMemo<Segment[]>(() => {
    const out: Segment[] = []
    let toolBuf: Item[] = []
    let taskBuf: TimelineRow[] = []
    const flushTools = () => {
      if (toolBuf.length > 0) {
        out.push({ kind: 'tools', key: `tools-${toolBuf[0]!.id}`, items: toolBuf })
        toolBuf = []
      }
    }
    const flushTasks = () => {
      if (taskBuf.length > 0) {
        out.push({ kind: 'tasks', key: `tasks-${taskBuf[0]!.id}`, rows: taskBuf })
        taskBuf = []
      }
    }
    for (const row of rows) {
      if (row.entity === 'item' && (row.rec.data as Item).kind === 'tool') {
        flushTasks()
        toolBuf.push(row.rec.data as Item)
      } else if (row.entity === 'task') {
        flushTools()
        taskBuf.push(row)
      } else {
        flushTools()
        flushTasks()
        out.push({ kind: 'row', row })
      }
    }
    flushTools()
    flushTasks()
    return out
  }, [rows])

  const bottomPadCls = queuedCount >= 2 ? 'pb-72' : queuedCount === 1 ? 'pb-56' : 'pb-40'
  const scrollPillBottomCls = queuedCount >= 2 ? 'bottom-[260px]' : queuedCount === 1 ? 'bottom-[198px]' : 'bottom-[126px]'

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget
          onStickyChange(el.scrollHeight - el.scrollTop - el.clientHeight < 90)
        }}
        className={`flex-1 overflow-y-auto px-5 pt-5 ${bottomPadCls}`}
      >
        <div className="mx-auto w-full max-w-[780px] flex flex-col">
          {nextBefore ? (
            <div className="flex justify-center mb-4">
              <button
                type="button"
                disabled={paging}
                onClick={onLoadOlder}
                className="ut-btn-ghost px-3 py-1 text-xs"
              >
                {paging ? '加载中…' : '加载更早消息'}
              </button>
            </div>
          ) : null}

          {rows.length === 0 && live.length === 0 ? (
            <div className="py-16 flex flex-col items-center text-center">
              <BrandMark size={38} />
              <h2 className="mt-4 text-[18px] font-semibold tracking-tight text-[var(--ink-primary)]">
                {thread?.title || '开始一段清净的对话'}
              </h2>
              <p className="mt-1.5 text-xs text-[var(--ink-secondary)] max-w-[420px] leading-relaxed">
                直接聊当下要办的事、让它把重活派给后台执行、或者回看这一段日子的脉络。输入 <code className="font-mono">/</code> 可呼出斜杠命令。
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2 max-w-[620px]">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSend(s)}
                    className="ut-card ut-card-hover px-3.5 py-2 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] text-left"
                  >
                    {s}
                  </button>
                ))}
              </div>
              {missingModels || missingProfile ? (
                <button
                  type="button"
                  data-testid="empty-init-shortcut"
                  onClick={() => onOpenSettings(missingModels ? 'models' : 'profile')}
                  className="mt-5 text-xs text-[var(--accent)] hover:underline underline-offset-4 inline-flex items-center gap-1"
                >
                  <span>{missingModels ? '先完成对话引擎与模型配置' : '补全个人资料与称呼'}</span>
                  <Icon name="chevron" size={12} />
                </button>
              ) : null}
            </div>
          ) : (
            segments.map((seg) => {
              if (seg.kind === 'tools') {
                return (
                  <div key={seg.key}>
                    <ToolActionsGroup
                      items={seg.items}
                      onExpandItem={(it, open) => {
                        if (open) void conn.expand(it.id)
                        else void conn.collapse(it.id)
                      }}
                    />
                    {seg.items.map((it) => (
                      <HtmlArtifactBar key={`html-${it.id}`} item={it} />
                    ))}
                  </div>
                )
              }
              if (seg.kind === 'tasks') {
                const renderCapsule = (r: TimelineRow, compact: boolean) => {
                  const t = r.rec.data as Task
                  const rawNodeName = t.node ? nodes.find((n) => n.data.id === t.node)?.data.name ?? t.node : undefined
                  const hostLabel = displayExecutorHost(t.node, rawNodeName, localOnly)
                  return (
                    <TaskStatusCapsule
                      key={`tk-${r.id}`}
                      task={t}
                      variant="inline"
                      compact={compact}
                      nodeName={hostLabel ?? undefined}
                      onInspect={() => onSelect({ kind: 'task', id: t.id })}
                    />
                  )
                }
                if (seg.rows.length === 1) {
                  return renderCapsule(seg.rows[0]!, false)
                }
                let runningCount = 0
                let waitingCount = 0
                let doneCount = 0
                for (const r of seg.rows) {
                  const st = capsuleStage(r.rec.data as Task).stage
                  if (st === 'running') runningCount++
                  else if (st === 'waiting_you') waitingCount++
                  else if (st === 'done') doneCount++
                }
                return (
                  <div key={seg.key} data-testid="chat-task-batch" className="my-2 flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 px-1 text-xs text-[var(--ink-tertiary)]">
                      <Icon name="tasks" size={12} className="text-[var(--accent)] shrink-0" />
                      <span>后台并行 · {seg.rows.length} 项任务</span>
                      {runningCount > 0 ? <span className="text-[var(--accent)] ut-num">{runningCount} 运行中</span> : null}
                      {waitingCount > 0 ? <span className="text-[var(--status-warn)] ut-num">{waitingCount} 等你点头</span> : null}
                      {doneCount > 0 ? <span className="text-[var(--status-ok)] ut-num">{doneCount} 已完成</span> : null}
                    </div>
                    {seg.rows.map((r) => renderCapsule(r, true))}
                  </div>
                )
              }
              const row = seg.row
              if (row.entity === 'input') {
                return <UserMessage key={`in-${row.id}`} input={row.rec.data as Input} />
              }
              if (row.entity === 'item') {
                const it = row.rec.data as Item
                if (it.kind === 'notice') {
                  const body = (it.body as { text?: string; approved_text?: string } | null) ?? null
                  const txt = body?.text ?? ''
                  const approvedText = typeof body?.approved_text === 'string' ? body.approved_text : ''
                  const isDeliveryFail = it.name === 'approval_delivery_failed'
                  const isRunErr = !isDeliveryFail && (it.status === 'error' || it.name === 'run_error')
                  const isErr = isDeliveryFail || isRunErr
                  return (
                    <div
                      key={`it-${row.id}`}
                      data-testid={isDeliveryFail ? 'delivery-failed-notice' : isRunErr ? 'run-error-notice' : undefined}
                      className={`my-2 px-3.5 py-2.5 rounded-[var(--r-inset)] text-xs leading-relaxed flex items-start justify-between gap-3 ${
                        isErr
                          ? 'bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-[var(--status-danger)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      <span className={`min-w-0 flex-1 break-words ${isDeliveryFail ? 'whitespace-pre-wrap select-text' : ''}`}>
                        {txt}
                      </span>
                      {isDeliveryFail && approvedText ? (
                        <CopyButton text={approvedText} label="复制原文" />
                      ) : isRunErr && lastOwnerText ? (
                        <button
                          type="button"
                          data-testid="retry-failed-run"
                          onClick={() => onSend(lastOwnerText)}
                          className="ut-btn-sec px-2.5 py-1 text-xs shrink-0 text-[var(--ink-primary)]"
                        >
                          重试
                        </button>
                      ) : null}
                    </div>
                  )
                }
                return <AssistantMessage key={`it-${row.id}`} item={it} />
              }
              if (row.entity === 'approval') {
                const a = row.rec.data as Approval
                return (
                  <div key={`ap-${row.id}`} className="my-2.5">
                    <ApprovalCard
                      approval={a}
                      compact
                      onInspect={() => onSelect({ kind: 'approval', id: a.id })}
                    />
                  </div>
                )
              }
              return null
            })
          )}

          {live.map((l) => (
            <LiveStreamBubble key={`${l.run}:${l.item}`} text={l.text} />
          ))}

          {activeRun && live.length === 0 ? (
            <div data-testid="run-thinking" className="py-2.5 flex items-center gap-1.5 text-xs text-[var(--ink-tertiary)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse shrink-0" />
              <span>正在思考</span>
              {thinkingTiming ? (
                <span
                  data-testid="run-thinking-elapsed"
                  className={`font-mono ut-num ${thinkingTiming.slow ? 'text-[var(--status-warn)]' : ''}`}
                >
                  · {thinkingTiming.elapsed}
                </span>
              ) : null}
              {activeRun.model ? (
                <span className="font-mono text-[11.5px] opacity-70 truncate max-w-[220px]">
                  · {activeRun.model}
                </span>
              ) : null}
            </div>
          ) : null}

          {latestFailedRun ? (
            <div
              data-testid="run-failed-banner"
              className="my-2.5 p-3.5 rounded-[var(--r-card)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)] flex flex-col gap-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium">这一轮回复未能完成</div>
                  <div className="mt-1 font-mono text-xs opacity-90 break-words">
                    {latestFailedRun.error || '主节点运行出错（未返回错误详情）'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {lastOwnerText ? (
                    <button
                      type="button"
                      data-testid="retry-failed-banner"
                      onClick={() => onSend(lastOwnerText)}
                      className="ut-btn-primary px-2.5 py-1 text-xs font-medium"
                    >
                      重试
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onOpenSettings('models')}
                    className="ut-btn-sec px-2.5 py-1 text-xs text-[var(--ink-primary)]"
                  >
                    检查模型配置
                  </button>
                </div>
              </div>
              {latestFailedRun.error && /not configured|models\.yaml|endpoint|tier/i.test(latestFailedRun.error) ? (
                <div className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                  提示：请确认 <code className="font-mono">{latestFailedRun.tier || 'chat'}</code> 档位已绑定有效端点与模型；若主节点版本偏旧，可在「设置 → 设备、节点与配对」一键升级或重启主节点。
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Pill */}
      {!sticky ? (
        <div className={`absolute ${scrollPillBottomCls} left-1/2 -translate-x-1/2 z-10`}>
          <button
            type="button"
            onClick={() => onScrollToBottom(true)}
            className="ut-card px-3 py-1.5 rounded-full text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 shadow-[var(--shadow-md)] hover:border-[var(--accent)]/40"
          >
            <Icon name="arrowDown" size={13} />
            <span>回到底部</span>
          </button>
        </div>
      ) : null}
    </>
  )
}
