// 办 › 事 › 每日整理 (P5 #17): the questions waiting, each with its options. An answer is a matter op (confirmed: it
// counts once the hub has done it); 撤回 takes it back (the op is undone, the question rests for a month); 不要了
// writes a dismissal so the same one isn't asked again.
import { useMemo } from 'react'
import { View } from 'react-native'
import type { Tidy } from '../../../../protocol/api/entities.ts'
import { TidyActRes, TidyRes, TidyUndoRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { GetLine, Muted, Page, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { describe } from '../../src/w5/describe.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { tidyKind } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function TidyPage() {
  const g = useGet('/api/v1/tidy', TidyRes, undefined, (d) => intoStore(store, 'tidy', d.items, d.seq))
  const rows = useList(store, 'tidy')
  const shown = useMemo(() => rows.map((r) => r.data).sort((a, b) => Number(a.status === 'acted') - Number(b.status === 'acted') || b.prio - a.prio), [rows])
  return (
    <Page title="每日整理" back={{ href: '/ban/matters', label: '事' }} testID="tidy">
      <Muted>一次答几个就行；答错了可以撤回。</Muted>
      <GetLine g={g} has={shown.length > 0} empty="今天没有要整理的" />
      {shown.map((t) => <TidyCard key={t.id} t={t} />)}
    </Page>
  )
}

function TidyCard({ t }: { t: Tidy }) {
  const target = `tidy:${t.id}`
  const { busy } = useTarget(target)
  const open = t.status === 'pending' || t.status === 'shown'
  return (
    <View testID="tidy-card" className="rounded-lg border border-border p-3 gap-2">
      <Muted>{tidyKind(t.kind)}{t.origin === 'model' ? ' · 它想的' : ''}</Muted>
      {t.why ? <Txt>{t.why}</Txt> : null}
      {describe(t.data).map((l, i) => <Muted key={i}>{l}</Muted>)}
      {open ? (
        <Row wrap>
          {t.options.map((o) => <Btn key={o.a} small label={o.label} busy={busy} testID="tidy-answer" onPress={() => void w5.answerTidy(t.id, o.a).then((r) => {
            const p = r.ok ? TidyActRes.safeParse(r.body) : null
            if (p?.success) { store.current('tidy', p.data.tidy); if (p.data.op) store.current('matter_op', p.data.op) }
          })} />)}
          <Btn small variant="ghost" label="不要了" busy={busy} onPress={() => void w5.dismiss(target)} />
        </Row>
      ) : (
        <Row>
          <Muted>答了：{t.options.find((o) => o.a === t.action)?.label ?? t.action ?? t.status}</Muted>
          {t.status === 'acted' ? <Btn small label="撤回" busy={busy} testID="tidy-undo" onPress={() => void w5.undoTidy(t.id).then((r) => {
            const p = r.ok ? TidyUndoRes.safeParse(r.body) : null
            if (p?.success) store.current('tidy', p.data.tidy)
          })} /> : null}
        </Row>
      )}
      <TargetRefusal target={target} />
    </View>
  )
}
