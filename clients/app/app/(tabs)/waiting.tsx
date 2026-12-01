// 等你: every pending card, oldest deadline first (snoozed ones last, marked).
import { useMemo, useState } from 'react'
import { Link } from 'expo-router'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { ApprovalsRes } from '../../../../protocol/api/read.ts'
import { store } from '../../src/conn/client.ts'
import { ApprovalCard } from '../../src/chat/ApprovalCard.tsx'
import { useList } from '../../src/store/hooks.ts'
import { Icon } from '../../src/ui/Icon'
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
      <View className="mac-drag px-5 py-3 border-b border-border flex-row items-center gap-3 bg-background">
        <Link href="/ban" asChild>
          <Pressable className="mac-no-drag flex-row items-center gap-1 px-2 py-1 -ml-2 rounded-lg hover:bg-muted">
            <View className="text-muted-foreground"><Icon name="back" size={14} /></View>
            <Text className="text-muted-foreground text-xs font-medium">办</Text>
          </Pressable>
        </Link>
        <Text className="text-foreground text-[15px] font-semibold tracking-tight flex-1">等你{pending.length ? ` · ${pending.length}` : ''}</Text>
        <View className="mac-no-drag">
          <Chips testID="waiting-tab" value={tab} onChange={setTab} options={[{ v: 'pending', label: '等你定' }, { v: 'decided', label: '处理过的' }]} />
        </View>
      </View>
      <ScrollView contentContainerClassName="py-5 px-5">
        <View className="w-full max-w-[780px] self-center gap-2">
          {tab === 'decided' ? <GetLine g={g} has={decided.length > 0} /> : null}
          {rows.length ? rows.map((a) => <ApprovalCard key={a.data.id} rec={a} />) : (
            <View className="items-center justify-center py-16 gap-2.5">
              <View className="w-10 h-10 rounded-2xl bg-secondary items-center justify-center">
                <View className="text-muted-foreground"><Icon name="check" size={18} /></View>
              </View>
              <Text className="text-foreground text-sm font-medium">{tab === 'pending' ? '没有等你定的事项' : '最近两天没有处理过的事项'}</Text>
              <Text className="text-muted-foreground text-xs">需要你拍板的发送、计划与请求都会第一时间出现在这里。</Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  )
}
