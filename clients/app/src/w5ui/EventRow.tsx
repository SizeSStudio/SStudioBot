// One event (protocol/api/entities.ts Event) with its level and state controls (PATCH /events/:id, optimistic: the
// row moves at once and rolls back if the hub says no). Summary, actor and place are untrusted text.
import { Text, View } from 'react-native'
import type { Event } from '../../../../protocol/api/entities.ts'
import { w5 } from '../conn/client.ts'
import { Btn, Row } from '../ui/kit.tsx'
import { Chips, Muted, TargetRefusal, Txt, useTarget } from '../ui/page.tsx'
import { when } from '../w5/dates.ts'
import { domainName, eventKind, eventLevel, eventState } from '../w5/labels.ts'

const LEVELS = (['fyi', 'watch', 'reply', 'decide'] as const).map((v) => ({ v, label: eventLevel(v) }))

export function EventRow({ e, pending }: { e: Event; pending?: boolean }) {
  const t = `event:${e.id}`
  const { busy } = useTarget(t)
  return (
    <View testID="event-row" className={`rounded-lg border border-border p-3 gap-1 ${pending ? 'opacity-70' : ''}`}>
      <Muted>{[when(e.ts), eventKind(e.kind), e.actor, e.place, domainName(e.domain), e.topic ? `话头：${e.topic}` : ''].filter(Boolean).join(' · ')}</Muted>
      <Txt>{e.summary}</Txt>
      <Chips value={e.level as never} onChange={(level) => void w5.patchEvent(e.id, { level })} options={LEVELS} />
      <Row wrap>
        <Text className="text-muted-foreground text-xs">{eventState(e.state)}{e.done_by ? ` · ${e.done_by}` : ''}</Text>
        {e.state === 'open' ? (
          <>
            <Btn small label="办完" busy={busy} onPress={() => void w5.patchEvent(e.id, { state: 'done' })} testID="event-done" />
            <Btn small label="看过" busy={busy} onPress={() => void w5.patchEvent(e.id, { state: 'seen' })} />
            <Btn small variant="ghost" label="不管了" busy={busy} onPress={() => void w5.patchEvent(e.id, { state: 'dropped' })} />
          </>
        ) : <Btn small variant="ghost" label="重新打开" busy={busy} onPress={() => void w5.patchEvent(e.id, { state: 'open' })} />}
      </Row>
      <TargetRefusal target={t} />
    </View>
  )
}
