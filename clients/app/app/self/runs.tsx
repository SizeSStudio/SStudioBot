// 它自己 › 运行 (P5 #9, #10): every lane's runs, newest first — lanes with a thread read better there; this also covers
// triage, draft, outlet and the rest.
import { useMemo, useState } from 'react'
import { RunsRes } from '../../../../protocol/api/itself.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn } from '../../src/ui/kit.tsx'
import { Field, GetLine, Go, Page } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

const STATUS: Record<string, string> = { running: '在跑', done: '完了', failed: '失败', aborted: '停了', interrupted: '被打断' }

export default function Runs() {
  const [lane, setLane] = useState('')
  const [before, setBefore] = useState<string | undefined>(undefined)
  const g = useGet('/api/v1/runs', RunsRes, { lane: lane.trim() || undefined, before }, (d) => intoStore(store, 'run', d.runs, d.seq))
  const rows = useList(store, 'run', (r) => !lane.trim() || r.data.lane === lane.trim())
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => (b.started ?? 0) - (a.started ?? 0)).slice(0, 300), [rows])
  return (
    <Page title="运行" back={{ href: '/self', label: '它自己' }} testID="runs">
      <Field value={lane} onChange={(v) => { setLane(v); setBefore(undefined) }} placeholder="只看某条 lane（比如 triage）" max={200} />
      <GetLine g={g} has={list.length > 0} empty="没有" />
      {list.map((r) => (
        <Go key={r.id} href={{ pathname: '/self/run/[id]', params: { id: r.id } }} testID="run-row"
          label={`${r.lane ?? '—'} · ${r.role ?? ''}`} hint={[STATUS[r.status] ?? r.status, r.tier, r.started ? when(r.started) : null].filter(Boolean).join(' · ')} />
      ))}
      {g.data?.next_before ? <Btn small variant="ghost" label="更早的" onPress={() => setBefore(g.data!.next_before!)} /> : null}
    </Page>
  )
}
