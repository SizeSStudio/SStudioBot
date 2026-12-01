// 自己 (UnTread 4-Tab IA — Human-RSI Stage):
// Tab 1 (`惯性与功课`): Current Practice (practice.md), unified HabitLoopCard list with 耗/养 filters + 已走出的旧辙 drawer,
//   inline quick-add, and personal archive links (body / persons / chart / self/).
// Tab 2 (`它学到的`): Transparent learned notes with single-item veto & live proposal rollback (preserves all testIDs).
import { useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { Learned, Proposal, SelfItem } from '../../../../protocol/api/entities.ts'
import { LearnedRes, VetoRes } from '../../../../protocol/api/itself.ts'
import { SelfItemsRes } from '../../../../protocol/api/ledgers.ts'
import { store, usePairing, w5 } from '../../src/conn/client.ts'
import { HabitLoopCard, SelfItemQuickAdd } from '../../src/self/HabitLoopCard.tsx'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { ActionLink, Chips, Field, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, UnpairedNotice, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { learnedKind, learnedStatus } from '../../src/w5/labels.ts'
import { refRoute } from '../../src/w5/refs.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { PageEditor } from '../../src/w5ui/PageEditor.tsx'

const TABS = [{ v: 'practice', label: '惯性与功课' }, { v: 'learned', label: '它学到的' }] as const
const LOOP_FILTERS = [
  { v: 'all', label: '全部' },
  { v: 'habit', label: '习气' },
  { v: 'rhythm', label: '节律' },
  { v: 'drain', label: '耗' },
  { v: 'nourish', label: '养' },
] as const
const LEARNED_KINDS = [
  { v: '', label: '全部' }, { v: 'insight', label: '体会' }, { v: 'style', label: '说话方式' }, { v: 'reminder_pref', label: '提醒习惯' },
  { v: 'example', label: '例子' }, { v: 'memory_edit', label: '记忆改动' },
] as const

const ORDER = ['candidate', 'seeing_off', 'endorsed']

export default function Gai() {
  const paired = usePairing()
  const [tab, setTab] = useState<(typeof TABS)[number]['v']>('practice')
  return (
    <Page
      title="自己"
      subtitle="先看见，愿改再轻提 · 可回滚的个人理解档案"
      testID="gai"
      right={<ActionLink href="/self/proposals" label="提案" />}
    >
      {!paired ? <UnpairedNotice hint="连上你的主实例后，当下功课、惯性小环、耗与养以及系统学到的风格笔记都在这里透明可回滚。" /> : null}
      <Chips options={TABS} value={tab} onChange={setTab} testID="gai-tabs" />
      {tab === 'practice' ? <PracticeAndLoops paired={Boolean(paired)} /> : <LearnedList paired={Boolean(paired)} />}
    </Page>
  )
}

function PracticeAndLoops({ paired }: { paired: boolean }) {
  const [filter, setFilter] = useState<(typeof LOOP_FILTERS)[number]['v']>('all')
  const [showLetGo, setShowLetGo] = useState(false)
  const g = useGet(paired ? '/api/v1/self/items' : null, SelfItemsRes, undefined, (d) => intoStore(store, 'self_item', d.items, d.seq))
  const rows = useList(store, 'self_item')

  const byId = useMemo(() => new Map<string, SelfItem>(rows.map((r) => [r.data.id, r.data])), [rows])
  const visible = useMemo(() => rows
    .map((r) => r.data)
    .filter((it) => it.status !== 'dropped')
    .filter((it) => {
      if (filter === 'habit' || filter === 'rhythm') return it.kind === filter
      if (filter === 'drain' || filter === 'nourish') return it.side === filter
      return true
    }), [rows, filter])

  const activeItems = useMemo(() => visible
    .filter((it) => it.status === 'candidate' || it.status === 'endorsed' || it.status === 'seeing_off')
    .sort((a, b) => (ORDER.indexOf(a.status) + 99) % 99 - (ORDER.indexOf(b.status) + 99) % 99 || (b.last_seen ?? 0) - (a.last_seen ?? 0)),
  [visible])

  const archivedItems = useMemo(() => visible.filter((it) => it.status === 'let_go' || it.status === 'faded'), [visible])

  return (
    <View className="gap-4">
      {/* 1. Current Practice Hero Card */}
      <View className="rounded-2xl border border-primary/25 bg-card p-5 gap-2.5">
        <View className="flex-row items-center justify-between gap-2">
          <View className="px-2 py-0.5 rounded-md bg-success/12">
            <Text className="text-success text-[11px] font-medium">当下功课 · 不打卡、不打分</Text>
          </View>
        </View>
        {paired ? (
          <PageEditor path="self/practice.md" editable bare enabled={paired} empty="还没有写当下功课。写下这一阵最想留意的一件事，它会安静陪你，绝不唠叨。" />
        ) : (
          <Muted>配对主实例后即可在这里编辑你的当下功课。</Muted>
        )}
      </View>

      {/* 2. Unified Habit Loop Cards + Drain/Nourish Filter */}
      <View className="gap-2.5">
        <View className="flex-row items-center justify-between flex-wrap gap-2">
          <Text className="text-foreground text-[15px] font-semibold tracking-tight">惯性小环与耗与养</Text>
          <Muted>未点「认可，我想改」前，绝不在日常打扰</Muted>
        </View>
        <Chips options={LOOP_FILTERS} value={filter} onChange={setFilter} />
        {paired ? <GetLine g={g} has={activeItems.length > 0 || archivedItems.length > 0} empty="还没有观察到惯性或耗与养记录，你也可以在下方自己先写一条" /> : null}
        <View className="gap-3">
          {activeItems.map((it) => <HabitLoopCard key={it.id} it={it} byId={byId} />)}
        </View>
      </View>

      {/* 3. Archived / Let-go Drawer */}
      {archivedItems.length ? (
        <View className="rounded-xl border border-border bg-card p-4 gap-3">
          <Pressable onPress={() => setShowLetGo((s) => !s)} accessibilityRole="button" className="flex-row items-center justify-between">
            <Text className="text-foreground text-[13px] font-medium">
              {showLetGo ? '▾' : '▸'} 已走出的旧辙（{archivedItems.length} 条）· 不再拿过去的你框现在的你
            </Text>
          </Pressable>
          {showLetGo ? (
            <View className="gap-2.5">
              {archivedItems.map((it) => <HabitLoopCard key={it.id} it={it} byId={byId} />)}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 4. Quick Add */}
      <SelfItemQuickAdd paired={paired} />

      {/* 5. Personal Archive Links */}
      <Section title="更多个人档案">
        <View className="gap-2">
          <Go href="/du/self-items" label="完整习气与节律管理" hint="按状态分组管理" testID="go-self-items" />
          <Go href="/du/body" label="身体记录" hint="作息与体感" testID="go-body" />
          <Go href="/du/persons" label="人" hint="与重要关系因缘" testID="go-persons" />
          <Go href="/du/chart" label="命盘与本机档案" hint="仅存本机，可选视角" testID="go-chart" />
          <Go href="/du/pages" label="self/ 全部页面" hint="它记下的关于我的页" testID="go-self-pages" />
        </View>
      </Section>
    </View>
  )
}

function LearnedList({ paired }: { paired: boolean }) {
  const [kind, setKind] = useState<(typeof LEARNED_KINDS)[number]['v']>('')
  const [all, setAll] = useState(false)
  const g = useGet(paired ? '/api/v1/learned' : null, LearnedRes, { kind: kind || undefined, status: all ? 'all' : undefined }, (d) => {
    intoStore(store, 'learned', d.items, d.seq)
    intoStore(store, 'proposal', d.live, d.seq)
  })
  const rows = useList(store, 'learned', (r) => (!kind || r.data.kind === kind) && (all || r.data.status === 'live'))
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => b.effective_at - a.effective_at), [rows])
  const liveIds = useMemo(() => new Set(g.data?.live.map((p) => p.id) ?? []), [g.data])
  const live = useList(store, 'proposal', (r) => liveIds.has(r.data.id) && (r.data.status === 'live' || r.data.status === 'kept'))
  return (
    <View className="gap-3">
      <Muted>它从和我的来往里学到的。哪条不对就否掉：它不再用，也不会没有新依据就再提。</Muted>
      <Row wrap>
        <Chips options={LEARNED_KINDS} value={kind} onChange={setKind} />
        <Btn small variant={all ? 'primary' : 'ghost'} label="含否掉的" onPress={() => setAll((a) => !a)} />
      </Row>
      {paired ? <GetLine g={g} has={list.length + live.length > 0} empty="还没学到什么" /> : null}
      {live.length ? <Section title="在用的改动">{live.map((r) => <LiveChange key={r.data.id} p={r.data} />)}</Section> : null}
      {list.map((l) => <LearnedCard key={l.id} l={l} />)}
    </View>
  )
}

function LearnedCard({ l }: { l: Learned }) {
  const t = `learned:${l.id}`
  const { busy } = useTarget(t)
  const [why, setWhy] = useState<string | null>(null)
  return (
    <View testID="learned-card" className="rounded-xl border border-border bg-card p-3.5 gap-1.5">
      <Muted>{[learnedKind(l.kind), l.scope, learnedStatus(l.status), when(l.effective_at)].filter(Boolean).join(' · ')}</Muted>
      <Txt>{l.text}</Txt>
      {l.src.length ? <Row wrap>{l.src.slice(0, 6).map((s) => { const r = refRoute(s); return r ? <Go key={s} href={r} label={s} /> : <Muted key={s}>{s}</Muted> })}</Row> : null}
      {l.status === 'live' ? (
        why === null ? <Btn small variant="ghost" label="否掉" busy={busy} testID="learned-veto" onPress={() => setWhy('')} /> : (
          <View className="gap-1.5">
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
