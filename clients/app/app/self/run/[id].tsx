// 它自己 › 运行 › 一条 (P5 #11, #12): the run, its items, and 链路 — each model request with tokens, cache, cost and the
// versions it was built from; the whole request (already redacted by the proxy) pulled from its blob on demand. All of
// it is untrusted text: shown as text, never rendered.
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { RunRequestsRes, RunRes } from '../../../../../protocol/api/itself.ts'
import { conn, store } from '../../../src/conn/client.ts'
import { CodeBlock } from '../../../src/render/CodeBlock.tsx'
import { pullBlob } from '../../../src/html/pull.ts'
import { Btn } from '../../../src/ui/kit.tsx'
import { GetLine, Go, Md, Muted, Page, Section, Txt } from '../../../src/ui/page.tsx'
import { hhmm, when } from '../../../src/w5/dates.ts'
import { describe } from '../../../src/w5/describe.ts'
import { money, tokens } from '../../../src/w5/labels.ts'
import { gunzipText } from '../../../src/w5/gunzip.ts'
import { useGet } from '../../../src/w5/useGet.ts'

export default function RunPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const g = useGet(id ? `/api/v1/runs/${encodeURIComponent(id)}` : null, RunRes, undefined, (d) => store.current('run', d.run, d.seq))
  const [trace, setTrace] = useState(false)
  const req = useGet(trace && id ? `/api/v1/runs/${encodeURIComponent(id)}/requests` : null, RunRequestsRes)
  const r = g.data?.run
  return (
    <Page title="一条运行" back={{ href: '/self/runs', label: '运行' }} testID="run">
      <GetLine g={g} has={!!r} />
      {r ? (
        <>
          <Muted>{[r.lane, r.role, r.tier, r.model, r.status, r.stop_reason, r.started ? when(r.started) : null, r.ended && r.started ? `${Math.round((r.ended - r.started) / 1000)} 秒` : null].filter(Boolean).join(' · ')}</Muted>
          {r.error ? <Txt>✗ {r.error}</Txt> : null}
          {r.task_id ? <Go href={{ pathname: '/task/[id]', params: { id: r.task_id } }} label="它的任务" /> : null}
          <Section title="过程">
            {g.data!.items.map((it) => (
              <View key={it.id} className="gap-0.5 border-b border-border pb-1">
                <Muted>{hhmm(it.ts)} · {it.kind}{it.name ? ` · ${it.name}` : ''}{it.status !== 'done' ? ` · ${it.status}` : ''}{it.truncated ? ' · 截断了' : ''}</Muted>
                {it.kind === 'assistant' && typeof (it.body as { text?: unknown } | null)?.text === 'string'
                  ? <Md text={(it.body as { text: string }).text} />
                  : describe(it.body, 6).map((l, i) => <Muted key={i}>{l}</Muted>)}
              </View>
            ))}
            {!g.data!.items.length ? <Muted>没有</Muted> : null}
          </Section>
          <Btn label={trace ? '收起链路' : '链路：每次模型请求'} testID="run-trace" onPress={() => setTrace((t) => !t)} />
          {trace ? (
            <Section title="链路">
              <GetLine g={req} has={!!req.data} />
              {req.data?.requests.map((q) => <RequestLine key={q.id} q={q} />)}
              {req.data && !req.data.requests.length ? <Muted>这条没有模型请求</Muted> : null}
            </Section>
          ) : null}
        </>
      ) : null}
    </Page>
  )
}

type Req = { id: string; ts: number; tier: string | null; model: string | null; input_tokens: number | null; output_tokens: number | null; cache_read: number | null; cache_write: number | null; cost: number | null; status: number | null; ms: number | null; versions: Record<string, string>; body_ref: string | null }

function RequestLine({ q }: { q: Req }) {
  const [full, setFull] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const sha = q.body_ref?.replace(/^blob:/, '') ?? null
  const pull = async () => {
    if (!sha) return
    setBusy(true)
    const got = await pullBlob(sha, 8 * 1024 * 1024, { request: (m, p, o) => conn.request(m, p, o) })
    setBusy(false)
    if (!got.ok) return setFull(`✗ ${got.error}`)
    const text = await gunzipText(got.bytes)
    setFull(text ?? '✗ 这台上解不开压缩（在桌面或网页上看）')
  }
  return (
    <View testID="request-row" className="gap-0.5 border-b border-border pb-2">
      <Txt>{hhmm(q.ts)} · {q.tier ?? ''} {q.model ?? ''}{q.status && q.status !== 200 ? ` · ${q.status}` : ''}{q.ms !== null ? ` · ${(q.ms / 1000).toFixed(1)}s` : ''}</Txt>
      <Muted>入 {tokens(q.input_tokens)} · 出 {tokens(q.output_tokens)} · 缓存读 {tokens(q.cache_read)} · 缓存写 {tokens(q.cache_write)} · {money(q.cost)}</Muted>
      {Object.keys(q.versions).length ? <Muted>{Object.entries(q.versions).map(([k, v]) => `${k}@${v}`).join(' · ')}</Muted> : null}
      {sha && full === null ? <Btn small variant="ghost" label={busy ? '在拉…' : '完整请求'} disabled={busy} onPress={() => void pull()} /> : null}
      {full !== null ? <CodeBlock text={full.slice(0, 400_000)} lang="json" open={false} /> : null}
    </View>
  )
}
