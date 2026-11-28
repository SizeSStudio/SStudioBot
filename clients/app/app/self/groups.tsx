// 它自己 › 群 (P5 #45, §触2.5): the group chats on each channel and how much it listens. Listening more than before is
// widening (§底3): the hub answers 409 need_ack and the resend with `ack: true` goes out only after the explicit tick.
// Group names are untrusted text (shown as Text).
import { useState } from 'react'
import { View } from 'react-native'
import { GroupsRes } from '../../../../protocol/api/itself.ts'
import { w5 } from '../../src/conn/client.ts'
import { Row } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Muted, Page, Section, TargetRefusal, Txt, WidenAck, useTarget } from '../../src/ui/page.tsx'
import { groupOutcome } from '../../src/w5/config.ts'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

type Mode = 'off' | 'mention' | 'always'
const MODES: readonly { v: Mode; label: string }[] = [
  { v: 'off', label: '不听' }, { v: 'mention', label: '@它才听' }, { v: 'always', label: '一直听' },
]
const isMode = (m: string): m is Mode => m === 'off' || m === 'mention' || m === 'always'

export default function Groups() {
  const g = useGet('/api/v1/groups', GroupsRes)
  const list = g.data?.groups ?? []
  return (
    <Page title="群" back={{ href: '/self', label: '它自己' }} testID="groups">
      <Muted>听得比现在多算放宽，要我确认一次。</Muted>
      <GetLine g={g} has={list.length > 0} empty="还没有群" />
      {list.length ? <Section>{list.map((x) => <GroupRow key={x.id} g={x} onDone={g.reload} />)}</Section> : null}
    </Page>
  )
}

function GroupRow({ g, onDone }: { g: { id: string; channel: string; name: string; mode: string; external: boolean; sensitive: boolean; last_msg_at: number | null }; onDone: () => void }) {
  const target = `group:${g.id}`
  const { busy } = useTarget(target)
  const [ack, setAck] = useState<{ mode: Mode; keys: string[] } | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const send = (mode: Mode, acked?: boolean) => {
    setNote(null)
    void w5.setGroupMode(g.id, mode, acked).then((r) => {
      const o = groupOutcome(r)
      if (o.kind === 'need_ack') { setAck({ mode, keys: o.keys }); return }
      setAck(null)
      if (o.kind === 'saved') { setNote(o.widened ? '放宽了' : '改好了'); onDone() }
    })
  }

  return (
    <View testID="group-row" className="gap-1 border-b border-border pb-2">
      <Row>
        <Txt bold n={1}>{g.name || g.id}</Txt>
        <View className="flex-1" />
        <Muted>{g.channel}</Muted>
      </Row>
      <Muted>{[g.external ? '有外人' : null, g.sensitive ? '敏感' : null, g.last_msg_at ? `最近 ${when(g.last_msg_at)}` : null].filter(Boolean).join(' · ') || ' '}</Muted>
      <Chips options={MODES} value={isMode(g.mode) ? g.mode : null} onChange={(m) => { if (m !== g.mode && !busy && !ack) send(m) }} testID="group-mode" />
      {ack ? <WidenAck keys={ack.keys} busy={!!busy} onCancel={() => setAck(null)} onAck={() => send(ack.mode, true)} /> : null}
      {note ? <Muted>{note}</Muted> : null}
      <TargetRefusal target={target} />
    </View>
  )
}
