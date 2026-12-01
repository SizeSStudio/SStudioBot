// 回看 (UnTread 4-Tab IA): frozen Outlooks + Multi-Lens Cross-Checks + Timeline & Reviews entry points.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { CrosschecksRes, DisagreementsRes, OutlooksRes } from '../../../../protocol/api/ledgers.ts'
import { store, usePairing } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { ActionLink, Chips, GetLine, Go, Muted, Page, Section, UnpairedNotice } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { disagreementCount } from '../../src/w5/disagree.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { feelingName, horizonName } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { OutlookCard } from '../../src/w5ui/Outlook.tsx'

const HORIZONS = [{ v: 'day', label: '今天' }, { v: 'week', label: '这周' }, { v: 'month', label: '这个月' }] as const

export default function Jue() {
  const paired = usePairing()
  const [horizon, setHorizon] = useState<'day' | 'week' | 'month'>('week')
  const g = useGet(paired ? '/api/v1/outlooks' : null, OutlooksRes, undefined, (d) => intoStore(store, 'outlook', d.outlooks, d.seq))
  const cc = useGet(paired ? '/api/v1/crosschecks' : null, CrosschecksRes, undefined, (d) => intoStore(store, 'crosscheck', d.crosschecks, d.seq))
  const dg = useGet(paired ? '/api/v1/disagreements' : null, DisagreementsRes)
  const dgCount = disagreementCount(dg.data)

  const rows = useList(store, 'outlook', (r) => r.data.horizon === horizon)
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : a.ts - b.ts)), [rows])
  const period = list[0]?.period

  const ccRows = useList(store, 'crosscheck')
  const crosschecks = useMemo(() => ccRows.map((r) => r.data).sort((a, b) => b.ts - a.ts).slice(0, 3), [ccRows])

  return (
    <Page
      title="回看"
      subtitle="前瞻写入即冻结 · 真实时间线 · 多视角互参对照"
      testID="jue"
      right={<ActionLink href="/jue/reviews" label="复盘" testID="go-reviews" />}
    >
      {!paired ? <UnpairedNotice hint="连上你的主实例后，日/周/月前瞻、自动沉淀的行为时间线和多视角互参对照会呈现于此。" /> : null}

      <Section title="前瞻与事后对照">
        <Chips options={HORIZONS} value={horizon} onChange={setHorizon} />
        {paired ? <GetLine g={g} has={list.length > 0} empty={`${horizonName(horizon)}还没有前瞻`} /> : null}
        {period ? <Muted>{period}</Muted> : null}
        {list.filter((o) => o.period === period).map((o) => <OutlookCard key={o.id} o={o} />)}
      </Section>

      <Section
        title="多视角互参对照"
        right={<ActionLink href="/can/crosschecks" label="全部互参" testID="go-crosschecks" />}
      >
        <Muted>事实记录、精力节律、可选本机视角与你的原话并排对照，只摆差异，不替你下结论。</Muted>
        {paired ? <GetLine g={cc} has={crosschecks.length > 0} empty="还没有互参记录" /> : null}
        <View className="gap-2">
          {crosschecks.map((c) => (
            <Go
              key={c.id}
              href={{ pathname: '/can/crosscheck/[id]', params: { id: c.id } }}
              testID="crosscheck-row"
              label={c.question ?? c.kind}
              hint={[when(c.ts), c.disputes.length ? `${c.disputes.length} 处对不上` : null, c.feeling ? feelingName(c.feeling) : null].filter(Boolean).join(' · ')}
            />
          ))}
        </View>
      </Section>

      <Section title="时间线与视角入口">
        <View className="gap-2">
          <Go href="/du/timeline" label="真实时间线" hint="按天、按类、记下当时感受" testID="go-timeline" />
          <Go href="/can/disagreements" label="对不上" hint={dgCount > 0 ? `${dgCount} 处，等我看` : '说的和做的、几方说法差异'} testID="go-disagreements" />
          <Go href="/can" label="问一个视角" hint="按需调用已开启的本机 Lens" />
        </View>
      </Section>
    </Page>
  )
}
