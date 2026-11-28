// 它自己 › 配置 › 改动记录 (P5 #44): every config change, newest first, with who / where it came from and its diff
// (self.yaml and self/ pages say only that they changed). Diffs are untrusted: text only.
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { ConfigChangesRes } from '../../../../protocol/api/itself.ts'
import { store } from '../../src/conn/client.ts'
import { CodeBlock } from '../../src/render/CodeBlock.tsx'
import { useList } from '../../src/store/hooks.ts'
import { Btn } from '../../src/ui/kit.tsx'
import { Field, GetLine, Muted, Page } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function ConfigChanges() {
  const [file, setFile] = useState('')
  const [before, setBefore] = useState<string | undefined>(undefined)
  const g = useGet('/api/v1/config/changes', ConfigChangesRes, { file: file.trim() || undefined, before }, (d) => intoStore(store, 'config', d.changes, d.seq))
  const rows = useList(store, 'config', (r) => !file.trim() || r.data.file === file.trim())
  const list = useMemo(() => rows.map((r) => r.data).sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)), [rows])
  return (
    <Page title="改动记录" back={{ href: '/self/config', label: '配置' }} testID="config-changes">
      <Field value={file} onChange={(v) => { setFile(v); setBefore(undefined) }} placeholder="只看某个文件" max={100} />
      <GetLine g={g} has={list.length > 0} empty="没有改动" />
      {list.map((c) => (
        <View key={c.id} testID="config-change" className="gap-1 border-b border-border pb-2">
          <Muted>{[c.file, c.ts ? when(c.ts) : null, c.source, c.actor].filter(Boolean).join(' · ')}</Muted>
          {c.diff ? <CodeBlock text={c.diff} lang="diff" open={false} /> : null}
        </View>
      ))}
      {g.data?.next_before ? <Btn small variant="ghost" label="更早的" onPress={() => setBefore(g.data!.next_before!)} /> : null}
    </Page>
  )
}
