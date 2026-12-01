// One self/ page (practice.md and the other editable ones): read, edit, save locked by hash. A 409 brings the page as
// it is now; my text stays in the box and I choose: keep mine on top of the new version, or take theirs. Page text is
// mine but agent-written parts are untrusted: shown through the markdown whitelist, edited as plain text.
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { SelfPagePutRes, SelfPageRes } from '../../../../protocol/api/ledgers.ts'
import { conn, w5 } from '../conn/client.ts'
import { getParsed } from '../w5/fetch.ts'
import { Btn, Row } from '../ui/kit.tsx'
import { Field, GetLine, Md, Muted, Section, Txt, TargetRefusal, useTarget } from '../ui/page.tsx'
import { when } from '../w5/dates.ts'
import { useGet } from '../w5/useGet.ts'

export function PageEditor({ path, editable, empty, bare = false, enabled = true }: { path: string; editable: boolean; empty?: string; bare?: boolean; enabled?: boolean }) {
  const g = useGet(enabled ? `/api/v1/self/page` : null, SelfPageRes, { path })
  const [text, setText] = useState<string | null>(null)
  const [hash, setHash] = useState<string | null>(null)
  const [theirs, setTheirs] = useState<{ text: string; hash: string } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const target = `self_page:${path}`
  const { busy } = useTarget(target)
  useEffect(() => { if (g.data && text === null) setHash(g.data.hash) }, [g.data, text])
  const save = async () => {
    if (text === null || !hash) return
    setMsg(null)
    const r = await w5.putSelfPage(path, text, hash)
    if (r.ok) {
      const p = SelfPagePutRes.safeParse(r.body)
      setText(null); setTheirs(null); setMsg(p.success && !p.data.changed ? '没有变化' : '存好了'); g.reload()
      return
    }
    if (r.status === 409) {
      // the 409 carries only the hash now (Conflict.hash): fetch the page to show it beside mine
      const cur = await getParsed(conn, '/api/v1/self/page', SelfPageRes, { path })
      if (cur.ok) setTheirs({ text: cur.data.text, hash: cur.data.hash })
      setMsg('这页在别处改过了')
    }
  }
  const page = g.data
  return (
    <View className="gap-3">
      <GetLine g={g} has={!!page} />
      {page && text === null ? (
        bare ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              {page.mtime ? <Muted>改于 {when(page.mtime)}</Muted> : <View />}
              {editable ? <Btn small variant="ghost" label="改" testID="page-edit" onPress={() => { setText(page.text); setHash(page.hash) }} /> : null}
            </View>
            {!page.text.trim() ? <Muted>{empty ?? '还是空的'}</Muted> : path.endsWith('.md') ? <Md text={page.text} /> : <Txt>{page.text}</Txt>}
          </View>
        ) : (
          <Section right={editable ? <Btn small label="改" testID="page-edit" onPress={() => { setText(page.text); setHash(page.hash) }} /> : null}>
            {page.mtime ? <Muted>改于 {when(page.mtime)}</Muted> : null}
            {/* chart files that aren't markdown show as they are */}
            {!page.text.trim() ? <Muted>{empty ?? '还是空的'}</Muted> : path.endsWith('.md') ? <Md text={page.text} /> : <Txt>{page.text}</Txt>}
          </Section>
        )
      ) : null}
      {text !== null ? (
        <Section title="改">
          <Field value={text} onChange={setText} multiline mono max={200_000} testID="page-text" />
          <Row>
            <Btn variant="primary" label="保存" busy={busy} testID="page-save" onPress={() => void save()} />
            <Btn variant="ghost" label="算了" onPress={() => { setText(null); setTheirs(null) }} />
          </Row>
        </Section>
      ) : null}
      {theirs ? (
        <Section title="现在主上的这一页">
          <Md text={theirs.text} />
          <Row wrap>
            <Btn label="用我的覆盖它" busy={busy} onPress={() => { setHash(theirs.hash); setTheirs(null); setMsg('再点一次保存就用我的') }} />
            <Btn variant="ghost" label="用它的，丢掉我的" onPress={() => { setText(null); setTheirs(null); g.reload() }} />
          </Row>
        </Section>
      ) : null}
      {msg ? <Txt>{msg}</Txt> : null}
      <TargetRefusal target={target} />
    </View>
  )
}
