// 觉 › 复盘 (P5 #29, §觉4): day, week, month and matter reviews; the ones waiting for me to talk come first (their
// thread is where the talk happens).
import { useMemo, useState } from 'react'
import { ReviewsRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Go, Page, Section } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { reviewKind } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

const KINDS = [{ v: '', label: '全部' }, { v: 'day', label: '日' }, { v: 'week', label: '周' }, { v: 'month', label: '月' }, { v: 'matter', label: '事收' }] as const

export default function Reviews() {
  const [kind, setKind] = useState<(typeof KINDS)[number]['v']>('')
  const [before, setBefore] = useState<string | undefined>(undefined)
  const g = useGet('/api/v1/reviews', ReviewsRes, { kind: kind || undefined, before }, (d) => intoStore(store, 'review', d.reviews, d.seq))
  const rows = useList(store, 'review', (r) => !kind || r.data.kind === kind)
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0)), [rows])
  return (
    <Page title="复盘" back={{ href: '/jue', label: '觉' }} testID="reviews">
      {g.data?.open.length ? (
        <Section title="等我聊">
          {g.data.open.map((o) => (
            <Go key={o.kind + o.period} href={o.thread_id ? { pathname: '/thread/[id]', params: { id: o.thread_id } } : '/jue/reviews'}
              label={`${reviewKind(o.kind)} · ${o.period}`} hint={`${when(o.deadline)} 前`} />
          ))}
        </Section>
      ) : null}
      <Chips options={KINDS} value={kind} onChange={(v) => { setKind(v); setBefore(undefined) }} />
      <GetLine g={g} has={list.length > 0} empty="还没有复盘" />
      {list.map((r) => (
        <Go key={r.id} href={{ pathname: '/jue/review/[id]', params: { id: r.id } }} testID="review-row"
          label={`${reviewKind(r.kind)} · ${r.period}`} hint={r.status === 'chatted' ? '聊过' : '没聊'} />
      ))}
      {g.data?.next_before ? <Btn small variant="ghost" label="更早的" onPress={() => setBefore(g.data!.next_before!)} /> : null}
    </Page>
  )
}
