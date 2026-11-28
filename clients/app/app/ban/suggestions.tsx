// 办 › 建议 (P5 #48): what it thought of, why now, and the line I'd ask it with. 去做 sends that line into the main
// conversation as mine (confirmed); 不要了 writes a dismissal (optimistic: it greys out at once).
import { useMemo, useState } from 'react'
import { useRouter } from 'expo-router'
import { View } from 'react-native'
import type { Suggestion } from '../../../../protocol/api/entities.ts'
import { SuggestionActRes, SuggestionsRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../src/conn/client.ts'
import { useList } from '../../src/store/hooks.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Muted, Page, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { intoStore } from '../../src/w5/fetch.ts'
import { domainName, suggestionStatus } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Suggestions() {
  const [status, setStatus] = useState<'new' | 'all'>('new')
  const [ids, setIds] = useState<Set<string>>(new Set())
  const g = useGet('/api/v1/suggestions', SuggestionsRes, { status }, (d) => { intoStore(store, 'suggestion', d.suggestions, d.seq); setIds(new Set(d.suggestions.map((s) => s.id))) })
  const rows = useList(store, 'suggestion')
  const shown = useMemo(() => rows.map((r) => r.data).filter((s) => ids.has(s.id) || (status === 'new' && s.status === 'new')).sort((a, b) => b.ts - a.ts), [rows, ids, status])
  return (
    <Page title="建议" back={{ href: '/ban', label: '办' }} testID="suggestions">
      <Chips value={status} onChange={setStatus} options={[{ v: 'new', label: '新的' }, { v: 'all', label: '全部' }]} />
      <GetLine g={g} has={shown.length > 0} empty="没有新建议" />
      {shown.map((s) => <SuggestionCard key={s.id} s={s} />)}
    </Page>
  )
}

function SuggestionCard({ s }: { s: Suggestion }) {
  const target = `suggestion:${s.id}`
  const { busy } = useTarget(target)
  const router = useRouter()
  const [edit, setEdit] = useState<string | null>(null)
  const go = async (text?: string) => {
    const r = await w5.actSuggestion(s.id, text ? { text } : {})
    const p = r.ok ? SuggestionActRes.safeParse(r.body) : null
    if (p?.success) { store.current('suggestion', p.data.suggestion); router.push('/') }
  }
  return (
    <View testID="suggestion-card" className={`rounded-lg border border-border p-3 gap-1 ${s.status !== 'new' ? 'opacity-60' : ''}`}>
      <Muted>{[when(s.ts), domainName(s.domain), suggestionStatus(s.status)].filter(Boolean).join(' · ')}</Muted>
      <Txt>{s.text}</Txt>
      {s.why_now ? <Muted>为什么是现在：{s.why_now}</Muted> : null}
      {s.status === 'new' ? (
        <>
          {edit !== null ? <Field value={edit} onChange={setEdit} multiline max={20_000} testID="suggestion-opener" /> : s.opener ? <Muted>会这样说：{s.opener}</Muted> : null}
          <Row wrap>
            <Btn small variant="primary" label="去做" busy={busy} testID="suggestion-act" onPress={() => void go(edit?.trim() || undefined)} />
            {edit === null ? <Btn small label="改一下再去" onPress={() => setEdit(s.opener ?? s.text)} /> : null}
            <Btn small variant="ghost" label="不要了" busy={busy} testID="suggestion-dismiss" onPress={() => void w5.dismiss(target)} />
          </Row>
        </>
      ) : null}
      <TargetRefusal target={target} />
    </View>
  )
}
