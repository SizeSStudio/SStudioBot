// 办 (§触6.1): what waits on me and what is going on — 等你, 任务, 线程, 收件 (events), 事, 每日整理, 话头, 建议, 提醒.
import { useMemo } from 'react'
import { MattersRes, TidyRes } from '../../../../protocol/api/ledgers.ts'
import { store } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Go, Page } from '../../src/ui/page.tsx'
import { intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Ban() {
  const approvals = useList(store, 'approval')
  const tasks = useList(store, 'task')
  const tidy = useList(store, 'tidy', (r) => r.data.status === 'pending' || r.data.status === 'shown')
  const sugg = useList(store, 'suggestion', (r) => r.data.status === 'new')
  const timers = useList(store, 'timer', (r) => r.data.status === 'pending')
  useGet('/api/v1/tidy', TidyRes, undefined, (d) => intoStore(store, 'tidy', d.items, d.seq))
  const m = useGet('/api/v1/matters', MattersRes)
  const waiting = useMemo(() => approvals.filter((a) => a.data.status === 'pending').length, [approvals])
  const you = useMemo(() => tasks.filter((t) => t.data.status === 'needs_you' || t.data.status === 'waiting_approval').length, [tasks])
  return (
    <Page title="办" testID="ban">
      <Go href="/waiting" label="等你" hint={waiting ? `${waiting} 张` : '没有'} testID="go-waiting" />
      <Go href="/tasks" label="任务" hint={you ? `${you} 个要我` : undefined} testID="go-tasks" />
      <Go href="/threads" label="线程" testID="go-threads" />
      <Go href="/ban/events" label="收件" hint="要回、要拍板的事件" testID="go-events" />
      <Go href="/ban/matters" label="事" hint={m.data ? `${m.data.matters.length} 件开着` : undefined} testID="go-matters" />
      <Go href="/ban/tidy" label="每日整理" hint={tidy.length ? `${tidy.length} 个待整理` : undefined} testID="go-tidy" />
      <Go href="/ban/topics" label="话头" hint="还没归到事的" testID="go-topics" />
      <Go href="/ban/suggestions" label="建议" hint={sugg.length ? `${sugg.length} 条新的` : undefined} testID="go-suggestions" />
      <Go href="/ban/timers" label="提醒" hint={timers.length ? `${timers.length} 个等着` : undefined} testID="go-timers" />
    </Page>
  )
}
