// 它自己 › 定时 (P5 #5, #32): jobs.yaml with next and last run; the failing ones first; 重跑 / 现在跑. When and whether
// they run is edited in the jobs.yaml form (配置).
import { useEffect } from 'react'
import { View } from 'react-native'
import { JobsRes, RunNowRes } from '../../../../protocol/api/itself.ts'
import { w5 } from '../../src/conn/client.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { GetLine, Go, Muted, Page, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Jobs() {
  const g = useGet('/api/v1/jobs', JobsRes)
  const jobs = [...(g.data?.jobs ?? [])].sort((a, b) => Number(b.failing) - Number(a.failing) || (a.next ?? Infinity) - (b.next ?? Infinity))
  // "run now" answers before the job ends: read again while one is running, so its result shows up here
  const running = jobs.some((j) => j.last?.outcome === 'started' && Date.now() - j.last.at < 10 * 60_000)
  const { data, reload } = g
  useEffect(() => {
    if (!running) return
    const t = setTimeout(reload, 3000)
    return () => clearTimeout(t)
  }, [running, data, reload])
  return (
    <Page title="定时" back={{ href: '/self', label: '它自己' }} testID="jobs" right={<Go href={{ pathname: '/self/config/[file]', params: { file: 'jobs.yaml' } }} label="改 jobs.yaml" />}>
      <GetLine g={g} has={jobs.length > 0} empty="没有定时任务" />
      {jobs.map((j) => <JobRow key={j.name} j={j} onRan={g.reload} />)}
    </Page>
  )
}

function JobRow({ j, onRan }: { j: { name: string; when: string | null; enabled: boolean; next: number | null; last: { at: number; outcome: string; err?: string } | null; failing: boolean }; onRan: () => void }) {
  const t = `job:${j.name}`
  const { busy } = useTarget(t)
  return (
    <View testID="job-row" className="gap-0.5 border-b border-border pb-2">
      <Row>
        <Txt bold>{j.failing ? '✗ ' : ''}{j.name}</Txt>
        <View className="flex-1" />
        <Btn small label={j.failing ? '重跑' : '现在跑'} busy={busy} onPress={() => void w5.runJob(j.name).then((r) => { if (r.ok && RunNowRes.safeParse(r.body).success) onRan() })} />
      </Row>
      <Muted>{[j.enabled ? j.when : '关着', j.next ? `下次 ${when(j.next)}` : null, j.last ? `上次 ${when(j.last.at)} ${j.last.outcome}` : null].filter(Boolean).join(' · ')}</Muted>
      {j.failing && j.last?.err ? <Muted>{j.last.err}</Muted> : null}
      <TargetRefusal target={t} />
    </View>
  )
}
