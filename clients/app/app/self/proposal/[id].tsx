// 它自己 › 提案 › 一条 (P5 #35, §进2.4, §进3.1): problem, hypothesis, change, evidence, the replay; held ones show what
// I said against what it saw me do. 批 / 拒 (with why) are the same decide as its card — the first answer from any end
// wins; a live change can be rolled back. Old and new file text come from blobs, shown as text.
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { ProposalDecideRes, ProposalRes } from '../../../../../protocol/api/itself.ts'
import type { BlobRef } from '../../../../../protocol/api/entities.ts'
import { conn, store, w5 } from '../../../src/conn/client.ts'
import { pullBlob } from '../../../src/html/pull.ts'
import { CodeBlock } from '../../../src/render/CodeBlock.tsx'
import { useEntity } from '../../../src/store/hooks.ts'
import { Btn, Row } from '../../../src/ui/kit.tsx'
import { Field, GetLine, Go, Md, Muted, Page, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../../../src/ui/page.tsx'
import { when } from '../../../src/w5/dates.ts'
import { describe } from '../../../src/w5/describe.ts'
import { proposalStatus } from '../../../src/w5/labels.ts'
import { refRoute } from '../../../src/w5/refs.ts'
import { useGet } from '../../../src/w5/useGet.ts'

export default function ProposalPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const g = useGet(id ? `/api/v1/proposals/${encodeURIComponent(id)}` : null, ProposalRes, undefined, (d) => store.current('proposal', d.proposal, d.seq))
  const p = useEntity(store, 'proposal', id)?.data
  const t = `proposal:${id}`
  const { busy } = useTarget(t)
  const [note, setNote] = useState<string | null>(null)
  const [confirm, ask] = useConfirm()
  const decide = (action: 'approve' | 'reject' | 'rollback', n?: string) => void w5.decideProposal(p!.id, { action, ...(n ? { note: n } : {}) }).then((r) => {
    const x = r.ok ? ProposalDecideRes.safeParse(r.body) : null
    if (x?.success) store.current('proposal', x.data.proposal)
    if (r.ok) setNote(null)
  })
  const canDecide = p && (p.status === 'proposed' || p.status === 'held')
  const canRollback = p && (p.status === 'live' || p.status === 'kept')
  return (
    <Page title="提案" back={{ href: '/self/proposals', label: '提案' }} testID="proposal">
      <GetLine g={g} has={!!p} />
      {p ? (
        <>
          <Muted>{[`${p.tier} 级`, proposalStatus(p.status), p.target, p.ts ? when(p.ts) : null].filter(Boolean).join(' · ')}</Muted>
          {p.held ? (
            <Section title="先挂着：我说的和我做的不一样">
              {p.held.said.map((s, i) => <Txt key={`s${i}`}>说：{s}</Txt>)}
              {p.held.used.map((s, i) => <Txt key={`u${i}`}>做：{s}</Txt>)}
              <Muted>周、月复盘时会问我；在这里批也会放行它。</Muted>
            </Section>
          ) : null}
          {p.problem ? <Section title="问题"><Md text={p.problem} /></Section> : null}
          {p.hypothesis ? <Section title="它猜"><Md text={p.hypothesis} /></Section> : null}
          {p.change ? <Section title="要改的"><Md text={p.change} /></Section> : null}
          {p.evidence.length ? (
            <Section title={`依据（${p.evidence.length}）`}>
              {p.evidence.map((e) => { const r = refRoute(e); return r ? <Go key={e} href={r} label={e} /> : <Muted key={e}>{e}</Muted> })}
            </Section>
          ) : null}
          {p.replay ? <Section title="重放">{describe(p.replay).map((l, i) => <Muted key={i}>{l}</Muted>)}</Section> : null}
          {p.old_ref || p.new_ref ? <Versions oldRef={p.old_ref} newRef={p.new_ref} oldV={p.old_version} newV={p.new_version} /> : null}
          {p.pr_url ? <Muted>PR：{p.pr_url}</Muted> : null}
          {p.task_id ? <Go href={{ pathname: '/task/[id]', params: { id: p.task_id } }} label="改代码的任务" /> : null}
          {p.applied_at ? <Muted>上线 {when(p.applied_at)}{p.applied_sha ? ` · ${p.applied_sha.slice(0, 7)}` : ''}{p.review_due ? ` · ${when(p.review_due)} 复查` : ''}</Muted> : null}
          {p.decide_note ? <Muted>说明：{p.decide_note}</Muted> : null}
          {canDecide ? (
            note === null ? (
              <Row>
                <Btn variant="primary" label="批" busy={busy} testID="proposal-approve" onPress={() => decide('approve')} />
                <Btn label="拒" busy={busy} testID="proposal-reject" onPress={() => setNote('')} />
              </Row>
            ) : (
              <View className="gap-1">
                <Field value={note} onChange={setNote} placeholder="为什么不要（它会记住，不再提同样的）" max={1000} multiline />
                <Row>
                  <Btn variant="destructive" label="拒" busy={busy} testID="proposal-reject-confirm" onPress={() => decide('reject', note.trim() || undefined)} />
                  <Btn variant="ghost" label="算了" onPress={() => setNote(null)} />
                </Row>
              </View>
            )
          ) : null}
          {canRollback ? <Btn variant="destructive" label="回滚" busy={busy} testID="proposal-rollback" onPress={() => ask(p.tier === 'C' ? '回滚这个改动？会开一个还原任务。' : '回滚到旧版本？', () => decide('rollback'))} /> : null}
          {confirm}
          <TargetRefusal target={t} />
        </>
      ) : null}
    </Page>
  )
}

function Versions({ oldRef, newRef, oldV, newV }: { oldRef: BlobRef | null; newRef: BlobRef | null; oldV: string | null; newV: string | null }) {
  const [text, setText] = useState<{ old: string; new: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const pull = async (b: BlobRef | null) => {
    if (!b) return ''
    const got = await pullBlob(b.ref.slice(5), 2 * 1024 * 1024, { request: (m, p, o) => conn.request(m, p, o) })
    return got.ok ? new TextDecoder().decode(got.bytes) : `✗ ${got.error}`
  }
  return (
    <Section title={`文件 ${oldV ?? '—'} → ${newV ?? '—'}`}>
      {text ? (
        <>
          <Muted>旧</Muted><CodeBlock text={text.old} lang="yaml" open={false} />
          <Muted>新</Muted><CodeBlock text={text.new} lang="yaml" open />
        </>
      ) : (
        <>
          {newRef ? <Muted n={6}>{newRef.preview}</Muted> : null}
          <Btn small label={busy ? '在拉…' : '看新旧全文'} disabled={busy} onPress={() => { setBusy(true); void Promise.all([pull(oldRef), pull(newRef)]).then(([o, n]) => { setText({ old: o, new: n }); setBusy(false) }) }} />
        </>
      )}
    </Section>
  )
}
