// 办 › 事详情 (P5 #16, #18): the matter, what hangs under it, its events, its threads, and the ops on it, each one
// undoable. Regroup (attach, merge, detach, make mainline, status, rename) is the same op the 整理 and the agent use
// (POST /matters/:id/regroup, confirmed: the screen changes once the hub has done it).
import { useState } from 'react'
import { Link, useLocalSearchParams, useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import type { MatterOp } from '../../../../../protocol/api/entities.ts'
import { MatterOpUndoRes, MatterOpRes, MatterRes } from '../../../../../protocol/api/ledgers.ts'
import { ThreadRes } from '../../../../../protocol/api/write.ts'
import { actions, store, w5 } from '../../../src/conn/client.ts'
import { Btn, Row } from '../../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../../src/ui/page.tsx'
import { EventRow } from '../../../src/w5ui/EventRow.tsx'
import { when } from '../../../src/w5/dates.ts'
import { intoStore } from '../../../src/w5/fetch.ts'
import { matterStatus, opKind } from '../../../src/w5/labels.ts'
import { useGet } from '../../../src/w5/useGet.ts'
import { MatterLine } from '../matters.tsx'

const STATUSES = (['open', 'active', 'paused', 'closing', 'done', 'dropped'] as const).map((v) => ({ v, label: matterStatus(v) }))

export default function MatterPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const g = useGet(id ? `/api/v1/matters/${encodeURIComponent(id)}` : null, MatterRes, undefined, (d) => {
    intoStore(store, 'matter', [d.matter, ...d.children], d.seq); intoStore(store, 'event', d.events, d.seq); intoStore(store, 'matter_op', d.ops, d.seq)
  })
  const target = `matter:${id}`
  const { busy } = useTarget(target)
  const [mode, setMode] = useState<'none' | 'attach' | 'merge' | 'rename'>('none')
  const [arg, setArg] = useState('')
  const [why, setWhy] = useState('')
  const [confirm, ask] = useConfirm()
  const d = g.data
  const regroup = async (req: Parameters<typeof w5.regroup>[1]) => {
    const r = await w5.regroup(id!, { ...req, ...(why.trim() ? { why: why.trim() } : {}) })
    if (r.ok) {
      const p = MatterOpRes.safeParse(r.body)
      if (p.success && p.data.matter) store.current('matter', p.data.matter)
      setMode('none'); setArg(''); setWhy(''); g.reload()
    }
  }
  const newThread = async () => {
    const r = await actions.createThread({ matter_id: Number(id), title: d?.matter.title ?? undefined })
    const p = r.ok ? ThreadRes.safeParse(r.body) : null
    if (p?.success) router.push({ pathname: '/thread/[id]', params: { id: p.data.thread.id } })
  }
  return (
    <Page title={d?.matter.title ?? `事 ${id}`} back={{ href: '/ban/matters', label: '事' }} testID="matter">
      <GetLine g={g} has={!!d} />
      {d ? (
        <>
          <Section title="样子">
            <Muted>{[matterStatus(d.matter.status), d.matter.parent_id ? `挂在事 ${d.matter.parent_id} 下` : '主线', d.matter.close_condition ? `收尾条件：${d.matter.close_condition}` : ''].filter(Boolean).join(' · ')}</Muted>
            {d.matter.keys.length ? <Muted>话头：{d.matter.keys.join('、')}</Muted> : null}
            <Chips value={d.matter.status as never} onChange={(status) => void regroup({ op: 'status', status })} options={STATUSES} />
            <Row wrap>
              <Btn small label="改名" onPress={() => { setMode('rename'); setArg(d.matter.title ?? '') }} />
              <Btn small label="挂到主线下" onPress={() => { setMode('attach'); setArg('') }} />
              <Btn small label="并进另一件" onPress={() => { setMode('merge'); setArg('') }} />
              {d.matter.parent_id ? <Btn small label="拆出来" busy={busy} onPress={() => void regroup({ op: 'detach' })} /> : <Btn small label="设为主线" busy={busy} onPress={() => void regroup({ op: 'main' })} />}
            </Row>
            {mode !== 'none' ? (
              <View className="gap-2">
                <Field value={arg} onChange={setArg} testID="regroup-arg" placeholder={mode === 'rename' ? '新名字' : '那件事的编号'} max={200} />
                <Field value={why} onChange={setWhy} placeholder="为什么（可不填）" max={500} />
                <Row>
                  <Btn variant="primary" label="确定" busy={busy} testID="regroup-go" disabled={!arg.trim() || (mode !== 'rename' && !/^\d+$/.test(arg.trim()))}
                    onPress={() => mode === 'rename' ? void regroup({ op: 'rename', title: arg.trim() }) :
                      mode === 'merge' ? ask(`把这件并进事 ${arg.trim()}？（记录里能撤销）`, () => void regroup({ op: 'merge', target: Number(arg.trim()) })) :
                      void regroup({ op: 'attach', target: Number(arg.trim()) })} />
                  <Btn variant="ghost" label="算了" onPress={() => setMode('none')} />
                </Row>
              </View>
            ) : null}
            {confirm}
            <TargetRefusal target={target} />
          </Section>
          {d.children.length ? <Section title="支线">{d.children.map((c) => <MatterLine key={c.id} m={c} />)}</Section> : null}
          <Section title="线程" right={<Btn small label="开一条线程聊它" onPress={() => void newThread()} />}>
            {d.thread_ids.length ? d.thread_ids.map((t) => <Link key={t} href={{ pathname: '/thread/[id]', params: { id: t } }} className="text-foreground underline text-sm">{store.get('thread', t)?.data.title ?? t}</Link>) : <Muted>还没有</Muted>}
          </Section>
          <Section title="事件">{d.events.length ? d.events.map((e) => <EventRow key={e.id} e={store.get('event', e.id)?.data ?? e} />) : <Muted>没有</Muted>}</Section>
          <Section title="记录">{d.ops.length ? d.ops.map((o) => <OpRow key={o.id} op={store.get('matter_op', o.id)?.data ?? o} onDone={g.reload} />) : <Muted>没有</Muted>}</Section>
        </>
      ) : null}
    </Page>
  )
}

function OpRow({ op, onDone }: { op: MatterOp; onDone: () => void }) {
  const t = `matter_op:${op.id}`
  const { busy } = useTarget(t)
  return (
    <View testID="op-row" className="gap-1 border-b border-border pb-2">
      <Row>
        <Text selectable className="text-foreground text-sm flex-1">{opKind(op.kind)}{op.summary ? `：${op.summary}` : ''}</Text>
        {op.undoable && !op.undone_at ? <Btn small label="撤销" busy={busy} testID="op-undo" onPress={() => void w5.undoMatterOp(op.id).then((r) => {
          const p = r.ok ? MatterOpUndoRes.safeParse(r.body) : null
          if (p?.success) store.current('matter_op', p.data.op)
          if (r.ok) onDone()
        })} /> : null}
      </Row>
      <Muted>{[when(op.ts), op.by, op.why, op.undone_at ? `已撤销（${op.undone_by ?? ''}）` : ''].filter(Boolean).join(' · ')}</Muted>
      <TargetRefusal target={t} />
    </View>
  )
}
