// 办 › 收件 (P5 #8): events, filtered by state and level; level and state change in place (PATCH /events/:id).
import { useMemo, useState } from 'react'
import { EventsRes } from '../../../../protocol/api/ledgers.ts'
import { conn, store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Page } from '../../src/ui/page.tsx'
import { EventRow } from '../../src/w5ui/EventRow.tsx'
import { getParsed, intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

type State = 'open' | 'done' | 'all'
type Level = 'all' | 'reply' | 'decide' | 'watch' | 'fyi'

export default function Events() {
  const [state, setState] = useState<State>('open')
  const [level, setLevel] = useState<Level>('all')
  const [ids, setIds] = useState<Set<string>>(new Set())
  const [next, setNext] = useState<string | null>(null)
  const g = useGet('/api/v1/events', EventsRes, { state: state === 'all' ? undefined : state, level: level === 'all' ? undefined : level }, (d) => {
    intoStore(store, 'event', d.events, d.seq); setIds(new Set(d.events.map((e) => e.id))); setNext(d.next_before)
  })
  const rows = useList(store, 'event')
  const shown = useMemo(() => rows.filter((r) => ids.has(r.data.id)).sort((a, b) => b.data.ts - a.data.ts), [rows, ids])
  const more = async () => {
    if (!next) return
    const r = await getParsed(conn, '/api/v1/events', EventsRes, { state: state === 'all' ? undefined : state, level: level === 'all' ? undefined : level, before: next })
    if (r.ok) { intoStore(store, 'event', r.data.events, r.data.seq); setIds((s) => new Set([...s, ...r.data.events.map((e) => e.id)])); setNext(r.data.next_before) }
  }
  return (
    <Page title="收件" back={{ href: '/ban', label: '办' }} testID="events">
      <Chips value={state} onChange={setState} options={[{ v: 'open', label: '没完的' }, { v: 'done', label: '办完的' }, { v: 'all', label: '全部' }]} />
      <Chips value={level} onChange={setLevel} options={[{ v: 'all', label: '全部级别' }, { v: 'decide', label: '要拍板' }, { v: 'reply', label: '要回' }, { v: 'watch', label: '留意' }, { v: 'fyi', label: '知道就好' }]} />
      <GetLine g={g} has={shown.length > 0} empty="没有" />
      {shown.map((r) => <EventRow key={r.data.id} e={r.data} pending={!!r.pending} />)}
      {next ? <Btn label="更早的" onPress={() => void more()} /> : null}
    </Page>
  )
}
