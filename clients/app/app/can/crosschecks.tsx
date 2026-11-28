// 参 › 互参 (P5 #51, §参2): facts, lenses, body, others' words and mine side by side, frozen when written; I add how it
// sat with me. Agent text: markdown whitelist only.
import { useMemo, useState } from 'react'
import { CrosschecksRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Go, Page } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { feelingName } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

const KINDS = [
  { v: '', label: '全部' }, { v: 'matter', label: '事' }, { v: 'outlook', label: '前瞻' }, { v: 'review', label: '复盘' },
  { v: 'habit', label: '习气' }, { v: 'relation', label: '关系' }, { v: 'body', label: '身体' }, { v: 'ad_hoc', label: '临时' },
] as const

export default function Crosschecks() {
  const [kind, setKind] = useState<(typeof KINDS)[number]['v']>('')
  const [before, setBefore] = useState<string | undefined>(undefined)
  const g = useGet('/api/v1/crosschecks', CrosschecksRes, { kind: kind || undefined, before }, (d) => intoStore(store, 'crosscheck', d.crosschecks, d.seq))
  const rows = useList(store, 'crosscheck', (r) => !kind || r.data.kind === kind)
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => b.ts - a.ts), [rows])
  return (
    <Page title="互参" back={{ href: '/can', label: '参' }} testID="crosschecks" right={<Go href="/can/disagreements" label="对不上" />}>
      <Chips options={KINDS} value={kind} onChange={(v) => { setKind(v); setBefore(undefined) }} />
      <GetLine g={g} has={list.length > 0} empty="还没有" />
      {list.map((c) => (
        <Go key={c.id} href={{ pathname: '/can/crosscheck/[id]', params: { id: c.id } }} testID="crosscheck-row"
          label={c.question ?? c.kind} hint={[when(c.ts), c.disputes.length ? `${c.disputes.length} 处说不清` : null, c.feeling ? feelingName(c.feeling) : null].filter(Boolean).join(' · ')} />
      ))}
      {g.data?.next_before ? <Btn small variant="ghost" label="更早的" onPress={() => setBefore(g.data!.next_before!)} /> : null}
    </Page>
  )
}
