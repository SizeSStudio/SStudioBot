// 参 › 对不上 (P5 #51, §参2 取信, §改1, §进3.1): in one place — what it sees in me that contradicts what I endorsed,
// proposals held because what I said and what I do differ, crosscheck disputes nobody settled. Settling happens where
// each lives (its item, its proposal card, the crosscheck).
import { DisagreementsRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { GetLine, Go, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { describe } from '../../src/w5/describe.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Disagreements() {
  const g = useGet('/api/v1/disagreements', DisagreementsRes, undefined, (d) => {
    intoStore(store, 'self_item', d.self_items, d.seq)
    intoStore(store, 'proposal', d.held, d.seq)
  })
  const d = g.data
  const empty = d && !d.self_items.length && !d.held.length && !d.disputes.length
  return (
    <Page title="对不上" back={{ href: '/can', label: '参' }} testID="disagreements">
      <GetLine g={g} has={!!d} />
      {empty ? <Muted>现在没有对不上的</Muted> : null}
      {d?.self_items.length ? (
        <Section title="它看到的和我认的不一样">
          {d.self_items.map((s) => <Txt key={s.id}>· {s.text}</Txt>)}
          <Go href="/du/self-items" label="去「它看我」里定" />
        </Section>
      ) : null}
      {d?.held.length ? (
        <Section title="挂着的提案（我说的和我做的不一样）">
          {d.held.map((p) => (
            <Go key={p.id} href={{ pathname: '/self/proposal/[id]', params: { id: p.id } }} label={p.problem ?? p.target}
              hint={p.held ? `说 ${p.held.said.length} · 做 ${p.held.used.length}` : undefined} />
          ))}
        </Section>
      ) : null}
      {d?.disputes.length ? (
        <Section title="几方说法对不上">
          {d.disputes.map((x) => (
            <Go key={x.crosscheck_id + x.ts} href={{ pathname: '/can/crosscheck/[id]', params: { id: x.crosscheck_id } }}
              label={x.question ?? `互参 #${x.crosscheck_id}`} hint={`${when(x.ts)} · ${x.disputes.length} 处`} />
          ))}
          {d.disputes.slice(0, 1).flatMap((x) => x.disputes.slice(0, 2).flatMap((y, i) => describe(y, 2).map((l, k) => <Muted key={`${i}${k}`}>{l}</Muted>)))}
        </Section>
      ) : null}
    </Page>
  )
}
