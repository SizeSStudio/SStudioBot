// 办 › 事 (P5 #15): matters, mainlines with what hangs under them; search; status filter. Each opens its detail.
import { useMemo, useState } from 'react'
import { Link } from 'expo-router'
import { Pressable, View } from 'react-native'
import type { Matter } from '../../../../protocol/api/entities.ts'
import { MattersRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Chips, Field, GetLine, Go, Muted, Page, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { domainName, matterStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Matters() {
  const [status, setStatus] = useState<'open' | 'all'>('open')
  const [q, setQ] = useState('')
  const [ids, setIds] = useState<Set<string>>(new Set())
  const g = useGet('/api/v1/matters', MattersRes, { status, q: q.trim() || undefined }, (d) => { intoStore(store, 'matter', d.matters, d.seq); setIds(new Set(d.matters.map((m) => m.id))) })
  const rows = useList(store, 'matter')
  const shown = useMemo(() => rows.map((r) => r.data).filter((m) => ids.has(m.id)), [rows, ids])
  const tops = useMemo(() => shown.filter((m) => m.parent_id === null || !shown.some((p) => p.id === String(m.parent_id)))
    .sort((a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0)), [shown])
  return (
    <Page title="事" back={{ href: '/ban', label: '办' }} testID="matters">
      <Go href="/ban/tidy" label="每日整理" />
      <Go href="/ban/topics" label="话头" />
      <Chips value={status} onChange={setStatus} options={[{ v: 'open', label: '没完的' }, { v: 'all', label: '全部' }]} />
      <Field value={q} onChange={setQ} placeholder="搜事" testID="matters-q" max={200} />
      <GetLine g={g} has={shown.length > 0} empty="没有" />
      {tops.map((m) => (
        <View key={m.id} className="gap-1">
          <MatterLine m={m} />
          {shown.filter((c) => c.parent_id === Number(m.id)).map((c) => <View key={c.id} className="ml-4"><MatterLine m={c} /></View>)}
        </View>
      ))}
    </Page>
  )
}

export function MatterLine({ m }: { m: Matter }) {
  return (
    <Link href={{ pathname: '/ban/matter/[id]', params: { id: m.id } }} asChild>
      <Pressable testID="matter-row" className="rounded-lg border border-border p-3 gap-1 hover:opacity-80">
        <Txt n={2}>{m.title ?? `事 ${m.id}`}</Txt>
        <Muted>{[matterStatus(m.status), domainName(m.domain), m.open_events ? `${m.open_events} 件等我` : '', m.children ? `${m.children} 条支线` : '', when(m.last_activity_at)].filter(Boolean).join(' · ')}</Muted>
      </Pressable>
    </Link>
  )
}
