// 觉 (§触6.1, §觉): looking ahead and looking back — 前瞻 for today, this week and this month (each item revisitable,
// or 不要了), reviews, and the 习气 / 节律 candidates waiting for my word (P5 #26, #27, #29).
import { useMemo, useState } from 'react'
import { OutlooksRes, SelfItemsRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { intoStore } from '../../src/w5/fetch.ts'
import { horizonName, selfKind } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { OutlookCard } from '../../src/w5ui/Outlook.tsx'
import type { SelfItem } from '../../../../protocol/api/entities.ts'
import { View } from 'react-native'

const HORIZONS = [{ v: 'day', label: '今天' }, { v: 'week', label: '这周' }, { v: 'month', label: '这个月' }] as const

export default function Jue() {
  const [horizon, setHorizon] = useState<'day' | 'week' | 'month'>('day')
  const g = useGet('/api/v1/outlooks', OutlooksRes, undefined, (d) => intoStore(store, 'outlook', d.outlooks, d.seq))
  const rows = useList(store, 'outlook', (r) => r.data.horizon === horizon)
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : a.ts - b.ts)), [rows])
  const period = list[0]?.period
  return (
    <Page title="觉" testID="jue" right={<Go href="/jue/reviews" label="复盘" testID="go-reviews" />}>
      <Section title="前瞻">
        <Chips options={HORIZONS} value={horizon} onChange={setHorizon} />
        <GetLine g={g} has={list.length > 0} empty={`${horizonName(horizon)}还没有前瞻`} />
        {period ? <Muted>{period}</Muted> : null}
        {list.filter((o) => o.period === period).map((o) => <OutlookCard key={o.id} o={o} />)}
      </Section>
      <Candidates />
    </Page>
  )
}

/** 习气和节律的候选 (P5 #27 觉 side): it thinks it sees this in me — is it me? */
function Candidates() {
  const g = useGet('/api/v1/self/items', SelfItemsRes, { status: 'candidate' }, (d) => intoStore(store, 'self_item', d.items, d.seq))
  const rows = useList(store, 'self_item', (r) => r.data.status === 'candidate')
  return (
    <Section title="它觉得看到的（等我说）" right={<Go href="/du/self-items" label="全部" />}>
      <GetLine g={g} has={rows.length > 0} empty="没有候选" />
      {rows.map((r) => <Candidate key={r.data.id} it={r.data} />)}
    </Section>
  )
}

function Candidate({ it }: { it: SelfItem }) {
  const t = `self_item:${it.id}`
  const { busy } = useTarget(t)
  return (
    <View testID="candidate" className="gap-1 border-b border-border pb-2">
      <Txt>{it.text}</Txt>
      <Muted>{selfKind(it.kind)} · 依据 {it.evidence.length}</Muted>
      <Row>
        <Btn small variant="primary" label="是我" busy={busy} onPress={() => void w5.markSelfItem(it.id, { status: 'endorsed' })} />
        <Btn small label="不是我" busy={busy} onPress={() => void w5.dismiss(t)} />
      </Row>
      <TargetRefusal target={t} />
    </View>
  )
}
