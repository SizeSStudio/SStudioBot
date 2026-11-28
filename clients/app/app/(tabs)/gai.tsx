// 改 (§触6.1, §改, §进3.2): what it learned — each one I can veto (P5 #50); changes that are live now (vetoing one is
// rolling it back); and 功课, my practice page (P5 #52). Learned text is agent output: plain text.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import type { Learned, Proposal } from '../../../../protocol/api/entities.ts'
import { LearnedRes, VetoRes } from '../../../../protocol/api/itself.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { learnedKind, learnedStatus } from '../../src/w5/labels.ts'
import { refRoute } from '../../src/w5/refs.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { PageEditor } from '../../src/w5ui/PageEditor.tsx'

const TABS = [{ v: 'learned', label: '学到的' }, { v: 'practice', label: '功课' }] as const
const KINDS = [
  { v: '', label: '全部' }, { v: 'insight', label: '体会' }, { v: 'style', label: '说话方式' }, { v: 'reminder_pref', label: '提醒习惯' },
  { v: 'example', label: '例子' }, { v: 'memory_edit', label: '记忆改动' },
] as const

export default function Gai() {
  const [tab, setTab] = useState<(typeof TABS)[number]['v']>('learned')
  return (
    <Page title="改" testID="gai" right={<Go href="/self/proposals" label="提案" />}>
      <Chips options={TABS} value={tab} onChange={setTab} testID="gai-tabs" />
      {tab === 'learned' ? <LearnedList /> : <PageEditor path="practice.md" editable empty="还没有功课。写下想练的，它会照着提醒和复盘。" />}
    </Page>
  )
}

function LearnedList() {
  const [kind, setKind] = useState<(typeof KINDS)[number]['v']>('')
  const [all, setAll] = useState(false)
  const g = useGet('/api/v1/learned', LearnedRes, { kind: kind || undefined, status: all ? 'all' : undefined }, (d) => {
    intoStore(store, 'learned', d.items, d.seq)
    intoStore(store, 'proposal', d.live, d.seq)
  })
  const rows = useList(store, 'learned', (r) => (!kind || r.data.kind === kind) && (all || r.data.status === 'live'))
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => b.effective_at - a.effective_at), [rows])
  const liveIds = useMemo(() => new Set(g.data?.live.map((p) => p.id) ?? []), [g.data])
  const live = useList(store, 'proposal', (r) => liveIds.has(r.data.id) && (r.data.status === 'live' || r.data.status === 'kept'))
  return (
    <>
      <Muted>它从和我的来往里学到的。哪条不对就否掉：它不再用，也不会没有新依据就再提。</Muted>
      <Row wrap>
        <Chips options={KINDS} value={kind} onChange={setKind} />
        <Btn small variant={all ? 'primary' : 'ghost'} label="含否掉的" onPress={() => setAll((a) => !a)} />
      </Row>
      <GetLine g={g} has={list.length + live.length > 0} empty="还没学到什么" />
      {live.length ? <Section title="在用的改动">{live.map((r) => <LiveChange key={r.data.id} p={r.data} />)}</Section> : null}
      {list.map((l) => <LearnedCard key={l.id} l={l} />)}
    </>
  )
}

function LearnedCard({ l }: { l: Learned }) {
  const t = `learned:${l.id}`
  const { busy } = useTarget(t)
  const [why, setWhy] = useState<string | null>(null)
  return (
    <View testID="learned-card" className="rounded-lg border border-border p-3 gap-1">
      <Muted>{[learnedKind(l.kind), l.scope, learnedStatus(l.status), when(l.effective_at)].filter(Boolean).join(' · ')}</Muted>
      <Txt>{l.text}</Txt>
      {l.src.length ? <Row wrap>{l.src.slice(0, 6).map((s) => { const r = refRoute(s); return r ? <Go key={s} href={r} label={s} /> : <Muted key={s}>{s}</Muted> })}</Row> : null}
      {l.status === 'live' ? (
        why === null ? <Btn small variant="ghost" label="否掉" busy={busy} testID="learned-veto" onPress={() => setWhy('')} /> : (
          <View className="gap-1">
            <Field value={why} onChange={setWhy} placeholder="为什么不对（可以不写）" max={1000} />
            <Row>
              <Btn small variant="destructive" label="否掉" busy={busy} testID="learned-veto-confirm" onPress={() => {
                void w5.veto(l.id, why.trim() || undefined).then((r) => {
                  const p = r.ok ? VetoRes.safeParse(r.body) : null
                  if (p?.success) store.current('learned', p.data.learned)
                  if (r.ok) setWhy(null)
                })
              }} />
              <Btn small variant="ghost" label="算了" onPress={() => setWhy(null)} />
            </Row>
          </View>
        )
      ) : null}
      <TargetRefusal target={t} />
    </View>
  )
}

function LiveChange({ p }: { p: Proposal }) {
  const t = `proposal:${p.id}`
  const { busy } = useTarget(t)
  const [confirm, ask] = useConfirm()
  return (
    <View className="gap-1 border-b border-border pb-2">
      <Go href={{ pathname: '/self/proposal/[id]', params: { id: p.id } }} label={p.change ?? p.problem ?? p.target} hint={p.target} />
      {p.applied_at ? <Muted>上线 {when(p.applied_at)}{p.review_due ? ` · ${when(p.review_due)} 复查` : ''}</Muted> : null}
      <Btn small variant="ghost" label="否掉（回滚）" busy={busy} onPress={() => ask('回滚这个改动？', () => void w5.decideProposal(p.id, { action: 'rollback' }))} />
      {confirm}
      <TargetRefusal target={t} />
    </View>
  )
}
