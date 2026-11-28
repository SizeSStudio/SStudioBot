// 它自己 › 信息源 (P5 #46): each source plugin, how it last ran, when next; secrets it needs that aren't set; 现在跑.
import { View } from 'react-native'
import { RunNowRes, SourcesRes } from '../../../../protocol/api/itself.ts'
import { w5 } from '../../src/conn/client.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { GetLine, Go, Muted, Page, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Sources() {
  const g = useGet('/api/v1/sources', SourcesRes)
  return (
    <Page title="信息源" back={{ href: '/self', label: '它自己' }} testID="sources">
      <GetLine g={g} has={!!g.data?.sources.length} empty="没有信息源" />
      {g.data?.sources.map((s) => <SourceRow key={s.id} s={s} onRan={g.reload} />)}
    </Page>
  )
}

type S = { id: string; kind: string; title: string | null; enabled: boolean; every: string | null; last: { at: number; ok: boolean; n: number; err?: string } | null; next: number | null; missing: string[] }

function SourceRow({ s, onRan }: { s: S; onRan: () => void }) {
  const t = `source:${s.id}`
  const { busy } = useTarget(t)
  return (
    <View testID="source-row" className="gap-0.5 border-b border-border pb-2">
      <Row>
        <Txt bold>{s.title ?? s.id}</Txt>
        <View className="flex-1" />
        <Btn small label="现在跑" busy={busy} disabled={!s.enabled || s.missing.length > 0} onPress={() => void w5.runSource(s.id).then((r) => { if (r.ok && RunNowRes.safeParse(r.body).success) onRan() })} />
      </Row>
      <Muted>{[s.kind, s.enabled ? s.every : '关着', s.next ? `下次 ${when(s.next)}` : null].filter(Boolean).join(' · ')}</Muted>
      {s.last ? <Muted>{s.last.ok ? '✓' : '✗'} 上次 {when(s.last.at)} · {s.last.n} 条{s.last.err ? ` · ${s.last.err}` : ''}</Muted> : null}
      {s.missing.length ? <Go href="/self/secrets" label={`缺密钥：${s.missing.join('、')}`} /> : null}
      <TargetRefusal target={t} />
    </View>
  )
}
