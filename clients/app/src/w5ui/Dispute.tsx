// 取信 (§参2): one dispute as two equal sides, each with where it came from and when, plus the note. No verdict,
// no markup — refs with a page open it, the rest stay plain text.
import { View } from 'react-native'
import { Go, Muted } from '../ui/page.tsx'
import { describe } from '../w5/describe.ts'
import { disputeOf, sideLabel, type Side } from '../w5/disagree.ts'

function SideLine({ tag, s }: { tag: string; s: Side | null }) {
  if (!s) return <Muted>{tag}：（没写出处）</Muted>
  return s.route ? <Go href={s.route} label={`${tag}：${sideLabel(s)}`} /> : <Muted>{tag}：{sideLabel(s)}</Muted>
}

export function DisputeView({ d }: { d: unknown }) {
  const x = disputeOf(d)
  // shaped otherwise by an older prompt: still shown, as short plain lines
  if (!x) return <>{describe(d, 4).map((l, k) => <Muted key={k}>{l}</Muted>)}</>
  return (
    <View testID="dispute" className="gap-1 border-l border-border pl-2">
      <SideLine tag="一方" s={x.a} />
      <SideLine tag="另一方" s={x.b} />
      {x.note ? <Muted>{x.note}</Muted> : null}
    </View>
  )
}
