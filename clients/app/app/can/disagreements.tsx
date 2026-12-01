// 参 › 对不上 (P5 #51, §0.2, §参2 取信, §改1, §进3.1): in one place — what it sees in me that contradicts what I endorsed,
// proposals held because what I said and what I do differ, crosscheck disputes nobody settled. Each shows both sides
// with where they came from and when; no verdict here. Settling happens where each lives (its item, its proposal
// card, revisiting the crosscheck). Never pushed: reached from 参, 觉, 互参 and 它看我.
import { useMemo } from 'react'
import { View } from 'react-native'
import type { SelfItem } from '../../../../protocol/api/entities.ts'
import { DisagreementsRes, SelfItemsRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { GetLine, Go, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { selfKind, selfStatus } from '../../src/w5/labels.ts'
import { refRoute } from '../../src/w5/refs.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { DisputeView } from '../../src/w5ui/Dispute.tsx'

export default function Disagreements() {
  const g = useGet('/api/v1/disagreements', DisagreementsRes, undefined, (d) => {
    intoStore(store, 'self_item', d.self_items, d.seq)
    intoStore(store, 'proposal', d.held, d.seq)
  })
  // the endorsed side of a self-item mismatch, so both sides read as text rather than "#12"
  const anyMismatch = !!g.data?.self_items.length
  useGet(anyMismatch ? '/api/v1/self/items' : null, SelfItemsRes, { status: 'endorsed' }, (d) => intoStore(store, 'self_item', d.items, d.seq))
  const items = useList(store, 'self_item')
  const byId = useMemo(() => new Map(items.map((r) => [r.data.id, r.data])), [items])
  const d = g.data
  const empty = d && !d.self_items.length && !d.held.length && !d.disputes.length
  return (
    <Page title="对不上" back={{ href: '/can', label: '参' }} testID="disagreements">
      <GetLine g={g} has={!!d} />
      {empty ? <Muted>现在没有对不上的</Muted> : null}
      {d?.self_items.length ? (
        <Section title="它看到的和我认的不一样" right={<Go href="/du/self-items" label="去「它看我」里定" />}>
          {d.self_items.map((s) => <SelfMismatch key={s.id} s={s} byId={byId} />)}
        </Section>
      ) : null}
      {d?.held.length ? (
        <Section title="挂着的提案（我说的和我做的不一样）">
          {d.held.map((p) => (
            <View key={p.id} testID="held" className="gap-1">
              <Go href={{ pathname: '/self/proposal/[id]', params: { id: p.id } }} label={p.problem ?? p.target}
                hint={[p.ts ? when(p.ts) : null, p.held ? `说 ${p.held.said.length} · 做 ${p.held.used.length}` : null].filter(Boolean).join(' · ') || undefined} />
              {p.held?.said.slice(0, 2).map((x, i) => <Muted key={`s${i}`} n={2}>我说：{x}</Muted>)}
              {p.held?.used.slice(0, 2).map((x, i) => <Muted key={`u${i}`} n={2}>我做：{x}</Muted>)}
            </View>
          ))}
        </Section>
      ) : null}
      {d?.disputes.length ? (
        <Section title="几方说法对不上（回看那次互参就算定了）">
          {d.disputes.map((x) => (
            <View key={x.crosscheck_id} testID="dispute-group" className="gap-1">
              <Go href={{ pathname: '/can/crosscheck/[id]', params: { id: x.crosscheck_id } }}
                label={x.question ?? `互参 #${x.crosscheck_id}`} hint={`${when(x.ts)} · ${x.disputes.length} 处 · 去回看`} />
              {x.disputes.slice(0, 5).map((y, i) => <DisputeView key={i} d={y} />)}
              {x.disputes.length > 5 ? <Muted>还有 {x.disputes.length - 5} 处，在那次互参里</Muted> : null}
            </View>
          ))}
        </Section>
      ) : null}
    </Page>
  )
}

/** It sees this in me; I endorsed something that says otherwise. Both sides, each with whose word and when. */
function SelfMismatch({ s, byId }: { s: SelfItem; byId: Map<string, SelfItem> }) {
  const ev = s.evidence.slice(0, 3)
  return (
    <View testID="self-mismatch" className="gap-1 border-b border-border pb-2">
      <Txt>{s.text}</Txt>
      <Muted>{[selfKind(s.kind), selfStatus(s.status), s.owner_said ? '我说的' : '它看到的', s.last_seen ? `最近 ${when(s.last_seen)}` : null].filter(Boolean).join(' · ')}</Muted>
      {s.mismatch.map((m) => {
        const o = byId.get(String(m))
        return (
          <Muted key={m}>
            另一边（我认的）：{o ? o.text : `#${m}`}{o ? `（${[o.owner_said ? '我说的' : '它看到、我认了', o.updated_at ? when(o.updated_at) : null].filter(Boolean).join(' · ')}）` : ''}
          </Muted>
        )
      })}
      {ev.map((e) => { const r = refRoute(e); return r ? <Go key={e} href={r} label={`依据 ${e}`} /> : <Muted key={e}>依据 {e}</Muted> })}
      {s.evidence.length > ev.length ? <Muted>还有 {s.evidence.length - ev.length} 条依据，在「它看我」里</Muted> : null}
    </View>
  )
}
