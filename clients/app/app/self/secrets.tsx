// 它自己 › 配置 › 密钥 (P5 #40). Write-only (底线, §底3.6): the hub sends names, set or not, and who uses each — never a
// value — and this screen never shows, keeps or logs one. The value lives in this row's input state only until submit:
// it is taken, the input is cleared at once, and the write goes out only while connected (actions.setSecret is
// sensitive: not queued, forgotten once answered). No reveal toggle, no "copy", no draft kept across screens.
import { useState } from 'react'
import { View } from 'react-native'
import { SecretRes, SecretsRes } from '../../../../protocol/api/itself.ts'
import { useConn, w5 } from '../../src/conn/client.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Field, GetLine, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { useGet } from '../../src/w5/useGet.ts'

/** SecretPutReq: one line, 1–8192 chars */
const okValue = (v: string) => v.length > 0 && v.length <= 8192 && !/[\r\n\0]/.test(v)

export default function Secrets() {
  const g = useGet('/api/v1/secrets', SecretsRes)
  const live = useConn().s === 'live'
  const [confirm, ask] = useConfirm()
  const list = g.data?.secrets ?? []
  return (
    <Page title="密钥" back={{ href: '/self/config', label: '配置' }} testID="secrets">
      <Muted>只能设和清，看不到值。设的时候必须连着主，不会存在这台设备上等着重发。</Muted>
      {!live ? <Muted>没连上主：现在不能设或清。</Muted> : null}
      {confirm}
      <GetLine g={g} has={list.length > 0} empty="主上没有用到密钥的地方" />
      {list.length ? (
        <Section>
          {list.map((s) => <SecretRow key={s.name} s={s} live={live} ask={ask} onDone={g.reload} />)}
        </Section>
      ) : null}
    </Page>
  )
}

function SecretRow({ s, live, ask, onDone }: {
  s: { name: string; set: boolean; used_by: string[]; settable: boolean }; live: boolean; ask: (q: string, go: () => void) => void; onDone: () => void
}) {
  const target = `secret:${s.name}`
  const { busy } = useTarget(target)
  const [open, setOpen] = useState(false)
  const [val, setVal] = useState('')
  const [note, setNote] = useState<string | null>(null)

  const close = () => { setVal(''); setOpen(false) }
  const submit = () => {
    const v = val
    close() // the input is empty before the write even starts
    if (!okValue(v)) { setNote('要一行、不超过 8192 个字'); return }
    setNote(null)
    void w5.setSecret(s.name, v).then((r) => {
      if (!r.ok) { if (r.status === 0) setNote('没连上主，没设'); return }
      const p = SecretRes.safeParse(r.body)
      setNote(p.success ? (p.data.replaced ? '换好了' : '设好了') : '设好了')
      onDone()
    })
  }
  const clear = () => ask(`清掉 ${s.name}？用到它的地方会停下来。`, () => {
    setNote(null)
    void w5.clearSecret(s.name).then((r) => {
      if (!r.ok) return
      const p = SecretRes.safeParse(r.body)
      setNote(p.success && !p.data.replaced ? '本来就没设' : '清掉了')
      onDone()
    })
  })

  return (
    <View testID="secret-row" className="gap-1 border-b border-border pb-2">
      <Row>
        <Txt bold>{s.name}</Txt>
        <View className="flex-1" />
        <Muted>{s.set ? '已设' : '没设'}</Muted>
      </Row>
      <Muted>{s.used_by.length ? `用到它的：${s.used_by.join('、')}` : '现在没有地方用它'}</Muted>
      {!s.settable ? <Muted>连接本身靠它，只能在主那台机器上用命令行设。</Muted> : open ? (
        <>
          <Field value={val} onChange={setVal} placeholder={s.set ? '新的值（会换掉旧的）' : '值'} secure max={8192} testID="secret-input" />
          <Row>
            <Btn small variant="primary" label={s.set ? '换' : '设'} busy={busy} disabled={!live || !val} onPress={submit} testID="secret-submit" />
            <Btn small variant="ghost" label="算了" onPress={close} />
          </Row>
        </>
      ) : (
        <Row>
          <Btn small variant="ghost" label={s.set ? '换一个' : '设'} disabled={!live} onPress={() => { setNote(null); setOpen(true) }} testID="secret-open" />
          {s.set ? <Btn small variant="ghost" label="清掉" busy={busy} disabled={!live} onPress={clear} testID="secret-clear" /> : null}
        </Row>
      )}
      {note ? <Muted>{note}</Muted> : null}
      <TargetRefusal target={target} />
    </View>
  )
}
