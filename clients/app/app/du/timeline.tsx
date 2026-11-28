// 读 › 时间线 (P5 #13, #14, #25): what happened, by day, filtered by kind and domain (GET /timeline, at most 93 days a
// call); 记一句 (POST /notes, optimistic: it shows at once as 刚记的); 导入 opens the import page. Personal content:
// memory only, like everything here.
import { useMemo, useState } from 'react'
import { Link } from 'expo-router'
import { Text, View } from 'react-native'
import { TimelineRes, type LifeLine } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Muted, Page, Section, TargetRefusal } from '../../src/ui/page.tsx'
import { addDays, byDay, clampRange, daysBetween, hhmm, localDate } from '../../src/w5/dates.ts'
import { domainName, lineKind } from '../../src/w5/labels.ts'
import { refRoute } from '../../src/w5/refs.ts'
import { useGet } from '../../src/w5/useGet.ts'

type Domain = 'all' | 'work' | 'family' | 'friends' | 'body' | 'mind'
const DOMAINS: { v: Domain; label: string }[] = [{ v: 'all', label: '全部' }, ...(['work', 'family', 'friends', 'body', 'mind'] as const).map((v) => ({ v, label: domainName(v) }))]
const SPANS = [{ v: '7', label: '一周' }, { v: '30', label: '一个月' }, { v: '93', label: '三个月' }] as const

export default function Timeline() {
  const [to, setTo] = useState(() => localDate(Date.now()))
  const [span, setSpan] = useState<'7' | '30' | '93'>('7')
  const [domain, setDomain] = useState<Domain>('all')
  const [kind, setKind] = useState<string>('all')
  const range = clampRange(addDays(to, -(Number(span) - 1)), to)
  const g = useGet('/api/v1/timeline', TimelineRes, { ...range, domain: domain === 'all' ? undefined : domain, kind: kind === 'all' ? undefined : kind })
  const notes = useList(store, 'note', (r) => r.data.id.startsWith('op:') || !!r.pending)
  const days = useMemo(() => byDay(g.data?.lines ?? []), [g.data])
  const kinds = useMemo(() => [{ v: 'all', label: '全部' }, ...Object.entries(g.data?.kinds ?? {}).map(([k, n]) => ({ v: k, label: `${lineKind(k)} ${n}` }))], [g.data])
  return (
    <Page title="时间线" back={{ href: '/du', label: '读' }} testID="timeline">
      <NoteBox onSaved={g.reload} />
      {notes.length ? <Section title="刚记的">{notes.map((n) => <Muted key={n.data.id}>{n.data.text}{n.pending ? '（在记）' : ''}</Muted>)}</Section> : null}
      <Go href="/du/imports" label="导入" hint="把别处的聊天、笔记带进来" testID="go-imports" />
      <Chips value={span} onChange={setSpan} options={SPANS} />
      <Row>
        <Btn small variant="ghost" label="‹ 往前" onPress={() => setTo(addDays(range.from, -1))} />
        <Text className="text-muted-foreground text-xs flex-1 text-center">{range.from} — {range.to}</Text>
        {to !== localDate(Date.now()) ? <Btn small variant="ghost" label="往后 ›" onPress={() => { const t = addDays(to, Number(span)), today = localDate(Date.now()); setTo(daysBetween(t, today) < 0 ? today : t) }} /> : null}
      </Row>
      <Chips value={domain} onChange={setDomain} options={DOMAINS} />
      <Chips value={kind} onChange={setKind} options={kinds} />
      <GetLine g={g} has={days.length > 0} empty="这段时间没有" />
      {days.map((d) => (
        <Section key={d.date} title={d.date}>
          {d.rows.map((l, i) => <Line key={`${l.ref}-${i}`} l={l} />)}
        </Section>
      ))}
    </Page>
  )
}

function Line({ l }: { l: LifeLine }) {
  const r = refRoute(l.ref)
  const meta = [hhmm(l.ts), lineKind(l.kind), domainName(l.domain), l.place, l.people.join('、')].filter(Boolean).join(' · ')
  return (
    <View testID="life-line" className="gap-0.5">
      <Muted>{meta}</Muted>
      {r ? <Link href={r as never} className="text-foreground text-sm">{l.text}</Link> : <Text selectable className="text-foreground text-sm">{l.text}</Text>}
    </View>
  )
}

function NoteBox({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState('')
  const [domain, setDomain] = useState<Domain>('all')
  const [people, setPeople] = useState('')
  const save = () => {
    const t = text.trim()
    if (!t) return
    const ps = people.split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 20)
    void w5.addNote({ text: t, ...(domain !== 'all' ? { domain } : {}), ...(ps.length ? { people: ps } : {}) }).then((r) => { if (r.ok) onSaved() })
    setText(''); setPeople('')
  }
  return (
    <Section title="记一句">
      <Field value={text} onChange={setText} placeholder="刚发生的、想到的" multiline max={4000} testID="note-text" />
      <Chips value={domain} onChange={setDomain} options={DOMAINS.map((d) => (d.v === 'all' ? { ...d, label: '不分' } : d))} />
      <Field value={people} onChange={setPeople} placeholder="和谁（可不填，逗号分开）" max={600} />
      <Btn variant="primary" label="记下" disabled={!text.trim()} onPress={save} testID="note-save" />
      <TargetRefusal target="notes" />
    </Section>
  )
}
