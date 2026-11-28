// 参 › 一条解读 (P5 #28): the reading as it was frozen, what to watch, the claims I can look back on — each claim or
// the whole one gets my words and a feeling (append-only). Agent text through the markdown whitelist.
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import type { Revisit } from '../../../../../protocol/api/entities.ts'
import { ReadingRes } from '../../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../../src/conn/client.ts'
import { useEntity } from '../../../src/store/hooks.ts'
import { Btn, Row } from '../../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Md, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../../src/ui/page.tsx'
import { when } from '../../../src/w5/dates.ts'
import { feelingName, horizonName, readingStatus } from '../../../src/w5/labels.ts'
import { useGet } from '../../../src/w5/useGet.ts'
import { FEELINGS } from '../../../src/w5ui/Outlook.tsx'

export default function ReadingPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const g = useGet(id ? `/api/v1/readings/${encodeURIComponent(id)}` : null, ReadingRes, undefined, (d) => store.current('reading', d.reading, d.seq))
  const r = useEntity(store, 'reading', id)?.data
  return (
    <Page title={r?.lens_name ?? r?.lens ?? '解读'} back={{ href: '/can', label: '参' }} testID="reading">
      <GetLine g={g} has={!!r} />
      {r ? (
        <>
          <Muted>{[r.horizon ? horizonName(r.horizon) : null, r.period, r.method, r.profile_version ? `盘 ${r.profile_version}` : null, when(r.ts), r.status !== 'done' ? readingStatus(r.status) : null].filter(Boolean).join(' · ')}</Muted>
          {r.question ? <Txt bold>{r.question}</Txt> : null}
          {r.error ? <Txt>✗ {r.error}</Txt> : null}
          {r.matter_id ? <Go href={{ pathname: '/ban/matter/[id]', params: { id: String(r.matter_id) } }} label="这件事" /> : null}
          <Section><Md text={r.reading} /></Section>
          {r.notice.length ? <Section title="留意">{r.notice.map((n, i) => <Txt key={i}>· {n}</Txt>)}</Section> : null}
          {r.claims.length ? (
            <Section title="可以回看的断语">
              {r.claims.map((c, i) => (
                <View key={i} className="gap-1 border-b border-border pb-2" testID="claim">
                  <Txt>{c.claim}</Txt>
                  {c.revisit_at || c.look_for ? <Muted>{[c.revisit_at ? `${c.revisit_at} 回看` : null, c.look_for ? `看：${c.look_for}` : null].filter(Boolean).join(' · ')}</Muted> : null}
                  {r.revisits.filter((v) => v.claim_idx === i).map((v) => <RevisitLine key={v.id} v={v} />)}
                  <RevisitBox readingId={r.id} claimIdx={i} />
                </View>
              ))}
            </Section>
          ) : null}
          <Section title="整条回看">
            {r.revisits.filter((v) => v.claim_idx === null || v.claim_idx === undefined).map((v) => <RevisitLine key={v.id} v={v} />)}
            <RevisitBox readingId={r.id} claimIdx={null} />
          </Section>
          <TargetRefusal target={`reading:${r.id}`} />
        </>
      ) : null}
    </Page>
  )
}

export function RevisitLine({ v }: { v: Revisit }) {
  return <Muted>{v.ts ? when(v.ts) : ''}{v.feeling ? ` · ${feelingName(v.feeling)}` : ''}{v.text ? `：${v.text}` : ''}{v.id.startsWith('op:') ? '（在发）' : ''}</Muted>
}

function RevisitBox({ readingId, claimIdx }: { readingId: string; claimIdx: number | null }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [feeling, setFeeling] = useState<'resonant' | 'neutral' | 'not_yet' | null>(null)
  const { busy } = useTarget(`reading:${readingId}`)
  if (!open) return <Btn small variant="ghost" label="回看一句" onPress={() => setOpen(true)} />
  return (
    <View className="gap-1">
      <Chips options={FEELINGS} value={feeling} onChange={setFeeling} />
      <Field value={text} onChange={setText} placeholder="现在看，怎么样" max={2000} multiline />
      <Row>
        <Btn small variant="primary" label="记下" busy={busy} disabled={!text.trim()} onPress={() => {
          void w5.reviseReading(readingId, { claim_idx: claimIdx, text: text.trim(), ...(feeling ? { feeling } : {}) })
          setText(''); setFeeling(null); setOpen(false)
        }} />
        <Btn small variant="ghost" label="算了" onPress={() => setOpen(false)} />
      </Row>
    </View>
  )
}
