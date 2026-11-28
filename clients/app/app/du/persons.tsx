// 读 › 人 (P5 #20): the persons it knows, searched by name or alias, filtered by circle. Names come from chats:
// untrusted text, shown as text.
import { useState } from 'react'
import { PersonsRes } from '../../../../protocol/api/ledgers.ts'
import { Chips, Field, GetLine, Go, Page } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

const CIRCLES = [{ v: '', label: '全部' }, { v: 'family', label: '家人' }, { v: 'friend', label: '朋友' }, { v: 'work', label: '工作' }] as const

export default function Persons() {
  const [q, setQ] = useState('')
  const [circle, setCircle] = useState<string>('')
  const g = useGet('/api/v1/persons', PersonsRes, { q: q.trim() || undefined, circle: circle || undefined })
  const shown = (g.data?.persons ?? []).filter((p) => p.status !== 'merged')
  return (
    <Page title="人" back={{ href: '/du', label: '读' }} testID="persons" right={<Go href="/du/graph" label="因缘图" />}>
      <Field value={q} onChange={setQ} placeholder="名字或别名" max={100} testID="persons-q" />
      <Chips options={CIRCLES} value={circle as (typeof CIRCLES)[number]['v']} onChange={setCircle} />
      <GetLine g={g} has={shown.length > 0} empty="没找到" />
      {shown.map((p) => (
        <Go key={p.id} href={{ pathname: '/du/person/[id]', params: { id: p.id } }} testID="person-row"
          label={`${p.name}${p.status === 'hidden' ? '（藏起来了）' : ''}`}
          hint={[p.circle, p.last_seen ? when(p.last_seen) : null].filter(Boolean).join(' · ')} />
      ))}
    </Page>
  )
}
