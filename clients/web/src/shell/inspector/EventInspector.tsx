import { useEffect } from 'react'
import type { EventsRes } from '../../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../conn/client.ts'
import { classifyLink } from '../../../../shared/src/render/links.ts'
import { useEntity } from '../../store/hooks.ts'
import { Icon } from '../../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { useHubGet, type InspectorSelection } from '../../lib/workbench.ts'
import { useLinkGate } from '../LinkGate.tsx'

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

export function EventInspector({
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
