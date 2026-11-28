// 读 › 身体 (P5 #54, §读5.2, §触6.9 P6): a one-line feeling; a checkup report (photo, PDF, screenshot) uploaded in
// chunks, parsed by the hub, and booked only after I look at the parse and confirm (or delete it); the Health Connect
// switch, off by default — while off the phone reads nothing (src/w5/healthSync.ts). Everything here is mine only:
// no notification ever carries it (src/w5/privacy.ts). Parsed text is untrusted: text only.
import { useMemo, useRef, useState } from 'react'
import { Platform, Switch, View } from 'react-native'
import type { Body } from '../../../../protocol/api/entities.ts'
import { BodyEntryRes, BodyRes, BodySyncRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { addDays, localDate } from '../../src/w5/dates.ts'
import { describe } from '../../src/w5/describe.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { HealthSync } from '../../src/w5/healthSync.ts'
import { bodyKind, bodySource, bytes } from '../../src/w5/labels.ts'
import { checkSource, uploadReport, type UploadSource } from '../../src/w5/upload.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { healthReader, pickReport } from '../../src/body/input'
import { Photo } from '../../src/body/Photo'

type Sync = { on: boolean; since: number | null; last_date: string | null }

export default function BodyPage() {
  const today = localDate(Date.now())
  const [days, setDays] = useState<'30' | '90' | '365'>('30')
  const from = addDays(today, -Number(days))
  const [sync, setSync] = useState<Sync | null>(null)
  const g = useGet('/api/v1/body', BodyRes, { from, to: today }, (d) => { intoStore(store, 'body', d.entries, d.seq); setSync(d.sync) })
  const rows = useList(store, 'body', (r) => r.data.date >= from)
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.ts - a.ts)), [rows])
  const waiting = list.filter((b) => !b.confirmed)
  return (
    <Page title="身体" back={{ href: '/du', label: '读' }} testID="body">
      <Muted>这里的内容只给我看，不进通知。</Muted>
      <Feeling today={today} />
      <Upload onDone={g.reload} />
      {waiting.length ? <Section title="等我确认的解析">{waiting.map((b) => <Unconfirmed key={b.id} b={b} />)}</Section> : null}
      <HealthConnect sync={sync} setSync={setSync} onSynced={g.reload} />
      <Section title="记下的" right={<Chips options={[{ v: '30', label: '30 天' }, { v: '90', label: '90 天' }, { v: '365', label: '一年' }] as const} value={days} onChange={setDays} />}>
        <GetLine g={g} has={list.length > 0} empty="还没有" />
        {list.filter((b) => b.confirmed).map((b) => <Entry key={b.id} b={b} />)}
      </Section>
    </Page>
  )
}

function Feeling({ today }: { today: string }) {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<'note' | 'symptom'>('note')
  const { busy } = useTarget('body')
  return (
    <Section title="一句感受">
      <Chips options={[{ v: 'note', label: '感受' }, { v: 'symptom', label: '不舒服' }] as const} value={kind} onChange={setKind} />
      <Field value={text} onChange={setText} placeholder="今天身体怎么样" max={2000} testID="body-note" />
      <Btn variant="primary" label="记下" busy={busy} disabled={!text.trim()} testID="body-note-save" onPress={() => {
        const summary = text.trim()
        setText('')
        void w5.bodyNote({ kind, summary }, today).then((r) => { if (!r.ok) setText(summary) })
      }} />
      <TargetRefusal target="body" />
    </Section>
  )
}

function Upload({ onDone }: { onDone: () => void }) {
  const [state, setState] = useState<{ name: string; sent: number; total: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const go = async (src: UploadSource | null) => {
    if (!src) return
    const bad = checkSource(src)
    if (bad) return setErr(bad)
    setErr(null); setState({ name: src.name, sent: 0, total: src.size })
    const r = await uploadReport(src, (req) => w5.bodyUploadChunk(req), (sent, total) => setState({ name: src.name, sent, total }))
    setState(null)
    if (!r.ok) return setErr(r.error)
    store.current('body', r.body)
    onDone()
  }
  return (
    <Section title="体检报告">
      <Muted>PDF、照片或截图，最多 32 MiB。传上去先解析，我确认了才记下。</Muted>
      {state ? <Muted>在传 {state.name}：{bytes(state.sent)} / {bytes(state.total)}</Muted> : (
        <Row wrap>
          <Btn label="选文件" testID="body-pick" onPress={() => void pickReport().then(go, () => setErr('没打开文件选择'))} />
          <Photo onShot={(s) => void go(s)} />
        </Row>
      )}
      {err ? <Txt>✗ {err}</Txt> : null}
    </Section>
  )
}

function Unconfirmed({ b }: { b: Body }) {
  const t = `body:${b.id}`
  const { busy } = useTarget(t)
  const [summary, setSummary] = useState(b.summary)
  const [date, setDate] = useState(b.date)
  const [confirm, ask] = useConfirm()
  return (
    <View testID="body-unconfirmed" className="gap-2 border-b border-border pb-2">
      <Muted>{bodyKind(b.kind)} · {bodySource(b.source)}</Muted>
      <Field value={summary} onChange={setSummary} multiline max={4000} />
      <Field value={date} onChange={setDate} placeholder="YYYY-MM-DD" max={10} />
      {describe(b.metrics).map((l, i) => <Muted key={i}>{l}</Muted>)}
      <Row>
        <Btn variant="primary" label="对，记下" busy={busy} testID="body-confirm" onPress={() => void w5.confirmBody(b.id, {
          ...(summary.trim() && summary !== b.summary ? { summary: summary.trim() } : {}),
          ...(/^\d{4}-\d{2}-\d{2}$/.test(date) && date !== b.date ? { date } : {}),
        }).then((r) => { const p = r.ok ? BodyEntryRes.safeParse(r.body) : null; if (p?.success) store.current('body', p.data.body) })} />
        <Btn variant="ghost" label="删掉" busy={busy} onPress={() => ask('这份解析和原件都删掉？', () => void w5.deleteBody(b.id).then((r) => { if (r.ok) store.forget('body', b.id) }))} />
      </Row>
      {confirm}
      <TargetRefusal target={t} />
    </View>
  )
}

function Entry({ b }: { b: Body }) {
  const t = `body:${b.id}`
  const { busy } = useTarget(t)
  const [confirm, ask] = useConfirm()
  return (
    <View testID="body-row" className="gap-1 border-b border-border pb-2">
      <Row>
        <Muted>{b.date} · {bodyKind(b.kind)} · {bodySource(b.source)}</Muted>
        <View className="flex-1" />
        {b.id.startsWith('op:') ? null : <Btn small variant="ghost" label="删" busy={busy} onPress={() => ask('删掉这条？', () => void w5.deleteBody(b.id).then((r) => { if (r.ok) store.forget('body', b.id) }))} />}
      </Row>
      <Txt>{b.summary}</Txt>
      {describe(b.metrics, 4).map((l, i) => <Muted key={i}>{l}</Muted>)}
      {confirm}
      <TargetRefusal target={t} />
    </View>
  )
}

function HealthConnect({ sync, setSync, onSynced }: { sync: Sync | null; setSync: (s: Sync) => void; onSynced: () => void }) {
  const syncRef = useRef(sync)
  syncRef.current = sync
  const [msg, setMsg] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const hs = useMemo(() => new HealthSync({
    reader: healthReader,
    hubSync: () => syncRef.current,
    setHub: (on) => w5.setBodySync(on),
    sendDays: (days) => w5.bodySyncDays({ days }),
    today: () => localDate(Date.now()),
  }), [])
  const android = Platform.OS === 'android'
  const flip = async (on: boolean) => {
    setWorking(true); setMsg(null)
    if (on) {
      const r = await hs.turnOn()
      if (r.ok) { if (r.sync) setSync(r.sync); setMsg(`传了 ${r.saved} 天`); onSynced() } else setMsg(r.why)
    } else {
      const r = await hs.turnOff()
      const p = r.ok ? BodySyncRes.safeParse(r.body) : null
      if (p?.success) setSync(p.data.sync); else if (!r.ok) setMsg(r.error)
    }
    setWorking(false)
  }
  const now = async () => {
    setWorking(true); setMsg(null)
    const r = await hs.syncNow()
    setWorking(false)
    if (r.ok) { if (r.sync) setSync(r.sync); setMsg(`传了 ${r.saved} 天`); onSynced() } else setMsg(r.why)
  }
  return (
    <Section title="Health Connect" testID="body-hc" right={android ? <Switch testID="body-hc-switch" value={!!sync?.on} disabled={working || !sync} onValueChange={(v) => void flip(v)} /> : null}>
      <Muted>{sync?.on ? `开着${sync.last_date ? `，传到 ${sync.last_date}` : ''}。只传每天的汇总（步数、睡眠、心率），不传原始记录。` : '关着：手机上一条都不读。'}</Muted>
      {!android ? <Muted>在安卓手机上开关。</Muted> : null}
      {android && sync?.on ? <Btn small label={working ? '在传…' : '现在同步'} disabled={working} onPress={() => void now()} /> : null}
      {msg ? <Muted>{msg}</Muted> : null}
      <TargetRefusal target="body-sync" />
    </Section>
  )
}
