// 读 › 它看我 (P5 #27, §改1): reuses shared HabitLoopCard & SelfItemQuickAdd so state-machine logic lives in one place.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import type { SelfItem } from '../../../../protocol/api/entities.ts'
import { SelfItemsRes } from '../../../../protocol/api/ledgers.ts'
import { store, usePairing } from '../../src/conn/client.ts'
import { HabitLoopCard, SelfItemQuickAdd } from '../../src/self/HabitLoopCard.tsx'
import { useList } from '../../src/store/hooks.ts'
import { Chips, GetLine, Go, Page, Section } from '../../src/ui/page.tsx'
import { intoStore } from '../../src/w5/fetch.ts'
import { selfStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

const KINDS = [{ v: 'habit', label: '习气' }, { v: 'rhythm', label: '节律' }] as const
const ORDER = ['candidate', 'endorsed', 'seeing_off', 'faded', 'let_go', 'dropped']

export default function SelfItems() {
  const paired = usePairing()
  const [kind, setKind] = useState<'habit' | 'rhythm'>('habit')
  const g = useGet(paired ? '/api/v1/self/items' : null, SelfItemsRes, { kind }, (d) => intoStore(store, 'self_item', d.items, d.seq))
  const rows = useList(store, 'self_item', (r) => r.data.kind === kind)
  const groups = useMemo(() => {
    const m = new Map<string, SelfItem[]>()
    for (const r of rows) (m.get(r.data.status) ?? m.set(r.data.status, []).get(r.data.status)!).push(r.data)
    return [...m.entries()].sort((a, b) => (ORDER.indexOf(a[0]) + 99) % 99 - (ORDER.indexOf(b[0]) + 99) % 99)
  }, [rows])
  const byId = useMemo(() => new Map(rows.map((r) => [r.data.id, r.data])), [rows])
  return (
    <Page title="它看我" back={{ href: '/gai', label: '自己' }} testID="self-items" right={<Go href="/can/disagreements" label="对不上" />}>
      <Chips options={KINDS} value={kind} onChange={setKind} />
      <SelfItemQuickAdd paired={Boolean(paired)} lockedKind={kind} />
      <GetLine g={g} has={rows.length > 0} empty="还没有" />
      {groups.map(([status, items]) => (
        <Section key={status} title={`${selfStatus(status)}（${items.length}）`}>
          <View className="gap-2.5">
            {items.map((it) => <HabitLoopCard key={it.id} it={it} byId={byId} />)}
          </View>
        </Section>
      ))}
    </Page>
  )
}
