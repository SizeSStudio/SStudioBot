// 它自己 › 配置 › 一个文件 (P5 #42, #43): the form (preview what a save would do; widening asks for the explicit tick)
// or the raw YAML (same checks: hash lock, zod, widening), and rollback to an earlier version. The hub decides what
// widens; this screen never sends `ack` without the tick, and only with the keys the hub named (src/w5/config.ts).
import { useEffect, useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { FormPayload, FormPreview } from '../../../../../protocol/api/config-form.ts'
import { ConfigRawRes, ConfigSaveRes } from '../../../../../protocol/api/itself.ts'
import { conn, w5 } from '../../../src/conn/client.ts'
import { Btn, Row } from '../../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Muted, Page, Section, TargetRefusal, Txt, WidenAck, useConfirm, useTarget } from '../../../src/ui/page.tsx'
import { ackFor, errorLines, outcomeOf } from '../../../src/w5/config.ts'
import { when } from '../../../src/w5/dates.ts'
import { postParsed } from '../../../src/w5/fetch.ts'
import { useGet } from '../../../src/w5/useGet.ts'
import { FormEditor } from '../../../src/w5ui/FormEditor.tsx'

export default function ConfigFile() {
  const { file } = useLocalSearchParams<{ file: string }>()
  const enc = encodeURIComponent(file ?? '')
  const raw = useGet(file ? `/api/v1/config/${enc}` : null, ConfigRawRes)
  const form = useGet(file ? `/api/v1/config/${enc}/form` : null, FormPayload)
  const hasForm = !!form.data
  const [mode, setMode] = useState<'form' | 'raw'>('form')
  const shown = hasForm ? mode : 'raw'
  const reloadBoth = () => { raw.reload(); form.reload() }
  return (
    <Page title={form.data?.spec.title ?? file ?? '配置'} back={{ href: '/self/config', label: '配置' }} testID="config-file-page">
      <Muted>{file}</Muted>
      {hasForm ? <Chips options={[{ v: 'form', label: '表单' }, { v: 'raw', label: '原文' }] as const} value={shown} onChange={setMode} testID="config-mode" /> : null}
      {shown === 'form' ? (
        <>
          <GetLine g={form} has={hasForm} />
          {form.data && file ? (
            <FormEditor form={form.data} io={{
              target: `config:${file}`,
              save: (values, hash, ack) => w5.saveConfigForm(file, values, hash, ack),
              rollback: (sha, ack) => w5.rollbackConfig(file, sha, ack),
              preview: async (values, hash) => {
                const r = await postParsed(conn, `/api/v1/config/${enc}/form/preview`, { values, hash }, FormPreview)
                return r.ok ? r : { ok: false as const, error: r.error }
              },
              reload: reloadBoth,
            }} />
          ) : null}
        </>
      ) : (
        <>
          <GetLine g={raw} has={!!raw.data} />
          {raw.data && file ? <RawEditor file={file} data={raw.data} reload={reloadBoth} /> : null}
        </>
      )}
    </Page>
  )
}

type Raw = { file: string; yaml: string; hash: string; exists: boolean; history: { sha: string; at: number; subject: string }[] }
type Pending = { kind: 'save'; yaml: string; hash: string } | { kind: 'rollback'; sha: string }

function RawEditor({ file, data, reload }: { file: string; data: Raw; reload: () => void }) {
  const [text, setText] = useState(data.yaml)
  const [base, setBase] = useState(data.hash)
  const [dirty, setDirty] = useState(false)
  const [ack, setAck] = useState<{ keys: string[]; pending: Pending } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [errs, setErrs] = useState<string[]>([])
  const target = `config:${file}`
  const { busy } = useTarget(target)
  const [confirm, ask] = useConfirm()
  useEffect(() => { if (!dirty) { setText(data.yaml); setBase(data.hash) } }, [data, dirty])
  const send = async (pending: Pending, keys?: string[]) => {
    setMsg(null)
    const r = pending.kind === 'save' ? await w5.saveConfigRaw(file, pending.yaml, pending.hash, keys) : await w5.rollbackConfig(file, pending.sha, keys)
    const o = outcomeOf(r)
    if (o.kind === 'saved') {
      const p = ConfigSaveRes.safeParse(o.body)
      setAck(null); setErrs([]); setDirty(false)
      setMsg(p.success ? (p.data.changed ? `存好了${p.data.widened.length ? `（放宽了：${p.data.widened.join('、')}）` : ''}` : '没有变化') : '存好了')
      reload()
    } else if (o.kind === 'need_ack') setAck({ keys: o.keys, pending })
    else if (o.kind === 'stale') { setAck(null); setMsg('文件在别处改过了。我改的还在框里：可以用主上的新版本作底再存，或者丢掉我的。') }
    else if (o.kind === 'invalid') { setAck(null); setErrs(errorLines(o.errors)); setMsg(o.error) }
    else { setAck(null); setMsg(o.error) }
  }
  return (
    <>
      {!data.exists ? <Muted>文件还没有：存了就建出来。</Muted> : null}
      <Field value={text} onChange={(t) => { setText(t); setDirty(true); setAck(null) }} multiline mono max={1_000_000} testID="config-raw" />
      {errs.length ? <Section title="没过">{errs.map((l, i) => <Txt key={i}>✗ {l}</Txt>)}</Section> : null}
      {ack ? <WidenAck keys={ack.keys} busy={!!busy} onCancel={() => setAck(null)} onAck={(t) => { const k = ackFor(ack.keys, t); if (k) void send(ack.pending, k) }} /> : null}
      <Row wrap>
        <Btn variant="primary" label="保存" busy={busy} disabled={!dirty || !!ack} testID="config-raw-save" onPress={() => void send({ kind: 'save', yaml: text, hash: base })} />
        {dirty ? <Btn variant="ghost" label="丢掉我的改动" onPress={() => { setDirty(false); setText(data.yaml); setBase(data.hash); setErrs([]); setAck(null) }} /> : null}
        {dirty && base !== data.hash ? <Btn label="用主上的新版本作底" onPress={() => setBase(data.hash)} /> : null}
        <Btn variant="ghost" label="重新载入" onPress={reload} />
      </Row>
      {msg ? <Muted>{msg}</Muted> : null}
      <TargetRefusal target={target} />
      {data.history.length ? (
        <Section title="以前的版本">
          {data.history.slice(0, 20).map((h) => (
            <Row key={h.sha}>
              <Muted n={1}>{when(h.at)} · {h.subject}</Muted>
              <Btn small variant="ghost" label="回到这版" busy={busy} onPress={() => ask(`回到 ${h.sha.slice(0, 7)}？会生成一次新的提交。`, () => void send({ kind: 'rollback', sha: h.sha }))} />
            </Row>
          ))}
          {confirm}
        </Section>
      ) : null}
    </>
  )
}
