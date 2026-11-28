// 办 › 事 › 话头 (P5 #19): recent topics with no matter yet; open one to see its events and put them under a matter
// (POST /topics/link, a matter op).
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { TopicRes, TopicsRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { EventRow } from '../../src/w5ui/EventRow.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Topics() {
  const [days, setDays] = useState<'7' | '14' | '30'>('14')
  const [open, setOpen] = useState<string | null>(null)
  const g = useGet('/api/v1/topics', TopicsRes, { days })
  return (
    <Page title="话头" back={{ href: '/ban/matters', label: '事' }} testID="topics">
      <Chips value={days} onChange={setDays} options={[{ v: '7', label: '7 天' }, { v: '14', label: '14 天' }, { v: '30', label: '30 天' }]} />
      <GetLine g={g} has={!!g.data?.topics.length} empty="没有没归到事的话头" />
      {g.data?.topics.map((t) => (
        <View key={t.topic} className="gap-2">
          <Pressable testID="topic-row" onPress={() => setOpen(open === t.topic ? null : t.topic)} className="rounded-lg border border-border p-3 gap-1">
            <Txt>{t.topic}</Txt>
            <Muted>{`${t.n} 条 · ${t.places} 处${t.open ? ` · ${t.open} 件没完` : ''} · ${when(t.last)}${t.where.length ? ` · ${t.where.slice(0, 3).join('、')}` : ''}`}</Muted>
          </Pressable>
          {open === t.topic ? <TopicDetail topic={t.topic} onLinked={() => { setOpen(null); g.reload() }} /> : null}
        </View>
      ))}
    </Page>
  )
}

function TopicDetail({ topic, onLinked }: { topic: string; onLinked: () => void }) {
  const g = useGet('/api/v1/topics/events', TopicRes, { t: topic }, (d) => intoStore(store, 'event', d.events, d.seq))
  const [mid, setMid] = useState('')
  const target = `topic:${topic}`
  const { busy } = useTarget(target)
  return (
    <Section>
      <GetLine g={g} has={!!g.data} />
      {g.data?.events.map((e) => <EventRow key={e.id} e={store.get('event', e.id)?.data ?? e} />)}
      <Row>
        <View className="flex-1"><Field value={mid} onChange={setMid} placeholder="挂到哪件事（编号）" testID="topic-matter" /></View>
        <Btn label="挂上" busy={busy} disabled={!/^\d+$/.test(mid.trim())} testID="topic-link" onPress={() => void w5.linkTopic(topic, Number(mid.trim())).then((r) => { if (r.ok) onLinked() })} />
      </Row>
      <TargetRefusal target={target} />
    </Section>
  )
}
