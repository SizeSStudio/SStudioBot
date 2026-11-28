// 读 › 它看我 (P5 #27, §改1): 习气 and 节律 it sees in me, each with its evidence. Candidates I endorse or say 不是我
// (a dismissal, so it isn't raised again without new evidence); endorsed ones I can send off or let go; edit the
// wording or side; delete; name one myself. 对不上 (it contradicts one I endorsed) is shown on the item.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import type { SelfItem } from '../../../../protocol/api/entities.ts'
import { SelfItemsRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { selfKind, selfStatus, sideName } from '../../src/w5/labels.ts'
import { refRoute } from '../../src/w5/refs.ts'
import { useGet } from '../../src/w5/useGet.ts'

const KINDS = [{ v: 'habit', label: '习气' }, { v: 'rhythm', label: '节律' }] as const
const SIDES = [{ v: '', label: '不分' }, { v: 'drain', label: '耗' }, { v: 'nourish', label: '养' }] as const
const ORDER = ['candidate', 'endorsed', 'seeing_off', 'faded', 'let_go', 'dropped']

export default function SelfItems() {
  const [kind, setKind] = useState<'habit' | 'rhythm'>('habit')
  const g = useGet('/api/v1/self/items', SelfItemsRes, { kind }, (d) => intoStore(store, 'self_item', d.items, d.seq))
  const rows = useList(store, 'self_item', (r) => r.data.kind === kind)
  const groups = useMemo(() => {
    const m = new Map<string, SelfItem[]>()
    for (const r of rows) (m.get(r.data.status) ?? m.set(r.data.status, []).get(r.data.status)!).push(r.data)
    return [...m.entries()].sort((a, b) => (ORDER.indexOf(a[0]) + 99) % 99 - (ORDER.indexOf(b[0]) + 99) % 99)
  }, [rows])
  const byId = useMemo(() => new Map(rows.map((r) => [r.data.id, r.data])), [rows])
  return (
    <Page title="它看我" back={{ href: '/du', label: '读' }} testID="self-items" right={<Go href="/can/disagreements" label="对不上" />}>
      <Chips options={KINDS} value={kind} onChange={setKind} />
      <NewItem kind={kind} />
      <GetLine g={g} has={rows.length > 0} empty="还没有" />
      {groups.map(([status, items]) => (
        <Section key={status} title={`${selfStatus(status)}（${items.length}）`}>
          {items.map((it) => <ItemCard key={it.id} it={it} byId={byId} />)}
        </Section>
      ))}
    </Page>
  )
}

function NewItem({ kind }: { kind: 'habit' | 'rhythm' }) {
  const [text, setText] = useState('')
  const [side, setSide] = useState<'' | 'drain' | 'nourish'>('')
  const { busy } = useTarget('self_items')
  return (
    <Section title={`我自己说一条${selfKind(kind)}`}>
      <Field value={text} onChange={setText} placeholder={kind === 'habit' ? '比如：一忙就不吃饭' : '比如：上午脑子最清楚'} max={500} testID="self-new" />
      <Chips options={SIDES} value={side} onChange={setSide} />
      <Btn variant="primary" label="记下" busy={busy} disabled={!text.trim()} onPress={() => {
        const t = text.trim(); setText('')
        void w5.createSelfItem({ kind, text: t, side: side || null }).then((r) => { if (!r.ok) setText(t) })
      }} />
      <TargetRefusal target="self_items" />
    </Section>
  )
}

function ItemCard({ it, byId }: { it: SelfItem; byId: Map<string, SelfItem> }) {
  const t = `self_item:${it.id}`
  const { busy } = useTarget(t)
  const [edit, setEdit] = useState<{ text: string; side: '' | 'drain' | 'nourish'; note: string } | null>(null)
  const [showEv, setShowEv] = useState(false)
  const [confirm, ask] = useConfirm()
  const pending = it.id.startsWith('op:')
  const mark = (status: 'endorsed' | 'dropped' | 'candidate' | 'seeing_off' | 'let_go') => void w5.markSelfItem(it.id, { status })
  return (
    <View testID="self-item" className="gap-1 border-b border-border pb-2">
      {edit ? (
        <>
          <Field value={edit.text} onChange={(text) => setEdit({ ...edit, text })} max={500} multiline />
          <Chips options={SIDES} value={edit.side} onChange={(side) => setEdit({ ...edit, side })} />
          <Field value={edit.note} onChange={(note) => setEdit({ ...edit, note })} placeholder="备注" max={300} />
          <Row>
            <Btn variant="primary" small label="保存" busy={busy} disabled={!edit.text.trim()} onPress={() => {
              void w5.patchSelfItem(it.id, { text: edit.text.trim(), side: edit.side || null, note: edit.note.trim() || null }); setEdit(null)
            }} />
            <Btn variant="ghost" small label="算了" onPress={() => setEdit(null)} />
          </Row>
        </>
      ) : (
        <>
          <Txt>{it.text}</Txt>
          <Muted>{[sideName(it.side), it.owner_said ? '我说的' : '它看到的', it.last_seen ? `最近 ${when(it.last_seen)}` : null].filter(Boolean).join(' · ')}</Muted>
          {it.note ? <Muted>{it.note}</Muted> : null}
          {it.mismatch.length ? <Txt>对不上：{it.mismatch.map((m) => byId.get(String(m))?.text ?? `#${m}`).join('；')}</Txt> : null}
        </>
      )}
      {it.evidence.length ? (
        <>
          <Btn small variant="ghost" label={showEv ? '收起依据' : `依据（${it.evidence.length}）`} onPress={() => setShowEv((s) => !s)} />
          {showEv ? it.evidence.map((e) => { const r = refRoute(e); return r ? <Go key={e} href={r} label={e} /> : <Muted key={e}>{e}</Muted> }) : null}
        </>
      ) : null}
      {!pending && !edit ? (
        <Row wrap>
          {it.status === 'candidate' ? <>
            <Btn small variant="primary" label="是我" busy={busy} testID="self-endorse" onPress={() => mark('endorsed')} />
            <Btn small label="不是我" busy={busy} onPress={() => void w5.dismiss(t)} />
          </> : null}
          {it.status === 'endorsed' ? <>
            <Btn small label="送一程" busy={busy} onPress={() => mark('seeing_off')} />
            <Btn small label="放下了" busy={busy} onPress={() => mark('let_go')} />
          </> : null}
          {it.status !== 'candidate' && it.status !== 'endorsed' ? <Btn small label="再看看" busy={busy} onPress={() => mark('candidate')} /> : null}
          <Btn small variant="ghost" label="改" onPress={() => setEdit({ text: it.text, side: (it.side ?? '') as '' | 'drain' | 'nourish', note: it.note ?? '' })} />
          <Btn small variant="ghost" label="删" busy={busy} onPress={() => ask('从它的看法里删掉这条？', () => void w5.deleteSelfItem(it.id).then((r) => { if (r.ok) store.forget('self_item', it.id) }))} />
        </Row>
      ) : null}
      {confirm}
      <TargetRefusal target={t} />
    </View>
  )
}
