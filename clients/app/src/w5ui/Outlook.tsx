// One 前瞻 item (Outlook): the text, what to look for, when to look back; 回看 (my words and feeling, optimistic) and
// 不要了 (a dismissal). Frozen text is the agent's: plain text.
import { useState } from 'react'
import { View } from 'react-native'
import type { Outlook } from '../../../../protocol/api/entities.ts'
import { w5 } from '../conn/client.ts'
import { Btn, Row } from '../ui/kit.tsx'
import { Chips, Field, Muted, TargetRefusal, Txt, useTarget } from '../ui/page.tsx'
import { feelingName, horizonName } from '../w5/labels.ts'

export const FEELINGS = (['resonant', 'neutral', 'not_yet'] as const).map((v) => ({ v, label: feelingName(v) }))

export function OutlookCard({ o }: { o: Outlook }) {
  const target = `outlook:${o.id}`
  const { busy } = useTarget(target)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [feeling, setFeeling] = useState<(typeof FEELINGS)[number]['v'] | null>(null)
  return (
    <View testID="outlook-card" className="rounded-lg border border-border p-3 gap-1">
      <Muted>{[horizonName(o.horizon), o.period, o.revisit_at ? `${o.revisit_at} 回看` : ''].filter(Boolean).join(' · ')}</Muted>
      <Txt>{o.text}</Txt>
      {o.look_for ? <Muted>留意：{o.look_for}</Muted> : null}
      {o.revisits.map((r) => <Muted key={r.id}>回看：{feelingName(r.feeling)}{r.text ? ` · ${r.text}` : ''}</Muted>)}
      {open ? (
        <View className="gap-2">
          <Chips value={feeling} onChange={setFeeling} options={FEELINGS} />
          <Field value={text} onChange={setText} placeholder="我怎么看（自己的话）" multiline max={2000} testID="outlook-revisit-text" />
          <Row>
            <Btn small variant="primary" label="记下" disabled={!text.trim()} testID="outlook-revisit-save" onPress={() => { void w5.reviseOutlook(o.id, { text: text.trim(), ...(feeling ? { feeling } : {}) }); setOpen(false); setText('') }} />
            <Btn small variant="ghost" label="算了" onPress={() => setOpen(false)} />
          </Row>
        </View>
      ) : (
        <Row>
          <Btn small label="回看" onPress={() => setOpen(true)} />
          <Btn small variant="ghost" label="不要了" busy={busy} onPress={() => void w5.dismiss(target)} />
        </Row>
      )}
      <TargetRefusal target={target} />
    </View>
  )
}
