// 它自己 › 提案 (P5 #34, #35, #49): improve proposals (open ones first; held = what I said and what I do differ),
// the weekly 体检 numbers they work from, and 不再提的 — everything I said 不要了 to, each one I can lift.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { DismissalsRes } from '../../../../protocol/api/ledgers.ts'
import { HealthRes, ProposalsRes } from '../../../../protocol/api/itself.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { dismissalKind, dismissalStatus, proposalStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

const TABS = [{ v: 'open', label: '在等的' }, { v: 'all', label: '全部' }, { v: 'health', label: '体检' }, { v: 'dismissed', label: '不再提的' }] as const
const OPEN = new Set(['proposed', 'held', 'approved', 'live'])

type Tab = (typeof TABS)[number]['v']
const isTab = (t: unknown): t is Tab => TABS.some((x) => x.v === t)

export default function Proposals() {
  // `?tab=dismissed` is where a dismissal:<id> ref opens (refs.ts)
  const q = useLocalSearchParams<{ tab?: string }>()
  const [tab, setTab] = useState<Tab>(isTab(q.tab) ? q.tab : 'open')
  return (
    <Page title="提案" back={{ href: '/self', label: '它自己' }} testID="proposals">
      <Chips options={TABS} value={tab} onChange={setTab} />
      {tab === 'health' ? <Health /> : tab === 'dismissed' ? <Dismissals /> : <List all={tab === 'all'} />}
    </Page>
  )
}

function List({ all }: { all: boolean }) {
  const g = useGet('/api/v1/proposals', ProposalsRes, { status: all ? 'all' : 'open' }, (d) => intoStore(store, 'proposal', d.proposals, d.seq))
  const rows = useList(store, 'proposal', (r) => all || OPEN.has(r.data.status))
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => Number(OPEN.has(b.status)) - Number(OPEN.has(a.status)) || (b.ts ?? 0) - (a.ts ?? 0)), [rows])
  return (
    <>
      <GetLine g={g} has={list.length > 0} empty="没有提案" />
      {list.map((p) => (
        <Go key={p.id} href={{ pathname: '/self/proposal/[id]', params: { id: p.id } }} testID="proposal-row"
          label={p.problem ?? p.target} hint={[p.tier, proposalStatus(p.status), p.target, p.ts ? when(p.ts) : null].filter(Boolean).join(' · ')} />
      ))}
    </>
  )
}

function Health() {
  const [weeks, setWeeks] = useState<'8' | '16' | '26'>('8')
  const g = useGet('/api/v1/health', HealthRes, { weeks })
  const d = g.data
  return (
    <>
      <Chips options={[{ v: '8', label: '8 周' }, { v: '16', label: '16 周' }, { v: '26', label: '半年' }] as const} value={weeks} onChange={setWeeks} />
      <GetLine g={g} has={!!d?.metrics.length} empty="还没有体检数" />
      {d?.metrics.map((m) => {
        const vals = d.weeks.map((w) => w.values[m.key] ?? null)
        const last = vals[vals.length - 1], prev = vals[vals.length - 2]
        const trend = last !== null && last !== undefined && prev !== null && prev !== undefined && last !== prev
          ? ((last > prev) === (m.better === 'up') ? '变好' : m.better ? '变差' : '') : ''
        return (
          <View key={m.key} testID="health-row" className="gap-0.5 border-b border-border pb-1">
            <Row><Txt>{m.label}</Txt><View className="flex-1" /><Muted>{trend}</Muted></Row>
            <Muted>{d.weeks.map((w) => `${w.week.slice(-3)}:${w.values[m.key] ?? '—'}`).join('  ')}</Muted>
          </View>
        )
      })}
    </>
  )
}

function Dismissals() {
  const [status, setStatus] = useState<'' | 'active' | 'lifted'>('')
  const g = useGet('/api/v1/dismissals', DismissalsRes, { status: status || undefined })
  return (
    <>
      <Muted>说过「不要了」的都在这里；恢复后，同样的东西可以再提。</Muted>
      <Chips options={[{ v: '', label: '全部' }, { v: 'active', label: '不再提' }, { v: 'lifted', label: '恢复了' }] as const} value={status} onChange={setStatus} />
      <GetLine g={g} has={!!g.data?.dismissals.length} empty="没有" />
      {g.data?.dismissals.map((d) => <DismissalRow key={d.id} d={d} onDone={g.reload} />)}
    </>
  )
}

function DismissalRow({ d, onDone }: { d: { id: string; ts: number; kind: string; text: string; reason: string | null; status: string; reraised_at: number | null }; onDone: () => void }) {
  const t = `dismissal:${d.id}`
  const { busy } = useTarget(t)
  return (
    <Section>
      <Muted>{dismissalKind(d.kind)} · {when(d.ts)} · {dismissalStatus(d.status)}{d.reraised_at ? ` · ${when(d.reraised_at)} 又提过` : ''}</Muted>
      <Txt>{d.text}</Txt>
      {d.reason ? <Muted>为什么：{d.reason}</Muted> : null}
      {d.status !== 'lifted' ? <Btn small label="恢复" busy={busy} testID="dismissal-lift" onPress={() => void w5.liftDismissal(d.id).then((r) => { if (r.ok) onDone() })} /> : null}
      <TargetRefusal target={t} />
    </Section>
  )
}
