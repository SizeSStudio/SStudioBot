import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ProposalDecideRes, ProposalRes } from '../../../../protocol/api/itself.ts'
import type { EventsRes, MatterRes } from '../../../../protocol/api/ledgers.ts'
import { actions, conn, store, w5 } from '../../../app/src/conn/client.ts'
import { pullBlob } from '../../../app/src/html/pull.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { classifyLink } from '../../../app/src/render/links.ts'
import { parseMarkdown } from '../../../app/src/render/md.ts'
import { useEntity, useList, useTimeline } from '../../../app/src/store/hooks.ts'
import { decodeText, DIFF_MAX, shaOf, splitDiff } from '../../../app/src/task/diff.ts'
import { can, isEnded, steerHint, steerOutcome, taskLine } from '../../../app/src/task/status.ts'
import { describe } from '../../../app/src/w5/describe.ts'
import { disputeOf, sideLabel } from '../../../app/src/w5/disagree.ts'
import { proposalStatus } from '../../../app/src/w5/labels.ts'
import { ApprovalCard } from '../components/ApprovalCard.tsx'
import { TraceInspector } from '../components/ActionTracePanel.tsx'
import { refToInspectorSelection } from '../components/DisagreementsSection.tsx'
import { MatterTimeline } from '../components/MatterTimeline.tsx'
import { Icon } from '../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../lib/runtime.tsx'
import { useHubGet, type InspectorSelection, type NavTab, type OpenSettingsHandler } from '../lib/workbench.ts'
import { DiffView } from '../render/DiffView.tsx'
import { Markdown } from '../render/Markdown.tsx'
import { useLinkGate } from './LinkGate.tsx'

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-medium text-[var(--ink-tertiary)] tracking-wide uppercase mb-1.5">{children}</div>
}

function TaskInspector({ id, onSelect }: { id: string; onSelect: (sel: InspectorSelection) => void }) {
  const askLink = useLinkGate()
  const rec = useEntity(store, 'task', id)
  const task = rec?.data
  const nodes = useList(store, 'node')
  const nodeName = task?.node ? nodes.find((n) => n.data.id === task.node)?.data.name ?? task.node : undefined
  const { rows } = useTimeline(store, task ? `task:${task.id}` : undefined)
  const { busy, refusal } = useTarget(`task:${id}`)

  const [steerText, setSteerText] = useState('')
  const [steerNote, setSteerNote] = useState<string | null>(null)
  const [diffText, setDiffText] = useState<string | null>(null)
  const [loadingDiff, setLoadingDiff] = useState(false)
  const [diffErr, setDiffErr] = useState<string | null>(null)

  const diffSha = shaOf(task?.diff_blob?.ref)
  useEffect(() => {
    setDiffText(null)
    setDiffErr(null)
    if (!diffSha) return
    let active = true
    setLoadingDiff(true)
    void pullBlob(diffSha, DIFF_MAX, { request: (m, p, o) => conn.request(m, p, o) }).then((r) => {
      if (!active) return
      setLoadingDiff(false)
      if (r.ok) setDiffText(decodeText(r.bytes))
      else setDiffErr(r.error)
    })
    return () => { active = false }
  }, [diffSha])

  const parsedDiff = useMemo(() => (diffText ? splitDiff(diffText) : null), [diffText])

  if (!task) return <div className="p-4 text-xs text-[var(--ink-tertiary)]">未找到任务 #{id}</div>

  const line = taskLine(task, nodeName)
  const perms = can(task)

  const sendSteer = async () => {
    const t = steerText.trim()
    if (!t || task.status === 'cancelled') return
    setSteerText('')
    const r = await actions.steerTask(task.id, t)
    if (r.ok) setSteerNote(steerOutcome(r.body as { applied?: unknown; queued?: unknown }))
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 mb-1.5">
          <span className="px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">
            {line.label}
          </span>
          {task.agent ? <span className="font-mono text-[11px] text-[var(--ink-tertiary)]">{task.agent}</span> : null}
          {nodeName ? <span className="text-[11px] text-[var(--ink-tertiary)]">@{nodeName}</span> : null}
        </div>
        <h3 className="text-[14px] font-semibold leading-snug text-[var(--ink-primary)] break-words">{task.goal}</h3>
        {line.detail ? <p className="text-xs text-[var(--ink-secondary)] mt-1 leading-relaxed">{line.detail}</p> : null}
        {task.repo ? <div className="mt-1.5 font-mono text-[11px] text-[var(--ink-tertiary)] truncate">{task.repo}</div> : null}
        {task.queued_steers && task.queued_steers > 0 ? (
          <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[11px] text-[var(--accent)]">
            <span>已排队 {task.queued_steers} 条插话</span>
          </div>
        ) : null}
      </div>

      {/* Waiting Approval Jump */}
      {task.waiting_approval ? (
        <div
          data-testid="task-waiting-approval"
          className="p-3 rounded-[var(--r-inset)] border border-[var(--status-warn)]/35 bg-[var(--status-pending-bg)] flex items-center justify-between gap-2 text-xs"
        >
          <div className="min-w-0">
            <div className="font-medium text-[var(--status-warn)]">任务正在等你点头</div>
            <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5">审批 #{task.waiting_approval}</div>
          </div>
          <button
            type="button"
            onClick={() => onSelect({ kind: 'approval', id: task.waiting_approval! })}
            className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium shrink-0"
          >
            立即处理
          </button>
        </div>
      ) : null}

      {/* Controls */}
      <div className="flex flex-wrap gap-1.5">
        {perms.stop ? (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void actions.stopTask(task.id)}
            className="ut-btn-ghost px-2.5 py-1 text-xs"
          >
            暂停这一轮
          </button>
        ) : null}
        {perms.cancel ? (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void actions.cancelTask(task.id)}
            className="ut-btn-ghost px-2.5 py-1 text-xs text-[var(--status-danger)]"
          >
            取消任务
          </button>
        ) : null}
      </div>
      <RefusalBanner op={refusal} />

      {/* Steer */}
      {task.status !== 'cancelled' ? (
        <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-2.5">
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1.5">{steerHint(task)}</div>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={steerText}
              onChange={(e) => setSteerText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void sendSteer()
              }}
              placeholder={isEnded(task) ? '接着这个 session 再说一句…' : '给执行中的任务插一句…'}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              disabled={!steerText.trim()}
              onClick={() => void sendSteer()}
              className="ut-btn-primary px-2.5 py-1.5 text-xs font-medium shrink-0"
            >
              发送
            </button>
          </div>
          {steerNote ? <div className="mt-1.5 text-[11px] text-[var(--accent)]">{steerNote}</div> : null}
        </div>
      ) : null}

      {/* Pull Requests & CI */}
      {task.prs?.length ? (
        <div data-testid="task-prs">
          <SectionLabel>关联 Pull Request ({task.prs.length})</SectionLabel>
          <div className="flex flex-col gap-1.5">
            {task.prs.map((pr) => {
              const ciTone =
                pr.ci === 'green'
                  ? 'bg-[var(--status-online-bg)] text-[var(--status-ok)]'
                  : pr.ci === 'red'
                    ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)]'
              return (
                <div
                  key={pr.id}
                  className="p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-medium text-[var(--ink-primary)]">
                        {pr.number ? `#${pr.number}` : 'PR'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[10.5px] text-[var(--ink-secondary)]">
                        {pr.state}
                      </span>
                      {pr.ci && pr.ci !== 'none' ? (
                        <span className={`px-1.5 py-0.5 rounded-[var(--r-micro)] text-[10.5px] font-mono ${ciTone}`}>
                          CI:{pr.ci}{pr.red_streak > 1 ? ` ×${pr.red_streak}` : ''}
                        </span>
                      ) : null}
                    </div>
                    {pr.branch ? (
                      <div className="font-mono text-[11px] text-[var(--ink-tertiary)] truncate mt-0.5">{pr.branch}</div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => askLink(classifyLink(pr.url), pr.number ? `PR #${pr.number}` : pr.url)}
                    className="ut-btn-sec px-2 py-1 text-[11px] inline-flex items-center gap-1 shrink-0"
                  >
                    <Icon name="external" size={11} />
                    <span>打开</span>
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

      {/* Sessions */}
      {task.sessions?.length ? (
        <div data-testid="task-sessions">
          <SectionLabel>执行会话 ({task.sessions.length})</SectionLabel>
          <div className="flex flex-col gap-1.5">
            {task.sessions.map((s, idx) => (
              <div
                key={`${s.session_ref}-${idx}`}
                className="px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-medium text-[var(--ink-primary)] truncate">
                    {s.agent}@{s.node}
                  </span>
                  <span className="text-[10.5px] font-mono text-[var(--ink-tertiary)] shrink-0">
                    {s.proc} · {fmtTime(s.opened_at)}
                  </span>
                </div>
                {s.workdir ? (
                  <div className="font-mono text-[10.5px] text-[var(--ink-tertiary)] truncate mt-0.5">{s.workdir}</div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Worktrees cleanup */}
      {task.worktrees?.some((w) => w.state === 'cleanable') ? (
        <div>
          <SectionLabel>可清理工作树</SectionLabel>
          <div className="flex flex-col gap-1.5">
            {task.worktrees
              .filter((w) => w.state === 'cleanable')
              .map((w) => (
                <div key={w.path} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
                  <span className="font-mono truncate">{w.branch}</span>
                  <button
                    type="button"
                    onClick={() => void actions.cleanupWorktree(w.node, w.path)}
                    className="ut-btn-ghost px-2 py-0.5 text-[11px] shrink-0"
                  >
                    清理目录
                  </button>
                </div>
              ))}
          </div>
        </div>
      ) : null}

      {/* Diff */}
      {task.diff_blob || parsedDiff ? (
        <div>
          <SectionLabel>代码改动</SectionLabel>
          {loadingDiff ? (
            <div className="text-xs text-[var(--ink-tertiary)] py-2">正在拉取差异…</div>
          ) : diffErr ? (
            <div className="text-xs text-[var(--status-danger)] py-2">{diffErr}</div>
          ) : parsedDiff ? (
            <DiffView diff={parsedDiff} />
          ) : null}
        </div>
      ) : null}

      {/* Recent Steps */}
      <div>
        <SectionLabel>执行记录 ({rows.length})</SectionLabel>
        {rows.length === 0 ? (
          <div className="text-xs text-[var(--ink-tertiary)]">暂无步骤记录</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {rows.slice(-15).map((r) => {
              const d = r.rec.data as Record<string, unknown>
              const label =
                r.entity === 'input'
                  ? String(d.text ?? '')
                  : r.entity === 'item'
                    ? `${String(d.name ?? d.kind ?? '步骤')} · ${String(d.status ?? '')}`
                    : `${r.entity} #${r.id}`
              return (
                <div key={`${r.entity}-${r.id}`} className="px-2.5 py-1.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/60 text-xs text-[var(--ink-secondary)] break-words">
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ink-tertiary)] mb-0.5">
                    <span className="font-mono">{r.entity}</span>
                    <span className="ut-num">{fmtTime(r.ts)}</span>
                  </div>
                  <div className="line-clamp-3">{label}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function MatterInspector({ id, onSelect, onSelectThread }: { id: string; onSelect: (sel: InspectorSelection) => void; onSelectThread: (tid: string) => void }) {
  const storeRec = useEntity(store, 'matter', id)
  const { data, loading, reload } = useHubGet<MatterRes>(`/api/v1/matters/${encodeURIComponent(id)}`)
  const matter = data?.matter ?? storeRec?.data
  const { busy, refusal } = useTarget(`matter:${id}`)

  if (!matter && loading) return <div className="p-4 text-xs text-[var(--ink-tertiary)]">加载事项中…</div>
  if (!matter) return <div className="p-4 text-xs text-[var(--ink-tertiary)]">未找到事项 #{id}</div>

  const changeStatus = async (status: string) => {
    const r = await w5.regroup(matter.id, { op: 'status', status })
    if (r.ok) reload()
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 mb-1">
          <span className="px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">
            {matter.status}
          </span>
          {matter.domain ? <span className="text-[11px] text-[var(--ink-tertiary)]">{matter.domain}</span> : null}
        </div>
        <h3 className="text-[15px] font-semibold text-[var(--ink-primary)] leading-snug">
          {matter.title || `事项 #${matter.id}`}
        </h3>
        {matter.close_condition ? (
          <p className="mt-1.5 text-xs text-[var(--ink-secondary)] leading-relaxed">完成标准：{matter.close_condition}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {matter.status !== 'done' ? (
          <button type="button" disabled={Boolean(busy)} onClick={() => void changeStatus('done')} className="ut-btn-primary px-2.5 py-1 text-xs font-medium">
            标记办完
          </button>
        ) : null}
        {matter.status !== 'paused' && matter.status !== 'done' ? (
          <button type="button" disabled={Boolean(busy)} onClick={() => void changeStatus('paused')} className="ut-btn-ghost px-2.5 py-1 text-xs">
            先放一放
          </button>
        ) : null}
        {matter.status === 'paused' || matter.status === 'done' ? (
          <button type="button" disabled={Boolean(busy)} onClick={() => void changeStatus('active')} className="ut-btn-ghost px-2.5 py-1 text-xs">
            重新激活
          </button>
        ) : null}
      </div>
      <RefusalBanner op={refusal} />

      <div>
        <SectionLabel>全貌时间线</SectionLabel>
        <MatterTimeline matterId={String(matter.id)} onSelect={onSelect} onSelectThread={onSelectThread} />
      </div>

      {data?.thread_ids?.length ? (
        <div>
          <SectionLabel>关联对话</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {data.thread_ids.map((tid) => (
              <button
                key={tid}
                type="button"
                onClick={() => onSelectThread(tid)}
                className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1"
              >
                <Icon name="chat" size={12} />
                <span>打开对话 {tid.slice(0, 6)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {data?.events?.length ? (
        <div>
          <SectionLabel>相关事件 ({data.events.length})</SectionLabel>
          <div className="flex flex-col gap-1.5">
            {data.events.slice(0, 12).map((ev) => (
              <div key={ev.id} className="p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-medium text-[var(--ink-secondary)]">{ev.actor || ev.source}</span>
                  <span className="text-[10px] text-[var(--ink-tertiary)] ut-num">{fmtTime(ev.ts)}</span>
                </div>
                <div className="text-[var(--ink-primary)] leading-relaxed">{ev.summary}</div>
                {ev.state === 'open' ? (
                  <div className="mt-1.5 flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void w5.patchEvent(ev.id, { state: 'done' }).then(() => reload())}
                      className="text-[11px] text-[var(--accent)] hover:underline"
                    >
                      标已处理
                    </button>
                    <button
                      type="button"
                      onClick={() => void w5.patchEvent(ev.id, { state: 'seen' }).then(() => reload())}
                      className="text-[11px] text-[var(--ink-tertiary)] hover:underline"
                    >
                      标已看
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {data?.ops?.filter((o) => o.undoable).length ? (
        <div>
          <SectionLabel>最近整理（可撤销）</SectionLabel>
          <div className="flex flex-col gap-1.5">
            {data.ops
              .filter((o) => o.undoable)
              .slice(0, 5)
              .map((op) => (
                <div key={op.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs">
                  <span className="truncate text-[var(--ink-secondary)]">{op.summary || op.kind}</span>
                  <button
                    type="button"
                    onClick={() => void w5.undoMatterOp(op.id).then(() => reload())}
                    className="text-[11px] text-[var(--accent)] hover:underline shrink-0"
                  >
                    撤销
                  </button>
                </div>
              ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function ReflectInspector({ kind, id, onSelect }: { kind: 'crosscheck' | 'reading' | 'outlook' | 'review'; id: string; onSelect: (sel: InspectorSelection) => void }) {
  const cc = useEntity(store, 'crosscheck', kind === 'crosscheck' ? id : undefined)?.data
  const rd = useEntity(store, 'reading', kind === 'reading' ? id : undefined)?.data
  const ol = useEntity(store, 'outlook', kind === 'outlook' ? id : undefined)?.data
  const rv = useEntity(store, 'review', kind === 'review' ? id : undefined)?.data

  const [feeling, setFeeling] = useState<'resonant' | 'neutral' | 'not_yet'>('resonant')
  const [note, setNote] = useState('')
  const { busy, refusal } = useTarget(`${kind}:${id}`)

  const submitFeeling = async () => {
    if (kind === 'crosscheck' && cc) {
      const r = await w5.reviseCrosscheck(cc.id, { feeling, ...(note.trim() ? { text: note.trim() } : {}) })
      if (r.ok) setNote('')
    } else if (kind === 'reading' && rd) {
      if (!note.trim()) return
      const r = await w5.reviseReading(rd.id, { text: note.trim(), feeling })
      if (r.ok) setNote('')
    } else if (kind === 'outlook' && ol) {
      if (!note.trim()) return
      const r = await w5.reviseOutlook(ol.id, { text: note.trim(), feeling })
      if (r.ok) setNote('')
    }
  }

  const mdTree = useMemo(() => {
    if (rd?.reading) return parseMarkdown(rd.reading)
    if (rv?.agent_notes) return parseMarkdown(rv.agent_notes)
    return null
  }, [rd?.reading, rv?.agent_notes])

  if (kind === 'crosscheck' && cc) {
    return (
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">多视角互参 · {fmtTime(cc.ts)}</div>
          <h3 className="text-[15px] font-semibold leading-snug">{cc.question || `互参 #${cc.id}`}</h3>
        </div>
        {cc.agreements ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-ok)]/8 border border-[var(--status-ok)]/20">
            <SectionLabel>共识处</SectionLabel>
            <div className="text-xs leading-relaxed whitespace-pre-wrap">{cc.agreements}</div>
          </div>
        ) : null}
        {cc.divergences ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-warn)]/8 border border-[var(--status-warn)]/20">
            <SectionLabel>分歧点</SectionLabel>
            <div className="text-xs leading-relaxed whitespace-pre-wrap">{cc.divergences}</div>
          </div>
        ) : null}
        {cc.blind_spots ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            <SectionLabel>盲区提醒</SectionLabel>
            <div className="text-xs leading-relaxed whitespace-pre-wrap">{cc.blind_spots}</div>
          </div>
        ) : null}
        {cc.suggestion ? (
          <div>
            <SectionLabel>当下建议</SectionLabel>
            <div className="text-xs leading-relaxed text-[var(--ink-primary)] whitespace-pre-wrap">{cc.suggestion}</div>
          </div>
        ) : null}
        {cc.disputes.length ? (
          <div data-testid="inspector-crosscheck-disputes">
            <SectionLabel>待取信分歧 ({cc.disputes.length})</SectionLabel>
            <div className="flex flex-col gap-2">
              {cc.disputes.map((raw, i) => {
                const d = disputeOf(raw)
                if (!d) {
                  return (
                    <div key={i} className="p-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]">
                      {describe(raw, 4).map((l, k) => <div key={k} className="break-words">{l}</div>)}
                    </div>
                  )
                }
                const renderSide = (tag: string, s: typeof d.a) => {
                  if (!s) return <div className="text-[11.5px] text-[var(--ink-tertiary)]">{tag}：（未注明出处）</div>
                  const sel = refToInspectorSelection(s.ref)
                  const lbl = sideLabel(s)
                  return (
                    <div className="text-[11.5px] text-[var(--ink-primary)]">
                      <span className="text-[var(--ink-secondary)] font-medium">{tag}：</span>
                      {sel ? (
                        <button type="button" onClick={() => onSelect(sel)} className="font-mono text-[11px] text-[var(--accent)] hover:underline break-all text-left">
                          {lbl}
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] break-all">{lbl}</span>
                      )}
                    </div>
                  )
                }
                return (
                  <div key={i} className="p-2.5 rounded-[var(--r-inset)] bg-[var(--status-warn)]/8 border border-[var(--status-warn)]/25 flex flex-col gap-1">
                    {renderSide('一方', d.a)}
                    {renderSide('另一方', d.b)}
                    {d.note ? <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed break-words pt-0.5">{d.note}</div> : null}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}
        {cc.sources.length ? (
          <div>
            <SectionLabel>参考槽位</SectionLabel>
            <div className="flex flex-wrap gap-1.5">
              {cc.sources.map((s) => (
                <span key={s.slot} className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[11px] text-[var(--ink-secondary)]">
                  {s.slot} ({s.refs.length})
                </span>
              ))}
            </div>
          </div>
        ) : null}
        <RevisitBox feeling={feeling} setFeeling={setFeeling} note={note} setNote={setNote} busy={Boolean(busy)} onSubmit={() => void submitFeeling()} allowEmptyNote />
        <RefusalBanner op={refusal} />
      </div>
    )
  }

  if (kind === 'reading' && rd) {
    return (
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">
            {rd.lens_name || rd.lens} · {rd.period || fmtTime(rd.ts)}
          </div>
          <h3 className="text-[15px] font-semibold leading-snug">{rd.question || '冻结读盘记录'}</h3>
        </div>
        {mdTree ? <Markdown tree={mdTree} /> : <div className="text-xs text-[var(--ink-tertiary)]">暂无正文</div>}
        {rd.claims.length ? (
          <div>
            <SectionLabel>待回验观察点 ({rd.claims.length})</SectionLabel>
            <div className="flex flex-col gap-1.5">
              {rd.claims.map((c, i) => (
                <div key={i} className="p-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs leading-relaxed">
                  <div>{c.claim}</div>
                  {c.revisit_at ? <div className="text-[10px] text-[var(--ink-tertiary)] mt-1">回看日：{c.revisit_at}</div> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <RevisitBox feeling={feeling} setFeeling={setFeeling} note={note} setNote={setNote} busy={Boolean(busy)} onSubmit={() => void submitFeeling()} />
        <RefusalBanner op={refusal} />
      </div>
    )
  }

  if (kind === 'outlook' && ol) {
    return (
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">冻结前瞻 · {ol.period}</div>
          <p className="text-[14px] leading-relaxed font-medium text-[var(--ink-primary)] whitespace-pre-wrap">{ol.text}</p>
        </div>
        {ol.look_for ? (
          <div className="p-2.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]">
            留意信号：{ol.look_for}
          </div>
        ) : null}
        {ol.revisits.length ? (
          <div>
            <SectionLabel>事后回看 ({ol.revisits.length})</SectionLabel>
            <div className="flex flex-col gap-1.5">
              {ol.revisits.map((r) => (
                <div key={r.id} className="p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
                  {r.text}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <RevisitBox feeling={feeling} setFeeling={setFeeling} note={note} setNote={setNote} busy={Boolean(busy)} onSubmit={() => void submitFeeling()} />
        <RefusalBanner op={refusal} />
      </div>
    )
  }

  if (kind === 'review' && rv) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">复盘 · {rv.kind} · {rv.period}</div>
          {rv.facts ? <p className="text-xs leading-relaxed text-[var(--ink-secondary)] whitespace-pre-wrap">{rv.facts}</p> : null}
        </div>
        {mdTree ? <Markdown tree={mdTree} /> : null}
      </div>
    )
  }

  return <div className="p-4 text-xs text-[var(--ink-tertiary)]">记录已更新或不存在</div>
}

function RevisitBox({
  feeling,
  setFeeling,
  note,
  setNote,
  busy,
  onSubmit,
  allowEmptyNote = false,
}: {
  feeling: 'resonant' | 'neutral' | 'not_yet'
  setFeeling: (f: 'resonant' | 'neutral' | 'not_yet') => void
  note: string
  setNote: (s: string) => void
  busy: boolean
  onSubmit: () => void
  allowEmptyNote?: boolean
}) {
  const opts: { id: 'resonant' | 'neutral' | 'not_yet'; label: string }[] = [
    { id: 'resonant', label: '对上了' },
    { id: 'neutral', label: '一般' },
    { id: 'not_yet', label: '还没应验' },
  ]
  return (
    <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
      <SectionLabel>记一句事后感受</SectionLabel>
      <div className="flex gap-1.5">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setFeeling(o.id)}
            className={`px-2.5 py-1 rounded-[var(--r-inset)] border text-xs transition-colors ${
              feeling === o.id
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) onSubmit()
          }}
          placeholder="用自己的话记一句实际发生了什么…"
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
        />
        <button
          type="button"
          disabled={busy || (!allowEmptyNote && !note.trim())}
          onClick={onSubmit}
          className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
        >
          记录
        </button>
      </div>
    </div>
  )
}

function SelfItemInspector({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const item = useEntity(store, 'self_item', id)?.data
  const { busy, refusal } = useTarget(`self_item:${id}`)
  const [note, setNote] = useState(item?.note ?? '')

  useEffect(() => {
    setNote(item?.note ?? '')
  }, [item?.id, item?.note])

  if (!item) return <div className="p-4 text-xs text-[var(--ink-tertiary)]">记录已移除</div>
  const isOptimistic = item.id.startsWith('op:')

  const saveNote = async () => {
    if (isOptimistic) return
    await w5.patchSelfItem(item.id, { note: note.trim() || null })
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-1.5 mb-1.5">
          <span className="px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">
            {item.kind === 'habit' ? '习气' : '节律'}
          </span>
          {item.side ? (
            <span className="px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
              {item.side === 'drain' ? '耗神' : '养神'}
            </span>
          ) : null}
          <span className="text-[11px] text-[var(--ink-tertiary)] ml-auto">{item.status}</span>
        </div>
        <h3 className="text-[15px] font-semibold leading-snug text-[var(--ink-primary)]">{item.text}</h3>
      </div>

      {/* State actions */}
      {!isOptimistic ? (
        <div className="flex flex-wrap gap-1.5">
          {item.status === 'candidate' ? (
            <button type="button" disabled={Boolean(busy)} onClick={() => void w5.markSelfItem(item.id, { status: 'endorsed' })} className="ut-btn-primary px-2.5 py-1 text-xs font-medium">
              认下来（愿改）
            </button>
          ) : null}
          {item.status === 'endorsed' ? (
            <button type="button" disabled={Boolean(busy)} onClick={() => void w5.markSelfItem(item.id, { status: 'seeing_off' })} className="ut-btn-primary px-2.5 py-1 text-xs font-medium">
              送一程
            </button>
          ) : null}
          {item.status === 'seeing_off' || item.status === 'faded' ? (
            <button type="button" disabled={Boolean(busy)} onClick={() => void w5.markSelfItem(item.id, { status: 'let_go' })} className="ut-btn-primary px-2.5 py-1 text-xs font-medium">
              已放下
            </button>
          ) : null}
          {item.status !== 'dropped' ? (
            <button type="button" disabled={Boolean(busy)} onClick={() => void w5.markSelfItem(item.id, { status: 'dropped' })} className="ut-btn-ghost px-2.5 py-1 text-xs">
              不是这样
            </button>
          ) : null}
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void w5.deleteSelfItem(item.id).then((r) => { if (r.ok) onDeleted() })}
            className="ut-btn-ghost px-2.5 py-1 text-xs text-[var(--status-danger)] ml-auto"
          >
            删除
          </button>
        </div>
      ) : null}
      <RefusalBanner op={refusal} />

      {/* Personal Note */}
      <div>
        <SectionLabel>我的备注</SectionLabel>
        <div className="flex gap-1.5">
          <input
            type="text"
            disabled={isOptimistic}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void saveNote()
            }}
            placeholder="补充一点觉察或触发场景…"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
          />
          <button type="button" disabled={isOptimistic || Boolean(busy)} onClick={() => void saveNote()} className="ut-btn-ghost px-2.5 py-1.5 text-xs shrink-0">
            保存
          </button>
        </div>
      </div>

      {/* Evidence */}
      <div>
        <SectionLabel>出处证据 ({item.evidence.length})</SectionLabel>
        {item.evidence.length === 0 ? (
          <div className="text-xs text-[var(--ink-tertiary)]">{item.owner_said ? '由你亲自记录' : '暂无关联证据'}</div>
        ) : (
          <div className="flex flex-col gap-1">
            {item.evidence.map((ev, i) => (
              <div key={i} className="px-2.5 py-1.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] font-mono text-[11px] text-[var(--ink-secondary)] break-all">
                {ev}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const EVENT_LEVEL_ZH: Record<string, string> = {
  fyi: '知道就行',
  watch: '要盯',
  reply: '要你回',
  decide: '要你拍板',
}

const EVENT_STATE_ZH: Record<string, string> = {
  open: '待收口',
  seen: '已阅',
  done: '已办',
  dropped: '已忽略',
}

function EventInspector({
  id,
  onSelect,
  onOpenMatter,
}: {
  id: string
  onSelect: (sel: InspectorSelection) => void
  onOpenMatter?: (matterId: string) => void
}) {
  const askLink = useLinkGate()
  const stored = useEntity(store, 'event', id)?.data
  const { data: fetched, loading, reload } = useHubGet<EventsRes>(stored ? null : '/api/v1/events')
  useEffect(() => {
    if (fetched?.events) {
      for (const ev of fetched.events) store.current('event', ev, fetched.seq)
    }
  }, [fetched])
  const ev = stored ?? fetched?.events.find((e) => e.id === id) ?? null
  const { busy, refusal } = useTarget(`event:${id}`)

  if (!ev && loading) return <div className="p-4 text-xs text-[var(--ink-tertiary)]">加载事件详情…</div>
  if (!ev) return <div className="p-4 text-xs text-[var(--ink-tertiary)]">未找到事件 #{id}</div>

  const mark = async (state: 'done' | 'seen') => {
    const r = await w5.patchEvent(ev.id, { state })
    if (r.ok) reload()
  }

  return (
    <div data-testid="inspector-event" className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-1.5 flex-wrap mb-1.5 text-[11px]">
          <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] font-mono text-[var(--ink-secondary)]">
            {ev.source}
          </span>
          <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
            {EVENT_LEVEL_ZH[ev.level] ?? ev.level}
          </span>
          <span className="text-[var(--ink-tertiary)]">{EVENT_STATE_ZH[ev.state] ?? ev.state}</span>
          <span className="ml-auto text-[var(--ink-tertiary)] ut-num">{fmtTime(ev.ts)}</span>
        </div>
        {ev.actor || ev.place ? (
          <div className="text-xs text-[var(--ink-secondary)] mb-1.5 break-words">
            {ev.actor ? <span className="font-medium text-[var(--ink-primary)]">{ev.actor}</span> : null}
            {ev.actor && ev.place ? <span className="mx-1 text-[var(--ink-tertiary)]">@</span> : null}
            {ev.place ? <span>{ev.place}</span> : null}
          </div>
        ) : null}
        <p className="text-[13.5px] leading-relaxed text-[var(--ink-primary)] whitespace-pre-wrap break-words">
          {ev.summary}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {ev.matter_id != null ? (
          <button
            type="button"
            onClick={() => {
              if (onOpenMatter) onOpenMatter(String(ev.matter_id))
              else onSelect({ kind: 'matter', id: String(ev.matter_id) })
            }}
            className="ut-btn-ghost px-2.5 py-1 text-xs text-[var(--accent)]"
          >
            打开所属事项 #{ev.matter_id}
          </button>
        ) : null}
        {ev.link ? (
          <button
            type="button"
            onClick={() => askLink(classifyLink(ev.link!), ev.actor ? `${ev.source} · ${ev.actor}` : ev.source)}
            className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1"
          >
            <Icon name="external" size={11} />
            <span>查看原消息</span>
          </button>
        ) : null}
      </div>

      {ev.state === 'open' ? (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void mark('done')}
            className="ut-btn-primary px-3 py-1 text-xs font-medium"
          >
            标已办
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void mark('seen')}
            className="ut-btn-ghost px-3 py-1 text-xs"
          >
            标已看
          </button>
        </div>
      ) : null}
      <RefusalBanner op={refusal} />
    </div>
  )
}

function DefaultFocusSummary({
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

function ProposalInspector({ id }: { id: string }) {
  const stored = useEntity(store, 'proposal', id)?.data
  const { data: fetched } = useHubGet(
    stored ? null : `/api/v1/proposals/${encodeURIComponent(id)}`,
    undefined,
    (body) => ProposalRes.parse(body),
  )
  useEffect(() => {
    if (fetched?.proposal) store.current('proposal', fetched.proposal, fetched.seq)
  }, [fetched])
  const p = stored ?? fetched?.proposal ?? null
  const [note, setNote] = useState('')
  const { busy, refusal } = useTarget(`proposal:${id}`)

  if (!p) return <div className="text-xs text-[var(--ink-tertiary)]">正在加载提案…</div>

  const canDecide = p.status === 'proposed' || p.status === 'held'
  const decide = async (action: 'approve' | 'reject') => {
    const r = await w5.decideProposal(p.id, { action, ...(note.trim() ? { note: note.trim() } : {}) })
    const parsed = r.ok ? ProposalDecideRes.safeParse(r.body) : null
    if (parsed?.success) store.current('proposal', parsed.data.proposal)
    if (r.ok) setNote('')
  }

  return (
    <div data-testid="inspector-proposal" className="flex flex-col gap-3.5">
      <div>
        <div className="text-[11px] text-[var(--ink-tertiary)] mb-1">
          {[ `${p.tier} 级`, proposalStatus(p.status), p.ts ? fmtTime(p.ts) : null ].filter(Boolean).join(' · ')}
        </div>
        <h3 className="text-[15px] font-semibold leading-snug break-words">{p.problem || p.target}</h3>
        <div className="text-[11px] font-mono text-[var(--ink-tertiary)] mt-1 break-all">{p.target}</div>
      </div>
      {p.held ? (
        <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-warn)]/8 border border-[var(--status-warn)]/25 flex flex-col gap-2">
          <SectionLabel>挂起原因：我说的和我做的不一样</SectionLabel>
          <div className="flex flex-col gap-1 text-xs">
            <div className="text-[11px] font-medium text-[var(--ink-secondary)]">我说（{p.held.said.length}）</div>
            {p.held.said.map((s, i) => <div key={`s${i}`} className="leading-relaxed break-words">· {s}</div>)}
          </div>
          <div className="flex flex-col gap-1 text-xs pt-1 border-t border-[var(--border-subtle)]">
            <div className="text-[11px] font-medium text-[var(--ink-secondary)]">我做（{p.held.used.length}）</div>
            {p.held.used.map((s, i) => <div key={`u${i}`} className="leading-relaxed break-words">· {s}</div>)}
          </div>
        </div>
      ) : null}
      {p.hypothesis ? (
        <div>
          <SectionLabel>判断依据</SectionLabel>
          <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{p.hypothesis}</div>
        </div>
      ) : null}
      {p.change ? (
        <div>
          <SectionLabel>拟议改动</SectionLabel>
          <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{p.change}</div>
        </div>
      ) : null}
      {p.evidence.length > 0 ? (
        <div>
          <SectionLabel>出处依据 ({p.evidence.length})</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {p.evidence.map((ev) => (
              <span key={ev} className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] font-mono text-[11px] text-[var(--ink-secondary)]">{ev}</span>
            ))}
          </div>
        </div>
      ) : null}
      {canDecide ? (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
          <SectionLabel>由你表态</SectionLabel>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="可选备注（如放行或拒绝的理由）…"
            className="w-full px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button type="button" disabled={Boolean(busy)} onClick={() => void decide('approve')} className="ut-btn-primary px-3 py-1.5 text-xs font-medium">
              {busy ? '提交中…' : '批准放行'}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void decide('reject')} className="px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]">
              不要了
            </button>
          </div>
        </div>
      ) : null}
      <RefusalBanner op={refusal} />
    </div>
  )
}

const SELECTION_TITLES: Record<NonNullable<InspectorSelection>['kind'], string> = {
  approval: '审批详情',
  matter: '事项详情',
  task: '任务执行详情',
  event: '事件详情',
  crosscheck: '互参对照详情',
  reading: '视角读盘详情',
  outlook: '前瞻回看详情',
  review: '复盘详情',
  self_item: '觉察项详情',
  proposal: '提案详情',
  trace: '行为轨迹详情',
}

export function InspectorPane({
  selection,
  activeMatterId,
  onClear,
  onClose,
  onSelect,
  onNavigate,
  onSelectThread,
  onOpenMatter,
  onOpenSettings,
}: {
  selection: InspectorSelection
  activeMatterId?: string | null
  onClear: () => void
  onClose: () => void
  onSelect: (sel: InspectorSelection) => void
  onNavigate: (tab: NavTab) => void
  onSelectThread: (tid: string) => void
  onOpenMatter?: (matterId: string) => void
  onOpenSettings?: OpenSettingsHandler
}) {
  const approval = useEntity(store, 'approval', selection?.kind === 'approval' ? selection.id : undefined)?.data

  return (
    <aside
      data-testid="inspector-pane"
      tabIndex={-1}
      aria-label="检查器"
      className="h-full flex flex-col bg-[var(--bg-rail)] border-l border-[var(--border-subtle)] select-none outline-none"
    >
      <div className="h-[42px] shrink-0 px-3.5 flex items-center justify-between border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          {selection ? (
            <button
              type="button"
              onClick={onClear}
              className="text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] transition-colors"
            >
              概览
            </button>
          ) : null}
          {selection ? <span className="text-[var(--ink-tertiary)]">/</span> : null}
          <span className="text-[12.5px] font-semibold text-[var(--ink-primary)] truncate">
            {selection ? SELECTION_TITLES[selection.kind] : '当下焦点'}
          </span>
        </div>
        <button
          type="button"
          data-testid="inspector-close"
          onClick={onClose}
          title="收起检查器 (⌘\)"
          aria-label="收起检查器"
          className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      {/* Keyed by selection: switching items fades the new body in (panel stays opaque, no
          ghosting) and drops per-item draft state such as a half-typed steer/note. */}
      <div
        key={selection ? `${selection.kind}:${selection.id}` : 'focus'}
        className="ut-fade flex-1 overflow-y-auto p-3.5 select-text"
      >
        {!selection ? (
          <DefaultFocusSummary onSelect={onSelect} onNavigate={onNavigate} onOpenMatter={onOpenMatter} />
        ) : selection.kind === 'approval' ? (
          approval ? <ApprovalCard approval={approval} /> : <div className="text-xs text-[var(--ink-tertiary)]">审批不存在</div>
        ) : selection.kind === 'task' ? (
          <TaskInspector id={selection.id} onSelect={onSelect} />
        ) : selection.kind === 'event' ? (
          <EventInspector id={selection.id} onSelect={onSelect} onOpenMatter={onOpenMatter} />
        ) : selection.kind === 'matter' ? (
          activeMatterId != null ? (
            <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/60 text-xs text-[var(--ink-tertiary)] leading-relaxed">
              单事全貌已在主画布展开；点击时间线中的具体任务、审批或事件可在此查看细项。
            </div>
          ) : (
            <MatterInspector id={selection.id} onSelect={onSelect} onSelectThread={(tid) => { onSelectThread(tid); onNavigate('chat') }} />
          )
        ) : selection.kind === 'self_item' ? (
          <SelfItemInspector id={selection.id} onDeleted={onClear} />
        ) : selection.kind === 'proposal' ? (
          <ProposalInspector id={selection.id} />
        ) : selection.kind === 'trace' ? (
          <TraceInspector id={selection.id} onSelect={onSelect} onOpenSettings={onOpenSettings} />
        ) : selection.kind === 'crosscheck' || selection.kind === 'reading' || selection.kind === 'outlook' || selection.kind === 'review' ? (
          <ReflectInspector kind={selection.kind} id={selection.id} onSelect={onSelect} />
        ) : (
          <div className="text-xs text-[var(--ink-tertiary)]">选择一项查看详情</div>
        )}
      </div>
    </aside>
  )
}
