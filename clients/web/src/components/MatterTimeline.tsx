// 单事全貌 (#107): one matter's line — 飞书/邮件 events, threads, KB commits & documents, decisions, tasks & approvals —
// with the KB entity binding and a decision summary on top. Everything shown is untrusted text: plain text nodes, KB
// previews through the safe Markdown renderer, links only through the link gate.
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  KbClaim, MatterKbRes, MatterTimelineRes, TimelineItem,
} from '../../../../protocol/api/ledgers.ts'
import { conn, w5 } from '../../../app/src/conn/client.ts'
import { classifyLink } from '../../../app/src/render/links.ts'
import { parseMarkdown } from '../../../app/src/render/md.ts'
import { Icon, type IconName } from '../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../lib/runtime.tsx'
import { useHubGet, type InspectorSelection } from '../lib/workbench.ts'
import { Markdown } from '../render/Markdown.tsx'
import { useLinkGate } from '../shell/LinkGate.tsx'
import { ModalSheet } from './ui.tsx'

type Filter = 'all' | 'comms' | 'chat' | 'code' | 'decision' | 'task'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'comms', label: '沟通' },
  { id: 'chat', label: '对话' },
  { id: 'code', label: '代码文档' },
  { id: 'decision', label: '决策' },
  { id: 'task', label: '任务审批' },
]

const KIND_ICON: Record<string, IconName> = { comms: 'mail', chat: 'chat', code: 'git', decision: 'sparkle', task: 'tasks' }

const SOURCE_ZH: Record<string, string> = {
  feishu: '飞书', mail: '邮件', sdlc: 'SDLC', thread: '对话', task: '任务', approval: '审批', matter_op: '整理',
  'kb:git_commit': '提交', 'kb:pr_merged': 'PR', 'kb:agent_session': 'Agent 会话', 'kb:decision': '决策记录',
  'kb:handoff': '交接', 'kb:doc': '文档', 'kb:claim': '主张',
}
const sourceLabel = (s: string) => SOURCE_ZH[s] ?? (s.startsWith('kb:') ? s.slice(3) : s)

const CLAIM_ZH: Record<string, string> = { active: '现行', disputed: '有分歧', superseded: '已替代', rejected: '已否决', hypothesis: '假设' }

const STATUS_ZH: Record<string, string> = {
  open: '刚起', active: '在办', paused: '先搁着', closing: '收尾', reviewed: '已复盘', done: '办完', dropped: '放下', merged: '已合并',
}

const metaStr = (it: TimelineItem, k: string): string | null => {
  const v = it.meta[k]
  return typeof v === 'string' && v ? v : null
}

const dayOf = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Where a click on an item goes: inspector, chat, a KB preview or the link gate. */
function useOpen(onSelect: (sel: InspectorSelection) => void, onSelectThread: (tid: string) => void, preview: (artifactId: string, title: string) => void) {
  const askLink = useLinkGate()
  return (it: TimelineItem): (() => void) | null => {
    const ref = it.ref ?? ''
    const link = metaStr(it, 'link')
    if (ref.startsWith('thread:')) return () => onSelectThread(ref.slice(7))
    if (ref.startsWith('task:')) return () => onSelect({ kind: 'task', id: ref.slice(5) })
    if (ref.startsWith('approval:')) return () => onSelect({ kind: 'approval', id: ref.slice(9) })
    if (ref.startsWith('event:')) return () => onSelect({ kind: 'event', id: ref.slice(6) })
    if (link) return () => askLink(classifyLink(link), it.title)
    if (ref.startsWith('kb:')) return () => preview(ref.slice(3), it.title)
    return null
  }
}

function ClaimLine({ c }: { c: KbClaim }) {
  const settled = c.status === 'rejected' || c.status === 'superseded'
  return (
    <li className="flex items-start gap-2 text-xs leading-relaxed">
      <span
        className={`shrink-0 mt-px px-1.5 rounded-[var(--r-micro)] text-[10.5px] font-medium ${
          settled
            ? 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)]'
            : c.status === 'disputed'
              ? 'bg-[var(--status-warn)]/14 text-[var(--status-warn)]'
              : 'bg-[var(--accent-soft)] text-[var(--accent)]'
        }`}
      >
        {CLAIM_ZH[c.status] ?? c.status}
      </span>
      <span className={`min-w-0 ${settled ? 'text-[var(--ink-tertiary)] line-through decoration-[var(--ink-tertiary)]/40' : 'text-[var(--ink-primary)]'}`}>
        <span className="font-medium">{c.topic}</span>
        <span className="mx-1 text-[var(--ink-tertiary)]">·</span>
        {c.text}
        {c.doc_date ? <span className="ml-1.5 text-[10.5px] text-[var(--ink-tertiary)] ut-num no-underline">{c.doc_date}</span> : null}
      </span>
    </li>
  )
}

/** Bind / unbind KB projects; suggestions (title / keys match) come first. */
export function KbBindingBar({ matterId, bindings, onChanged }: { matterId: string; bindings: MatterTimelineRes['bindings']; onChanged: () => void }) {
  const [picking, setPicking] = useState(false)
  const [filter, setFilter] = useState('')
  const { data, loading, reload } = useHubGet<MatterKbRes>(picking ? `/api/v1/matters/${encodeURIComponent(matterId)}/kb` : null)
  const { busy, refusal } = useTarget(`matter_kb:${matterId}`)

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const list = data?.candidates ?? []
    return (q ? list.filter((c) => [c.name, c.id, ...c.aliases].some((s) => s.toLowerCase().includes(q))) : list).slice(0, 40)
  }, [data, filter])

  const bind = async (entity_id: string, entity_name: string) => {
    const r = await w5.bindKb(matterId, { entity_id, entity_name })
    if (r.ok) { setPicking(false); setFilter(''); onChanged() }
  }
  const unbind = async (entity_id: string) => {
    const r = await w5.unbindKb(matterId, entity_id)
    if (r.ok) { onChanged(); if (picking) reload() }
  }

  return (
    <div data-testid="matter-kb-bindings" className="flex flex-col gap-2">
      <div className="flex items-center flex-wrap gap-1.5">
        <Icon name="book" size={12} className="text-[var(--ink-tertiary)]" />
        {bindings.length === 0 ? <span className="text-[11.5px] text-[var(--ink-tertiary)]">还没关联知识库项目</span> : null}
        {bindings.map((b) => {
          const inherited = b.matter_id !== matterId
          return (
            <span
              key={`${b.matter_id}:${b.entity_id}`}
              title={inherited ? `继承自主线 #${b.matter_id}` : b.entity_id}
              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11.5px] text-[var(--ink-secondary)]"
            >
              <span className="truncate max-w-[160px]">{b.entity_name || b.entity_id}</span>
              {inherited ? (
                <span className="text-[10px] text-[var(--ink-tertiary)] pr-1">主线</span>
              ) : (
                <button
                  type="button"
                  aria-label={`解绑 ${b.entity_name || b.entity_id}`}
                  disabled={Boolean(busy)}
                  onClick={() => void unbind(b.entity_id)}
                  className="p-0.5 rounded-full text-[var(--ink-tertiary)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-surface)]"
                >
                  <Icon name="close" size={10} />
                </button>
              )}
            </span>
          )
        })}
        <button
          type="button"
          data-testid="matter-kb-bind-open"
          onClick={() => setPicking((v) => !v)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
        >
          <Icon name={picking ? 'close' : 'plus'} size={11} />
          {picking ? '收起' : '关联项目'}
        </button>
      </div>
      <RefusalBanner op={refusal} />
      {picking ? (
        <div className="p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col gap-2">
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="按名字筛选知识库项目 / 仓库"
            className="ut-input px-2.5 py-1.5 text-xs"
          />
          {loading && !data ? <div className="text-[11.5px] text-[var(--ink-tertiary)]">读取知识库实体…</div> : null}
          {data && !data.kb.connected ? (
            <div className="text-[11.5px] text-[var(--ink-tertiary)]">知识库节点没连上，暂时选不了；连上后再来。</div>
          ) : null}
          {data?.kb.error ? <div className="text-[11.5px] text-[var(--status-warn)]">{data.kb.error}</div> : null}
          {data?.kb.connected && shown.length === 0 ? <div className="text-[11.5px] text-[var(--ink-tertiary)]">没有匹配的实体</div> : null}
          <ul className="flex flex-col max-h-[220px] overflow-y-auto">
            {shown.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  data-testid={`matter-kb-candidate-${c.id}`}
                  onClick={() => void bind(c.id, c.name)}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-[var(--r-inset)] hover:bg-[var(--bg-subtle)] text-xs"
                >
                  <span className="truncate text-[var(--ink-primary)]">{c.name}</span>
                  <span className="text-[10.5px] text-[var(--ink-tertiary)] shrink-0">{c.kind} · {c.domain}</span>
                  {c.score > 0 ? (
                    <span className="ml-auto shrink-0 px-1.5 rounded-[var(--r-micro)] text-[10px] bg-[var(--accent-soft)] text-[var(--accent)]">建议</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function MatterTimeline({
  matterId,
  onSelect,
  onSelectThread,
  showKbBar = true,
  refreshTick = 0,
  showAllFilterChips = false,
  onBindingsLoaded,
}: {
  matterId: string
  onSelect: (sel: InspectorSelection) => void
  onSelectThread: (tid: string) => void
  showKbBar?: boolean
  refreshTick?: number
  showAllFilterChips?: boolean
  onBindingsLoaded?: (bindings: MatterTimelineRes['bindings']) => void
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [older, setOlder] = useState<TimelineItem[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [moreBusy, setMoreBusy] = useState(false)
  const [showSettled, setShowSettled] = useState(false)
  const [pv, setPv] = useState<{ id: string; title: string; text: string | null; error: string | null } | null>(null)
  const query = useMemo(() => (filter === 'all' ? undefined : { kinds: filter }), [filter])
  const path = `/api/v1/matters/${encodeURIComponent(matterId)}/timeline`
  const { data, loading, error, reload } = useHubGet<MatterTimelineRes>(path, query)

  const lastTickRef = useRef(refreshTick)
  useEffect(() => {
    if (refreshTick !== lastTickRef.current) {
      lastTickRef.current = refreshTick
      reload()
    }
  }, [refreshTick, reload])

  useEffect(() => {
    if (data?.bindings && onBindingsLoaded) onBindingsLoaded(data.bindings)
  }, [data?.bindings, onBindingsLoaded])

  // a new first page (filter change, reload) starts the paging over
  useEffect(() => { setOlder([]); setCursor(data?.next_before_ts ?? null) }, [data])

  const preview = (id: string, title: string) => {
    setPv({ id, title, text: null, error: null })
    void conn
      .request('GET', '/api/v1/memory/kb-query', { query: { tool: 'kb_read_chunk', artifact_id: id } })
      .then((res) => {
        const b = res.body as { ok?: boolean; text?: string; error?: string } | null
        setPv((cur) => (cur?.id !== id ? cur : b?.ok && b.text ? { ...cur, text: b.text } : { ...cur, error: b?.error || `读取失败（${res.status}）` }))
      })
      .catch((e) => setPv((cur) => (cur?.id !== id ? cur : { ...cur, error: e instanceof Error ? e.message : '连接中断' })))
  }
  const open = useOpen(onSelect, onSelectThread, preview)
  const pvTree = useMemo(() => (pv?.text ? parseMarkdown(pv.text) : null), [pv?.text])

  const loadMore = async () => {
    if (cursor == null) return
    setMoreBusy(true)
    try {
      const res = await conn.request('GET', path, { query: { ...(query ?? {}), before_ts: String(cursor) } })
      if (res.status >= 200 && res.status < 300) {
        const b = res.body as MatterTimelineRes
        setOlder((o) => [...o, ...b.items])
        setCursor(b.next_before_ts)
      }
    } finally {
      setMoreBusy(false)
    }
  }

  if (!data && loading) return <div className="text-xs text-[var(--ink-tertiary)]">加载时间线…</div>
  if (!data) return error ? <div className="text-xs text-[var(--status-danger)]">时间线读取失败：{error}</div> : null

  const items = [...data.items, ...older]
  const bound = data.bindings.length > 0
  // Wide canvas shows all 6 filter chips with live counts; narrow drawer hides empty code/decision chips when unbound.
  const chips = showAllFilterChips
    ? FILTERS
    : FILTERS.filter((f) => f.id === 'all' || f.id === filter || (data.counts[f.id] ?? 0) > 0 || (bound && (f.id === 'code' || f.id === 'decision')))
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0)
  const groups: { day: string; items: TimelineItem[] }[] = []
  for (const it of items) {
    const day = dayOf(it.ts)
    const g = groups.at(-1)
    if (g && g.day === day) g.items.push(it)
    else groups.push({ day, items: [it] })
  }

  return (
    <div data-testid="matter-timeline" className="flex flex-col gap-3">
      {showKbBar ? <KbBindingBar matterId={data.matter.id} bindings={data.bindings} onChanged={reload} /> : null}

      {/* overview: where it stands, decisions in force, what's waiting */}
      <div className="p-3 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col gap-2.5">
        <div className="flex items-center gap-2 flex-wrap text-[11.5px] text-[var(--ink-secondary)]">
          <span className="font-medium text-[var(--ink-primary)]">{STATUS_ZH[data.overview.status] ?? data.overview.status}</span>
          <span className="text-[var(--ink-tertiary)]">·</span>
          <span>{total} 条动静</span>
          {data.overview.waiting.length ? (
            <>
              <span className="text-[var(--ink-tertiary)]">·</span>
              <span className="text-[var(--status-warn)]">{data.overview.waiting.length} 项等着</span>
            </>
          ) : null}
          {bound && !data.kb.connected ? <span className="ml-auto text-[10.5px] text-[var(--ink-tertiary)]">知识库离线，只显示本地记录</span> : null}
        </div>
        {data.kb.error ? <div className="text-[11px] text-[var(--status-warn)]">{data.kb.error}</div> : null}
        {data.overview.decisions.length ? (
          <div>
            <div className="text-[10.5px] text-[var(--ink-tertiary)] mb-1">现行决策</div>
            <ul className="flex flex-col gap-1">{data.overview.decisions.slice(0, 4).map((c) => <ClaimLine key={c.id} c={c} />)}</ul>
          </div>
        ) : null}
        {data.overview.settled.length ? (
          <div>
            <button type="button" onClick={() => setShowSettled((v) => !v)} className="text-[10.5px] text-[var(--ink-tertiary)] hover:text-[var(--ink-secondary)] inline-flex items-center gap-1">
              <Icon name="chevron" size={10} className={showSettled ? 'rotate-90' : ''} />
              已否决 / 已替代的路线 ({data.overview.settled.length})
            </button>
            {showSettled ? <ul className="mt-1 flex flex-col gap-1">{data.overview.settled.map((c) => <ClaimLine key={c.id} c={c} />)}</ul> : null}
          </div>
        ) : null}
        {data.overview.waiting.length ? (
          <div>
            <div className="text-[10.5px] text-[var(--ink-tertiary)] mb-1">还等着</div>
            <ul className="flex flex-col gap-0.5">
              {data.overview.waiting.slice(0, 5).map((it) => {
                const go = open(it)
                return (
                  <li key={it.id}>
                    <button type="button" disabled={!go} onClick={() => go?.()} className="w-full text-left flex items-center gap-1.5 text-xs text-[var(--ink-primary)] hover:text-[var(--accent)] disabled:hover:text-[var(--ink-primary)]">
                      <Icon name={KIND_ICON[it.kind] ?? 'clock'} size={11} className="shrink-0 text-[var(--ink-tertiary)]" />
                      <span className="truncate">{it.title}</span>
                      <span className="ml-auto shrink-0 text-[10.5px] text-[var(--ink-tertiary)]">{sourceLabel(it.source)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </div>

      {/* source filter */}
      <div role="tablist" aria-label="按来源筛选" className="flex flex-wrap gap-1">
        {chips.map((f) => {
          const n = f.id === 'all' ? total : data.counts[f.id] ?? 0
          const on = filter === f.id
          return (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={on}
              data-testid={`timeline-filter-${f.id}`}
              onClick={() => setFilter(f.id)}
              className={`px-2 py-0.5 rounded-full text-[11.5px] border ${
                on
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/25'
                  : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {f.label} <span className="ut-num opacity-70">{n}</span>
            </button>
          )
        })}
        <button type="button" onClick={reload} aria-label="刷新时间线" className="ml-auto p-1 rounded-[var(--r-inset)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]">
          <Icon name="refresh" size={12} />
        </button>
      </div>

      {/* the line */}
      {items.length === 0 ? (
        <div className="text-xs text-[var(--ink-tertiary)]">{filter === 'all' ? '这件事还没有动静。' : '这一类还没有记录。'}</div>
      ) : (
        <ol className="flex flex-col gap-3">
          {groups.map((g) => (
            <li key={g.day}>
              <div className="text-[10.5px] text-[var(--ink-tertiary)] ut-num mb-1">{g.day}</div>
              <ol className="relative flex flex-col gap-1.5 pl-3.5 border-l border-[var(--border-subtle)]">
                {g.items.map((it) => {
                  const go = open(it)
                  const claimStatus = it.source === 'kb:claim' ? metaStr(it, 'status') : null
                  const status = metaStr(it, 'status')
                  return (
                    <li key={it.id} data-testid={`timeline-item-${it.id}`} className="relative">
                      <span className="absolute -left-[19px] top-2 w-2 h-2 rounded-full border border-[var(--bg-canvas)] bg-[var(--ink-tertiary)]" />
                      <button
                        type="button"
                        disabled={!go}
                        onClick={() => go?.()}
                        className="w-full text-left p-2 rounded-[var(--r-inset)] hover:bg-[var(--bg-subtle)] disabled:hover:bg-transparent disabled:cursor-default"
                      >
                        <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--ink-tertiary)]">
                          <Icon name={KIND_ICON[it.kind] ?? 'clock'} size={11} />
                          <span>{sourceLabel(it.source)}</span>
                          {claimStatus ? <span className="px-1 rounded-[var(--r-micro)] bg-[var(--bg-subtle)]">{CLAIM_ZH[claimStatus] ?? claimStatus}</span> : null}
                          {!claimStatus && status && it.kind === 'task' ? <span className="px-1 rounded-[var(--r-micro)] bg-[var(--bg-subtle)]">{status}</span> : null}
                          {it.meta.waiting === true ? <span className="text-[var(--status-warn)]">等着</span> : null}
                          <span className="ml-auto ut-num">{fmtTime(it.ts)}</span>
                        </div>
                        <div className={`mt-0.5 text-xs leading-relaxed ${claimStatus === 'rejected' || claimStatus === 'superseded' ? 'text-[var(--ink-tertiary)] line-through decoration-[var(--ink-tertiary)]/40' : 'text-[var(--ink-primary)]'}`}>
                          {it.title}
                        </div>
                        {it.summary ? <div className="mt-0.5 text-[11.5px] text-[var(--ink-secondary)] leading-relaxed line-clamp-2">{it.summary}</div> : null}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </li>
          ))}
        </ol>
      )}
      {cursor != null ? (
        <button type="button" disabled={moreBusy} onClick={() => void loadMore()} className="ut-btn-ghost self-center px-3 py-1 text-xs">
          {moreBusy ? '加载中…' : '加载更早'}
        </button>
      ) : null}

      <ModalSheet open={pv !== null} title={pv?.title ?? ''} subtitle={pv?.id} onClose={() => setPv(null)}>
        {pv?.error ? (
          <div className="text-xs text-[var(--status-danger)]">{pv.error}</div>
        ) : pvTree ? (
          <div className="text-xs"><Markdown tree={pvTree} /></div>
        ) : (
          <div className="text-xs text-[var(--ink-tertiary)]">读取原件…</div>
        )}
      </ModalSheet>
    </div>
  )
}
