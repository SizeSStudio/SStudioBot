// The main conversation (lane console:main): 今天 (the morning brief, expandable, §触6.1 第 4 条), 等你 N, the timeline
// and the composer.
import { useMemo } from 'react'
import { Link } from 'expo-router'
import { Text, View } from 'react-native'
import { store } from '../../src/conn/client.ts'
import { Composer } from '../../src/chat/Composer.tsx'
import { Timeline } from '../../src/chat/Timeline.tsx'
import { useList } from '../../src/store/hooks.ts'
import { useViewing } from '../../src/ui/presence.tsx'

const MAIN = 'console:main'

export default function Chat() {
  const threads = useList(store, 'thread')
  const approvals = useList(store, 'approval')
  const waiting = useMemo(() => approvals.filter((a) => a.data.status === 'pending').length, [approvals])
  const main = threads.find((t) => t.data.lane === MAIN)
  useViewing(main ? `thread:${main.data.id}` : null)
  return (
    <View testID="first-screen" className="flex-1 bg-background">
      <View className="flex-row items-center gap-3 px-3 py-2 border-b border-border">
        <Text className="text-foreground font-semibold flex-1">对话</Text>
        <Link href="/today" testID="today-link" className="text-foreground text-xs underline">今天</Link>
        {waiting ? <Link href="/waiting" testID="waiting-link" className="text-destructive text-xs underline">等你 {waiting}</Link> : null}
        <Link href="/self" className="text-muted-foreground text-xs underline">它自己</Link>
      </View>
      <Timeline lane={MAIN} threadId={main?.data.id} />
      {main ? <Composer thread={main.data} /> : null}
    </View>
  )
}
