// 参 (§触6.1, §参, P5 #28): the lenses — ask one now, the readings (frozen once done), and 互参 / 对不上. Reading text is
// agent output: markdown whitelist only, no HTML, no remote images.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { LensesRes, ReadingsRes } from '../../../../protocol/api/ledgers.ts'
import type { Reading } from '../../../../protocol/api/entities.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Muted, Page, Section, TargetRefusal, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { horizonName, readingStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

const HORIZONS = [{ v: '', label: '不限' }, { v: 'day', label: '今天' }, { v: 'week', label: '这周' }, { v: 'month', label: '这个月' }] as const

export default function Can() {
  const lenses = useGet('/api/v1/lenses', LensesRes)
  const [lens, setLens] = useState('')
  const [before, setBefore] = useState<string | undefined>(undefined)
  const g = useGet('/api/v1/readings', ReadingsRes, { lens: lens || undefined, before }, (d) => intoStore(store, 'reading', d.readings, d.seq))
  const rows = useList(store, 'reading', (r) => !lens || r.data.lens === lens)
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => b.ts - a.ts), [rows])
  const lensOpts = [{ v: '', label: '全部' }, ...(lenses.data?.lenses ?? []).map((l) => ({ v: l.id, label: l.name }))]
  return (
    <Page title="参" testID="can" right={<Go href="/can/crosschecks" label="互参" testID="go-crosschecks" />}>
      <Ask lenses={(lenses.data?.lenses ?? []).filter((l) => l.on && !l.unavailable)} />
      <Go href="/can/disagreements" label="对不上" hint="说的和做的、几方说法" testID="go-disagreements" />
      <Section title="解读">
        <Chips options={lensOpts} value={lens} onChange={(v) => { setLens(v); setBefore(undefined) }} />
        <GetLine g={g} has={list.length > 0} empty="还没有解读" />
        {list.map((r) => <ReadingLine key={r.id} r={r} />)}
        {g.data?.next_before ? <Btn small variant="ghost" label="更早的" onPress={() => setBefore(g.data!.next_before!)} /> : null}
      </Section>
    </Page>
  )
}

export function ReadingLine({ r }: { r: Reading }) {
  return (
    <Go href={{ pathname: '/can/reading/[id]', params: { id: r.id } }} testID="reading-row"
      label={r.question ?? `${r.lens_name ?? r.lens}${r.horizon ? ` · ${horizonName(r.horizon)}` : ''}`}
      hint={[r.lens_name ?? r.lens, r.status !== 'done' ? readingStatus(r.status) : null, when(r.ts), r.revisits.length ? `回看 ${r.revisits.length}` : null].filter(Boolean).join(' · ')} />
  )
}

function Ask({ lenses }: { lenses: { id: string; name: string; methods: string[] }[] }) {
  const [lens, setLens] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [horizon, setHorizon] = useState<'' | 'day' | 'week' | 'month'>('')
  const [msg, setMsg] = useState<string | null>(null)
  const { busy } = useTarget('reading-ask')
  if (!lenses.length) return null
  return (
    <Section title="问一个视角">
      <Chips options={lenses.map((l) => ({ v: l.id, label: l.name }))} value={lens} onChange={setLens} />
      <Field value={q} onChange={setQ} placeholder="想看什么" max={1000} multiline testID="reading-q" />
      <Chips options={HORIZONS} value={horizon} onChange={setHorizon} />
      <Row>
        <Btn variant="primary" label="问" busy={busy} disabled={!lens || !q.trim()} testID="reading-ask" onPress={() => {
          setMsg(null)
          void w5.askReading({ lens: lens!, question: q.trim(), ...(horizon ? { horizon } : {}) }).then((r) => {
            if (r.ok) { setQ(''); setMsg('排上了，好了会出现在下面') }
          })
        }} />
      </Row>
      {msg ? <Muted>{msg}</Muted> : null}
      <TargetRefusal target="reading-ask" />
      <View />
    </Section>
  )
}
