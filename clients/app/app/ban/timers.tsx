// 办 › 提醒 (P5 #55): 到点再看一眼 (timer kind followup). Timers have no list route: they come with the stream (once the
// W5 hub views send them) and with 今天 (GET /morning: the ones due today).
import { useMemo } from 'react'
import { Link } from 'expo-router'
import { View } from 'react-native'
import { MorningRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { GetLine, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { timerStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Timers() {
  const g = useGet('/api/v1/morning', MorningRes, undefined, (d) => intoStore(store, 'timer', d.timers, d.seq))
  const rows = useList(store, 'timer', (r) => r.data.kind === 'followup')
  const [pending, past] = useMemo(() => {
    const all = rows.map((r) => r.data)
    return [all.filter((t) => t.status === 'pending').sort((a, b) => a.due_at - b.due_at), all.filter((t) => t.status !== 'pending').sort((a, b) => b.due_at - a.due_at).slice(0, 30)]
  }, [rows])
  return (
    <Page title="提醒" back={{ href: '/ban', label: '办' }} testID="timers">
      <Muted>到点它会再提一次。要加提醒，在对话里说「X 点提醒我…」。</Muted>
      <GetLine g={g} has={rows.length > 0} empty="没有等着的提醒" />
      {pending.map((t) => (
        <View key={t.id} testID="timer-row" className="rounded-lg border border-border p-3 gap-1">
          <Txt>{t.note ?? '再看一眼'}</Txt>
          <Muted>{[when(t.due_at), t.created_by === 'agent' ? '它定的' : '我定的', t.matter_id ? `事 ${t.matter_id}` : ''].filter(Boolean).join(' · ')}</Muted>
          {t.task_id ? <Link href={{ pathname: '/task/[id]', params: { id: t.task_id } }} className="text-foreground underline text-xs">任务</Link> : null}
        </View>
      ))}
      {past.length ? <Section title="过去的">{past.map((t) => <Muted key={t.id}>{when(t.due_at)} · {timerStatus(t.status)} · {t.note ?? ''}</Muted>)}</Section> : null}
    </Page>
  )
}
