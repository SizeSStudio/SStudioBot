// 它自己 › 记忆 › 一次提交 (P5 #36): its diff (a large one comes from its blob) and 撤销 (a new revert commit).
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { MemoryCommitRes, MemoryRollbackRes } from '../../../../protocol/api/itself.ts'
import { conn, w5 } from '../../src/conn/client.ts'
import { pullBlob } from '../../src/html/pull.ts'
import { CodeBlock } from '../../src/render/CodeBlock.tsx'
import { Btn } from '../../src/ui/kit.tsx'
import { GetLine, Muted, Page, TargetRefusal, Txt, useConfirm, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function MemoryCommit() {
  const { sha } = useLocalSearchParams<{ sha: string }>()
  const ok = !!sha && /^[0-9a-f]{7,64}$/.test(sha)
  const g = useGet(ok ? `/api/v1/memory/commits/${sha}` : null, MemoryCommitRes)
  const [big, setBig] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const t = `commit:${sha}`
  const { busy } = useTarget(t)
  const [confirm, ask] = useConfirm()
  const c = g.data
  const pull = async (ref: string) => {
    const got = await pullBlob(ref.replace(/^blob:/, ''), 8 * 1024 * 1024, { request: (m, p, o) => conn.request(m, p, o) })
    setBig(got.ok ? new TextDecoder().decode(got.bytes) : `✗ ${got.error}`)
  }
  return (
    <Page title="一次提交" back={{ href: '/self/memory', label: '记忆' }} testID="memory-commit">
      <GetLine g={g} has={!!c} />
      {c ? (
        <>
          <Txt bold>{c.subject}</Txt>
          <Muted>{c.sha.slice(0, 12)} · {when(c.at)}</Muted>
          {c.diff ? <CodeBlock text={c.diff} lang="diff" open /> : null}
          {!c.diff && c.diff_ref && big === null ? <Btn small label="拉下完整 diff" onPress={() => void pull(c.diff_ref!)} /> : null}
          {big !== null ? <CodeBlock text={big} lang="diff" open /> : null}
          <Btn variant="destructive" label="撤销这次提交" busy={busy} testID="memory-rollback" onPress={() => ask('撤销这次提交？会生成一次新的还原提交。', () => void w5.rollbackMemory(c.sha).then((r) => {
            const p = r.ok ? MemoryRollbackRes.safeParse(r.body) : null
            if (p?.success) setMsg(`撤销了：${p.data.sha.slice(0, 7)}`)
          }))} />
          {confirm}
          {msg ? <Muted>{msg}</Muted> : null}
          <TargetRefusal target={t} />
        </>
      ) : null}
    </Page>
  )
}
