// 等你: every pending card, oldest deadline first (snoozed ones last, marked). The cards are the same as in the
// timeline; this is just all of them in one place. 「处理过的」 (P5 #7): what was decided lately, from
// GET /approvals?status=decided.
import { useMemo, useState } from 'react'
import { Link } from 'expo-router'
import { ScrollView, Text, View } from 'react-native'
import { ApprovalsRes } from '../../../../protocol/api/read.ts'
import { store } from '../../src/conn/client.ts'
import { ApprovalCard } from '../../src/chat/ApprovalCard.tsx'
import { useList } from '../../src/store/hooks.ts'
import { Chips, GetLine } from '../../src/ui/page.tsx'
import { intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

const DAY = 86_400_000

export default function Waiting() {
  const [tab, setTab] = useState<'pending' | 'decided'>('pending')
  const all = useList(store, 'approval')
  const g = useGet(tab === 'decided' ? '/api/v1/approvals' : null, ApprovalsRes, { status: 'decided' }, (d) => intoStore(store, 'approval', d.approvals, d.seq))
  const pending = useMemo(() => all.filter((a) => a.data.status === 'pending').sort((a, b) =>
    Number(!!a.data.snooze) - Number(!!b.data.snooze) || (a.data.expires_at ?? Infinity) - (b.data.expires_at ?? Infinity) || a.data.ts - b.data.ts), [all])
  const decided = useMemo(() => {
    const since = Date.now() - 2 * DAY
    return all.filter((a) => a.data.status !== 'pending' && (a.data.decided_at ?? a.data.ts) >= since).sort((a, b) => (b.data.decided_at ?? b.data.ts) - (a.data.decided_at ?? a.data.ts))
  }, [all])
  const rows = tab === 'pending' ? pending : decided
  return (
    <View testID="waiting" className="flex-1 bg-background">
      <View className="px-3 py-2 border-b border-border flex-row items-center gap-3">
        <Link href="/ban" className="text-muted-foreground">‹ 办</Link>
        <Text className="text-foreground font-semibold flex-1">等你{pending.length ? ` ${pending.length}` : ''}</Text>
        <Chips testID="waiting-tab" value={tab} onChange={setTab} options={[{ v: 'pending', label: '等你定' }, { v: 'decided', label: '处理过的' }]} />
      </View>
      <ScrollView contentContainerClassName="py-2">
        {tab === 'decided' ? <View className="px-3"><GetLine g={g} has={decided.length > 0} /></View> : null}
        {rows.length ? rows.map((a) => <ApprovalCard key={a.data.id} rec={a} />) : (
          <Text className="text-muted-foreground p-6 text-center">{tab === 'pending' ? '没有等你定的' : '最近两天没有处理过的'}</Text>
        )}
      </ScrollView>
    </View>
  )
}
