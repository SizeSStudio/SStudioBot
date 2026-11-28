// 觉 › 一篇复盘 (P5 #29): the facts, my own words, its notes, the crosschecks and outlooks of the period, and the one
// before for comparison (上期对照). Agent text through the markdown whitelist.
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { ReviewRes, ReviewsRes } from '../../../../../protocol/api/ledgers.ts'
import type { Review } from '../../../../../protocol/api/entities.ts'
import { store } from '../../../src/conn/client.ts'
import { Btn } from '../../../src/ui/kit.tsx'
import { GetLine, Go, Md, Muted, Page, Section, Txt } from '../../../src/ui/page.tsx'
import { reviewKind } from '../../../src/w5/labels.ts'
import { useGet } from '../../../src/w5/useGet.ts'
import { OutlookCard } from '../../../src/w5ui/Outlook.tsx'

export default function ReviewPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const g = useGet(id ? `/api/v1/reviews/${encodeURIComponent(id)}` : null, ReviewRes, undefined, (d) => {
    store.current('review', d.review, d.seq)
    for (const o of d.outlooks) store.current('outlook', o, d.seq)
  })
  const r = g.data?.review
  const [compare, setCompare] = useState(false)
  const prev = useGet(compare && r ? '/api/v1/reviews' : null, ReviewsRes, { kind: r?.kind })
  const before = r ? prev.data?.reviews.filter((x) => x.period < r.period && (r.kind !== 'matter' || x.matter_id === r.matter_id)).sort((a, b) => (a.period < b.period ? 1 : -1))[0] : undefined
  return (
    <Page title={r ? `${reviewKind(r.kind)}复盘 · ${r.period}` : '复盘'} back={{ href: '/jue/reviews', label: '复盘' }} testID="review">
      <GetLine g={g} has={!!r} />
      {r ? (
        <>
          <Body r={r} />
          {g.data!.crosschecks.length ? (
            <Section title="这期的互参">
              {g.data!.crosschecks.map((c) => <Go key={c.id} href={{ pathname: '/can/crosscheck/[id]', params: { id: c.id } }} label={c.question ?? c.kind} />)}
            </Section>
          ) : null}
          {g.data!.outlooks.length ? <Section title="这期的前瞻">{g.data!.outlooks.map((o) => <OutlookCard key={o.id} o={o} />)}</Section> : null}
          <Btn small label={compare ? '收起上期' : '和上期对照'} onPress={() => setCompare((c) => !c)} />
          {compare ? (
            <Section title={before ? `上期 · ${before.period}` : '上期'}>
              <GetLine g={prev} has={!!before} empty="没有上一期" />
              {before ? <Body r={before} /> : null}
            </Section>
          ) : null}
        </>
      ) : null}
    </Page>
  )
}

function Body({ r }: { r: Review }) {
  return (
    <>
      {r.matter_id ? <Go href={{ pathname: '/ban/matter/[id]', params: { id: String(r.matter_id) } }} label="这件事" /> : null}
      {r.facts ? <Section title="发生了什么"><Md text={r.facts} /></Section> : null}
      {r.owner_words.length ? <Section title="我说的">{r.owner_words.map((w, i) => <Txt key={i}>「{w}」</Txt>)}</Section> : <Muted>这期我没说什么</Muted>}
      {r.agent_notes ? <Section title="它的看法"><Md text={r.agent_notes} /></Section> : null}
    </>
  )
}
