// 读 › 时间线 › 导入 (P5 #25): copy the prompt into another tool, paste what it gives back, look at the preview (writes
// nothing), apply exactly that preview (its token), undo an import later. Pasted text and the preview are untrusted:
// text only.
import { useState } from 'react'
import { View } from 'react-native'
import { ImportPreviewRes, ImportsRes } from '../../../../protocol/api/ledgers.ts'
import { conn, w5 } from '../../src/conn/client.ts'
import { CodeBlock } from '../../src/render/CodeBlock.tsx'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Field, GetLine, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { describe } from '../../src/w5/describe.ts'
import { postParsed } from '../../src/w5/fetch.ts'
import { importStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'
import type { z } from 'zod'

export default function Imports() {
  const g = useGet('/api/v1/imports', ImportsRes)
  const [origin, setOrigin] = useState('')
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<z.infer<typeof ImportPreviewRes> | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const { busy } = useTarget('import')
  const [confirm, ask] = useConfirm()
  const look = async () => {
    setLooking(true); setErr(null)
    const r = await postParsed(conn, '/api/v1/imports/preview', { origin: origin.trim().slice(0, 60) || 'paste', text }, ImportPreviewRes)
    setLooking(false)
    if (r.ok) setPreview(r.data); else setErr(r.error)
  }
  const apply = async () => {
    if (!preview) return
    const r = await w5.applyImport(preview.token)
    if (r.ok) { setPreview(null); setText(''); g.reload() }
  }
  return (
    <Page title="导入" back={{ href: '/du/timeline', label: '时间线' }} testID="imports">
      <GetLine g={g} has={!!g.data} />
      {g.data ? (
        <Section title="1. 把这段提示词贴到别的工具里">
          <CodeBlock text={g.data.prompt} lang="markdown" open={false} />
        </Section>
      ) : null}
      <Section title="2. 把它给的结果贴回来">
        <Field value={origin} onChange={setOrigin} placeholder="从哪来的（比如 微信、旧笔记）" max={60} />
        <Field value={text} onChange={(t) => { setText(t); setPreview(null) }} placeholder="贴在这里" multiline max={500_000} testID="import-text" />
        <Btn label={looking ? '在看…' : '先看看会导入什么'} disabled={!text.trim() || looking} onPress={() => void look()} testID="import-preview" />
        {err ? <Muted>{err}</Muted> : null}
      </Section>
      {preview ? (
        <Section title="3. 预览（还没写入）" testID="import-preview-box">
          {Object.entries(preview.counts).map(([k, n]) => <Muted key={k}>{k}：{n}</Muted>)}
          {describe(preview.summary).map((l, i) => <Muted key={i}>{l}</Muted>)}
          {preview.errors.map((e, i) => <Txt key={i}>✗ {e}</Txt>)}
          <Btn variant="primary" label="就导入这些" busy={busy} testID="import-apply" onPress={() => ask('导入后可以在下面的记录里撤销。导入？', () => void apply())} />
          {confirm}
          <TargetRefusal target="import" />
        </Section>
      ) : null}
      {g.data?.imports.length ? (
        <Section title="导入过的">
          {g.data.imports.map((i) => <ImportLine key={i.id} i={i} onDone={g.reload} />)}
        </Section>
      ) : null}
    </Page>
  )
}

function ImportLine({ i, onDone }: { i: z.infer<typeof ImportsRes>['imports'][number]; onDone: () => void }) {
  const t = `import:${i.id}`
  const { busy } = useTarget(t)
  return (
    <View testID="import-row" className="gap-1 border-b border-border pb-2">
      <Row>
        <Muted>{[when(i.ts), i.origin, importStatus(i.status)].filter(Boolean).join(' · ')}</Muted>
        <View className="flex-1" />
        {i.status === 'applied' ? <Btn small label="撤销" busy={busy} onPress={() => void w5.undoImport(i.id).then((r) => { if (r.ok) onDone() })} /> : null}
      </Row>
      {describe(i.summary, 3).map((l, k) => <Muted key={k}>{l}</Muted>)}
      <TargetRefusal target={t} />
    </View>
  )
}
