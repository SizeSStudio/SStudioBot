// 它自己 › 记忆 › 一页 (P5 #37). Agent-written: markdown whitelist, no HTML, no remote images.
import { useLocalSearchParams } from 'expo-router'
import { MemoryPageRes } from '../../../../protocol/api/itself.ts'
import { GetLine, Md, Muted, Page } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function MemoryPage() {
  const { path } = useLocalSearchParams<{ path: string }>()
  const g = useGet(path ? '/api/v1/memory/page' : null, MemoryPageRes, { path })
  const p = g.data?.page
  return (
    <Page title={p?.title ?? path ?? '页'} back={{ href: '/self/memory', label: '记忆' }} testID="memory-page">
      <GetLine g={g} has={!!g.data} />
      {p ? <Muted>{[p.path, p.visibility === 'owner' ? '只给我' : p.visibility, p.mtime ? when(p.mtime) : null].filter(Boolean).join(' · ')}</Muted> : null}
      <Md text={g.data?.text} />
    </Page>
  )
}
