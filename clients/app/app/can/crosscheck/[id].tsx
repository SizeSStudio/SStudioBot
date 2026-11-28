// 参 › 一次互参 (P5 #51): what agrees, what diverges, blind spots, the suggestion, which views it used, what can't be
// settled (取信) — all frozen; my feeling and words go on top.
import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { CrosscheckRes } from '../../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../../src/conn/client.ts'
import { useEntity } from '../../../src/store/hooks.ts'
import { Btn } from '../../../src/ui/kit.tsx'
import { Chips, Field, GetLine, Go, Md, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../../src/ui/page.tsx'
import { when } from '../../../src/w5/dates.ts'
import { describe } from '../../../src/w5/describe.ts'
import { feelingName } from '../../../src/w5/labels.ts'
import { refRoute } from '../../../src/w5/refs.ts'
import { useGet } from '../../../src/w5/useGet.ts'
import { FEELINGS } from '../../../src/w5ui/Outlook.tsx'

const SLOT: Record<string, string> = { facts: '事实', lens: '视角', body: '身体', others: '别人说的', mine: '我说的' }

export default function CrosscheckPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const g = useGet(id ? `/api/v1/crosschecks/${encodeURIComponent(id)}` : null, CrosscheckRes, undefined, (d) => store.current('crosscheck', d.crosscheck, d.seq))
  const c = useEntity(store, 'crosscheck', id)?.data
  const t = `crosscheck:${id}`
  const { busy } = useTarget(t)
  const [feeling, setFeeling] = useState<'resonant' | 'neutral' | 'not_yet' | null>(null)
  const [text, setText] = useState('')
  return (
    <Page title="互参" back={{ href: '/can/crosschecks', label: '互参' }} testID="crosscheck">
      <GetLine g={g} has={!!c} />
      {c ? (
        <>
          <Muted>{c.kind} · {when(c.ts)}{c.prompt_version ? ` · ${c.prompt_version}` : ''}</Muted>
          {c.question ? <Txt bold>{c.question}</Txt> : null}
          {c.matter_id ? <Go href={{ pathname: '/ban/matter/[id]', params: { id: String(c.matter_id) } }} label="这件事" /> : null}
          {c.agreements ? <Section title="一致的"><Md text={c.agreements} /></Section> : null}
          {c.divergences ? <Section title="不一致的"><Md text={c.divergences} /></Section> : null}
          {c.blind_spots ? <Section title="没看到的"><Md text={c.blind_spots} /></Section> : null}
          {c.suggestion ? <Section title="建议"><Md text={c.suggestion} /></Section> : null}
          {c.disputes.length ? <Section title="说不清的（取信）">{c.disputes.flatMap((d, i) => describe(d, 4).map((l, k) => <Muted key={`${i}:${k}`}>{l}</Muted>))}</Section> : null}
          <Section title="用到的">
            {c.sources.map((s) => (
              <Muted key={s.slot}>{SLOT[s.slot] ?? s.slot}：{s.refs.length}</Muted>
            ))}
            {c.reading_ids.map((rid) => <Go key={rid} href={{ pathname: '/can/reading/[id]', params: { id: String(rid) } }} label={`解读 #${rid}`} />)}
            {c.sources.flatMap((s) => s.refs).slice(0, 12).map((ref) => { const r = refRoute(ref); return r ? <Go key={ref} href={r} label={ref} /> : null })}
          </Section>
          <Section title="我怎么看">
            {c.feeling || c.owner_words ? <Txt>{c.feeling ? feelingName(c.feeling) : ''}{c.owner_words ? `：${c.owner_words}` : ''}</Txt> : null}
            <Chips options={FEELINGS} value={feeling} onChange={setFeeling} />
            <Field value={text} onChange={setText} placeholder="一句话（可以不写）" max={2000} multiline />
            <Btn variant="primary" label="记下" busy={busy} disabled={!feeling} testID="crosscheck-revisit" onPress={() => {
              void w5.reviseCrosscheck(c.id, { feeling: feeling!, ...(text.trim() ? { text: text.trim() } : {}) })
              setText(''); setFeeling(null)
            }} />
            <TargetRefusal target={t} />
          </Section>
        </>
      ) : null}
    </Page>
  )
}
