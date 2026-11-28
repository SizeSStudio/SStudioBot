// 读 › 人 › 一个人 (P5 #21–23): name, circle, note, hide; merge into someone else; split some aliases off as another
// person; relations — add one, confirm an inferred one, drop one; the matters and recent events with them. Persons
// aren't stream entities: every write here is confirmed and the page re-reads after it.
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { PersonRes, PersonsRes } from '../../../../../protocol/api/ledgers.ts'
import { w5 } from '../../../src/conn/client.ts'
import { Btn, Row } from '../../../src/ui/kit.tsx'
import { Field, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../../src/ui/page.tsx'
import { EventRow } from '../../../src/w5ui/EventRow.tsx'
import { MatterLine } from '../../ban/matters.tsx'
import { when } from '../../../src/w5/dates.ts'
import { useGet } from '../../../src/w5/useGet.ts'

export default function PersonPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const g = useGet(id ? `/api/v1/persons/${encodeURIComponent(id)}` : null, PersonRes)
  const p = g.data?.person
  const target = `person:${id}`
  const { busy } = useTarget(target)
  const [edit, setEdit] = useState<{ name: string; circle: string; note: string } | null>(null)
  const done = (r: { ok: boolean }) => { if (r.ok) { setEdit(null); g.reload() } }
  const [confirm, ask] = useConfirm()
  return (
    <Page title={p?.name ?? '人'} back={{ href: '/du/persons', label: '人' }} testID="person">
      <GetLine g={g} has={!!p} />
      {p ? (
        <Section title="是谁" right={edit ? null : <Btn small label="改" onPress={() => setEdit({ name: p.name, circle: p.circle ?? '', note: p.note ?? '' })} />}>
          {edit ? (
            <>
              <Field value={edit.name} onChange={(name) => setEdit({ ...edit, name })} placeholder="名字" max={60} testID="person-name" />
              <Field value={edit.circle} onChange={(circle) => setEdit({ ...edit, circle })} placeholder="圈子（family / friend / work…）" max={20} />
              <Field value={edit.note} onChange={(note) => setEdit({ ...edit, note })} placeholder="备注" max={300} multiline />
              <Row>
                <Btn variant="primary" label="保存" busy={busy} disabled={!edit.name.trim()} testID="person-save" onPress={() => void w5.patchPerson(p.id, {
                  name: edit.name.trim(), circle: edit.circle.trim() || null, note: edit.note.trim() || null,
                }).then(done)} />
                <Btn variant="ghost" label="算了" onPress={() => setEdit(null)} />
              </Row>
            </>
          ) : (
            <>
              <Muted>{[p.circle, p.first_seen ? `第一次 ${when(p.first_seen)}` : null, p.last_seen ? `最近 ${when(p.last_seen)}` : null].filter(Boolean).join(' · ')}</Muted>
              {p.note ? <Txt>{p.note}</Txt> : null}
              <Row>
                <Btn small variant="ghost" label={p.status === 'hidden' ? '不藏了' : '藏起来'} busy={busy} onPress={() => void w5.patchPerson(p.id, { hidden: p.status !== 'hidden' }).then(done)} />
              </Row>
            </>
          )}
          <TargetRefusal target={target} />
        </Section>
      ) : null}
      {g.data && p ? (
        <>
          <Section title="别名">
            {g.data.aliases.length ? g.data.aliases.map((a, i) => <Muted key={i}>{a.alias}（{a.kind}{a.src ? ` · ${a.src}` : ''}）</Muted>) : <Muted>没有</Muted>}
            <Split id={p.id} aliases={g.data.aliases} onDone={g.reload} />
          </Section>
          <Merge id={p.id} name={p.name} ask={ask} onDone={g.reload} />
          {confirm}
          <Relations id={p.id} rels={g.data.relations} onDone={g.reload} />
          {g.data.matters.length ? <Section title="一起的事">{g.data.matters.map((m) => <MatterLine key={m.id} m={m} />)}</Section> : null}
          {g.data.events.length ? <Section title="最近的事件">{g.data.events.map((e) => <EventRow key={e.id} e={e} />)}</Section> : null}
          <Go href={{ pathname: '/du/graph', params: { focus: `person:${p.id}` } }} label="在因缘图里看" />
        </>
      ) : null}
    </Page>
  )
}

type Alias = { kind: string; alias: string; src: string | null }

function Split({ id, aliases, onDone }: { id: string; aliases: Alias[]; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const { busy } = useTarget(`person:${id}`)
  if (!aliases.length) return null
  if (!open) return <Btn small variant="ghost" label="其中有些是别人…" onPress={() => setOpen(true)} />
  const flip = (i: number) => setPicked((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n })
  return (
    <View className="gap-2" testID="person-split">
      <Muted>勾出是另一个人的别名，给那个人起个名字：</Muted>
      {aliases.map((a, i) => <Btn key={i} small variant={picked.has(i) ? 'primary' : 'outline'} label={a.alias} onPress={() => flip(i)} />)}
      <Field value={name} onChange={setName} placeholder="那个人的名字" max={60} />
      <Row>
        <Btn label="拆出去" busy={busy} disabled={!name.trim() || !picked.size} onPress={() => void w5.splitPerson(id, {
          name: name.trim(), aliases: [...picked].map((i) => ({ kind: aliases[i]!.kind, alias: aliases[i]!.alias })),
        }).then((r) => { if (r.ok) { setOpen(false); setName(''); setPicked(new Set()); onDone() } })} />
        <Btn variant="ghost" label="算了" onPress={() => setOpen(false)} />
      </Row>
    </View>
  )
}

/** merge this person into another (search by name); this one becomes a pointer */
function Merge({ id, name, ask, onDone }: { id: string; name: string; ask: (q: string, go: () => void) => void; onDone: () => void }) {
  const [q, setQ] = useState('')
  const g = useGet(q.trim().length >= 1 ? '/api/v1/persons' : null, PersonsRes, { q: q.trim() })
  const { busy } = useTarget(`person:${id}`)
  const others = (g.data?.persons ?? []).filter((o) => o.id !== id && o.status !== 'merged').slice(0, 8)
  return (
    <Section title="和另一个人是同一个">
      <Field value={q} onChange={setQ} placeholder="找那个人" max={100} testID="merge-q" />
      {others.map((o) => (
        <Row key={o.id}>
          <Txt>{o.name}</Txt><View className="flex-1" />
          <Btn small label="并进去" busy={busy} onPress={() => ask(`把「${name}」并进「${o.name}」？`, () => void w5.mergePersons({ from: Number(id), into: Number(o.id) }).then((r) => { if (r.ok) { setQ(''); onDone() } }))} />
        </Row>
      ))}
    </Section>
  )
}

function Relations({ id, rels, onDone }: { id: string; rels: { id: string; a: number; b: number; rel: string; conf: string; evidence: string | null; status: string }[]; onDone: () => void }) {
  const [q, setQ] = useState('')
  const [rel, setRel] = useState('')
  const [other, setOther] = useState<{ id: string; name: string } | null>(null)
  const g = useGet(q.trim() && !other ? '/api/v1/persons' : null, PersonsRes, { q: q.trim() })
  const { busy } = useTarget(`person:${id}`)
  const live = rels.filter((r) => r.status !== 'dropped')
  return (
    <Section title="关系">
      {live.map((r) => <RelationLine key={r.id} r={r} me={Number(id)} onDone={onDone} />)}
      {!live.length ? <Muted>还没有</Muted> : null}
      <Muted>加一条：</Muted>
      {other ? <Row><Txt>和 {other.name}</Txt><Btn small variant="ghost" label="换人" onPress={() => setOther(null)} /></Row> : (
        <>
          <Field value={q} onChange={setQ} placeholder="和谁" max={100} />
          {(g.data?.persons ?? []).filter((o) => o.id !== id).slice(0, 6).map((o) => <Btn key={o.id} small label={o.name} onPress={() => { setOther({ id: o.id, name: o.name }); setQ('') }} />)}
        </>
      )}
      <Field value={rel} onChange={setRel} placeholder="什么关系（同事、表妹…）" max={60} testID="relation-rel" />
      <Btn label="加上" busy={busy} disabled={!other || !rel.trim()} onPress={() => void w5.addRelation({ a: Number(id), b: Number(other!.id), rel: rel.trim() }).then((r) => {
        if (r.ok) { setRel(''); setOther(null); onDone() }
      })} />
    </Section>
  )
}

function RelationLine({ r, me, onDone }: { r: { id: string; a: number; b: number; rel: string; conf: string; evidence: string | null }; me: number; onDone: () => void }) {
  const t = `relation:${r.id}`
  const { busy } = useTarget(t)
  const otherId = String(r.a === me ? r.b : r.a)
  const act = (a: 'confirm' | 'drop') => void w5.actRelation(r.id, a).then((x) => { if (x.ok) onDone() })
  return (
    <View testID="relation-row" className="gap-1">
      <Row>
        <Go href={{ pathname: '/du/person/[id]', params: { id: otherId } }} label={r.rel} hint={r.conf === 'INFERRED' ? '它猜的' : undefined} />
      </Row>
      {r.evidence ? <Muted n={2}>{r.evidence}</Muted> : null}
      <Row>
        {r.conf === 'INFERRED' ? <Btn small label="对" busy={busy} onPress={() => act('confirm')} /> : null}
        <Btn small variant="ghost" label="不对，去掉" busy={busy} onPress={() => act('drop')} />
      </Row>
      <TargetRefusal target={t} />
    </View>
  )
}
