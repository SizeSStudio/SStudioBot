// 它自己 › 用量 (P5 #38): per day and tier, and by source (proxy / node), model, requester, device; today against the
// budget; what node agents say is left of their subscriptions.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { UsageRes } from '../../../../protocol/api/itself.ts'
import { Chips, GetLine, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { describe } from '../../src/w5/describe.ts'
import { money, tokens } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

type Sum = { calls: number; input_tokens: number; output_tokens: number; cache_read: number; cost: number; unpriced: number }
const DAYS = [{ v: '7', label: '7 天' }, { v: '14', label: '14 天' }, { v: '30', label: '30 天' }, { v: '92', label: '92 天' }] as const
const BY = [{ v: 'by_source', label: '来源' }, { v: 'by_model', label: '模型' }, { v: 'by_requester', label: '请求方' }, { v: 'by_device', label: '设备' }] as const

export default function Usage() {
  const [days, setDays] = useState<(typeof DAYS)[number]['v']>('14')
  const [by, setBy] = useState<(typeof BY)[number]['v']>('by_source')
  const g = useGet('/api/v1/usage', UsageRes, { days })
  const d = g.data
  const perDay = useMemo(() => {
    const m = new Map<string, { cost: number; calls: number; tiers: string[] }>()
    for (const r of d?.days ?? []) {
      const x = m.get(r.date) ?? { cost: 0, calls: 0, tiers: [] }
      x.cost += r.cost; x.calls += r.calls; x.tiers.push(`${r.tier ?? '—'} ${money(r.cost)}`)
      m.set(r.date, x)
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [d])
  const max = Math.max(0.0001, ...perDay.map(([, x]) => x.cost))
  return (
    <Page title="用量" back={{ href: '/self', label: '它自己' }} testID="usage">
      <Chips options={DAYS} value={days} onChange={setDays} />
      <GetLine g={g} has={!!d} />
      {d ? (
        <>
          <Section title="今天">
            <Txt>{money(d.today.cost)}{d.today.budget !== null ? ` / 预算 ${money(d.today.budget)}` : ''}</Txt>
          </Section>
          <Section title="每天">
            {perDay.map(([date, x]) => (
              <View key={date} className="gap-0.5">
                <View className="flex-row items-center gap-2">
                  <Muted>{date.slice(5)}</Muted>
                  <View className="flex-1 h-2 rounded bg-muted overflow-hidden"><View className="h-2 bg-primary" style={{ width: `${Math.round((x.cost / max) * 100)}%` }} /></View>
                  <Muted>{money(x.cost)} · {x.calls}</Muted>
                </View>
                <Muted>{x.tiers.join(' · ')}</Muted>
              </View>
            ))}
          </Section>
          <Section title="分开看" right={<Chips options={BY} value={by} onChange={setBy} />}>
            {Object.entries(d[by] as Record<string, Sum>).sort((a, b) => b[1].cost - a[1].cost).map(([k, s]) => (
              <View key={k} className="gap-0.5 border-b border-border pb-1">
                <Txt>{k} · {money(s.cost)}{s.unpriced ? `（另 ${s.unpriced} 次没报价）` : ''}</Txt>
                <Muted>{s.calls} 次 · 入 {tokens(s.input_tokens)} · 出 {tokens(s.output_tokens)} · 缓存 {tokens(s.cache_read)}</Muted>
              </View>
            ))}
          </Section>
          {d.quotas ? <Section title="节点报的剩余额度">{describe(d.quotas, 20).map((l, i) => <Muted key={i}>{l}</Muted>)}</Section> : null}
        </>
      ) : null}
    </Page>
  )
}
