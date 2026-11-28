// 它自己 › 状态 (P5 #4, #6, #31): today's cost against the budget, calls, approvals waiting, proactive messages against
// the cap, what's running, every connection's health, what didn't go out, Sentinel alerts, memory.
import { View } from 'react-native'
import { OverviewRes } from '../../../../protocol/api/itself.ts'
import { GetLine, Go, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { money } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { Btn } from '../../src/ui/kit.tsx'

export default function Status() {
  const g = useGet('/api/v1/overview', OverviewRes)
  const d = g.data
  return (
    <Page title="状态" back={{ href: '/self', label: '它自己' }} testID="status" right={<Btn small label="刷新" onPress={g.reload} />}>
      <GetLine g={g} has={!!d} />
      {d ? (
        <>
          <Section title="今天">
            <Tile k="花费" v={`${money(d.today.cost)}${d.today.budget !== null ? ` / ${money(d.today.budget)}` : ''}`} />
            <Tile k="模型调用" v={String(d.today.calls)} />
            <Tile k="等我批" v={String(d.today.approvals_pending)} />
            <Tile k="主动消息" v={`${d.today.proactive}${d.today.proactive_cap !== null ? ` / ${d.today.proactive_cap}` : ''}`} />
            <Tile k="在跑" v={`${d.running.runs} 个 run · ${d.running.tasks} 个任务`} />
          </Section>
          <Section title="连接和健康">
            {d.health.map((h) => <Muted key={h.name}>{h.ok ? '✓' : '✗'} {h.name}{h.detail ? `：${h.detail}` : ''}{h.at ? ` · ${when(h.at)}` : ''}</Muted>)}
          </Section>
          {d.undelivered.length ? (
            <Section title="没发出去的">
              {d.undelivered.map((u) => (
                <View key={u.id} className="gap-0.5">
                  <Txt>{u.to ?? '—'} · {when(u.ts)}</Txt>
                  {u.error ? <Muted>{u.error}</Muted> : null}
                  {u.approval_id ? <Go href={{ pathname: '/item/[ref]', params: { ref: `approval:${u.approval_id}` } }} label="那张卡" /> : null}
                </View>
              ))}
            </Section>
          ) : null}
          {d.alerts.length ? <Section title="巡检在报">{d.alerts.map((a, i) => <Muted key={i}>{when(a.ts)} · {a.kind}：{a.text}</Muted>)}</Section> : null}
          <Section title="记忆">
            <Muted>{d.memory.pages} 页{d.memory.last_commit ? ` · 最近 ${when(d.memory.last_commit.at)}：${d.memory.last_commit.subject}` : ''}</Muted>
            <Go href="/self/memory" label="记忆" />
          </Section>
          <Go href="/self/jobs" label="定时任务" />
          <Go href="/self/runs" label="运行" />
        </>
      ) : null}
    </Page>
  )
}

const Tile = ({ k, v }: { k: string; v: string }) => <View className="flex-row"><Muted>{k}</Muted><View className="flex-1" /><Txt>{v}</Txt></View>
