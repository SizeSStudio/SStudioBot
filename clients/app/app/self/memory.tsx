// 它自己 › 记忆 (P5 #33, #36, #37): agent-home commits (one opens with its diff and can be undone), the pages and a
// search over them, and 整理 — what the last dream did and its three limits (changed in the jobs.yaml form, where
// loosening one asks for the explicit tick). Page text, subjects and diffs are untrusted: text and the markdown whitelist.
import { useState } from 'react'
import { View } from 'react-native'
import { DreamRes, MemoryLogRes, MemoryPagesRes, MemorySearchRes } from '../../../../protocol/api/itself.ts'
import { Btn } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

const TABS = [{ v: 'log', label: '提交' }, { v: 'pages', label: '页面' }, { v: 'dream', label: '整理' }] as const

export default function Memory() {
  const [tab, setTab] = useState<(typeof TABS)[number]['v']>('log')
  return (
    <Page title="记忆" back={{ href: '/self', label: '它自己' }} testID="memory">
      <Chips options={TABS} value={tab} onChange={setTab} />
      {tab === 'log' ? <Log /> : tab === 'pages' ? <Pages /> : <Dream />}
    </Page>
  )
}

function Log() {
  const [before, setBefore] = useState<string | undefined>(undefined)
  const g = useGet('/api/v1/memory/log', MemoryLogRes, { before })
  return (
    <>
      <GetLine g={g} has={!!g.data?.commits.length} empty="没有提交" />
      {g.data?.commits.map((c) => (
        <Go key={c.sha} href={{ pathname: '/self/memory-commit', params: { sha: c.sha } }} testID="commit-row"
          label={c.subject} hint={[c.sha.slice(0, 7), c.by, when(c.at), `${c.files.length} 个文件`].filter(Boolean).join(' · ')} />
      ))}
      {g.data?.next_before ? <Btn small variant="ghost" label="更早的" onPress={() => setBefore(g.data!.next_before!)} /> : null}
    </>
  )
}

function Pages() {
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const pages = useGet('/api/v1/memory/pages', MemoryPagesRes, { q: q.trim() || undefined })
  const hits = useGet(search ? '/api/v1/memory/search' : null, MemorySearchRes, { q: search })
  return (
    <>
      <Section title="全文搜">
        <Field value={search} onChange={setSearch} placeholder="搜内容" max={200} testID="memory-search" />
        {search ? <GetLine g={hits} has={!!hits.data?.hits.length} empty="没搜到" /> : null}
        {search ? hits.data?.hits.map((h) => (
          <View key={h.path} className="gap-0.5">
            <Go href={{ pathname: '/self/memory-page', params: { path: h.path } }} label={h.title ?? h.path} />
            <Muted n={3}>{h.snippet}</Muted>
          </View>
        )) : null}
      </Section>
      <Field value={q} onChange={setQ} placeholder="按名字筛页面" max={200} />
      <GetLine g={pages} has={!!pages.data?.pages.length} empty="没有页面" />
      {pages.data?.pages.map((p) => (
        <Go key={p.path} href={{ pathname: '/self/memory-page', params: { path: p.path } }} testID="memory-page-row"
          label={p.title ?? p.path} hint={[p.visibility === 'owner' ? '只给我' : p.visibility, p.mtime ? when(p.mtime) : null].filter(Boolean).join(' · ')} />
      ))}
    </>
  )
}

function Dream() {
  const g = useGet('/api/v1/dream', DreamRes)
  const d = g.data
  return (
    <>
      <GetLine g={g} has={!!d} />
      {d ? (
        <>
          <Section title="三个数" right={<Go href={{ pathname: '/self/config/[file]', params: { file: 'jobs.yaml' } }} label="改" />}>
            <Muted>一次最多删 {d.limits.max_delete} · 最多加 {d.limits.max_add} · {d.limits.archive_days} 天没用的归档</Muted>
            <Muted>调松任何一个都算放宽，保存时要我确认。</Muted>
          </Section>
          <Section title="上次整理">
            {d.last ? (
              <>
                <Muted>{when(d.last.at)} · 加 {d.last.added} · 删 {d.last.deleted} · 归档 {d.last.archived}{d.last.sent ? ' · 告诉过我' : ''}</Muted>
                {d.last.notes.map((n, i) => <Txt key={i}>· {n}</Txt>)}
                {d.last.commits.map((c) => <Go key={c.sha} href={{ pathname: '/self/memory-commit', params: { sha: c.sha } }} label={c.subject} hint={c.sha.slice(0, 7)} />)}
              </>
            ) : <Muted>还没整理过</Muted>}
          </Section>
        </>
      ) : null}
    </>
  )
}
