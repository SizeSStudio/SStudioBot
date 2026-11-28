// 今天 (P5 #47, §触6.1 第 4 条, §觉2, §寸6): the morning brief is a message in the conversation; this is it opened up —
// the brief itself, today's reading, today's 留意, what came in the night, and what waits (整理, 建议, 提醒). Private
// (PRIVACY morning: owner): only in clients.
import { useState } from 'react'
import { Link } from 'expo-router'
import { View } from 'react-native'
import { MorningRes } from '../../../protocol/api/ledgers.ts'
import { store } from '../src/conn/client.ts'
import { Btn, Row } from '../src/ui/kit.tsx'
import { GetLine, Go, Md, Muted, Page, Section, Txt } from '../src/ui/page.tsx'
import { OutlookCard } from '../src/w5ui/Outlook.tsx'
import { addDays, localDate, when } from '../src/w5/dates.ts'
import { intoStore } from '../src/w5/fetch.ts'
import { useGet } from '../src/w5/useGet.ts'

const CAT: Record<string, string> = { wait: '等我回', approval: '审批', task: '任务', fyi: '知道就好' }

export default function Today() {
  const [date, setDate] = useState(() => localDate(Date.now()))
  const g = useGet('/api/v1/morning', MorningRes, { date }, (d) => {
    intoStore(store, 'reading', d.readings, d.seq); intoStore(store, 'outlook', d.outlooks, d.seq); intoStore(store, 'timer', d.timers, d.seq)
  })
  const d = g.data
  const isToday = date === localDate(Date.now())
  return (
    <Page title={isToday ? '今天' : date} back={{ href: '/', label: '对话' }} testID="today"
      right={<Row><Btn small variant="ghost" label="‹ 前一天" onPress={() => setDate(addDays(date, -1))} />{!isToday ? <Btn small variant="ghost" label="后一天 ›" onPress={() => setDate(addDays(date, 1))} /> : null}</Row>}>
      <GetLine g={g} has={!!d} />
      {d ? (
        <>
          <Section title="早报">
            {d.brief ? (
              <>
                <Muted>{when(d.brief.ts)}</Muted>
                {d.brief.thread_id ? <Link href={{ pathname: '/thread/[id]', params: { id: d.brief.thread_id } }} className="text-foreground underline">在对话里看全文</Link> : <Muted>早报在主对话里</Muted>}
              </>
            ) : <Muted>还没发</Muted>}
            {d.ease_line ? <Txt>{d.ease_line}</Txt> : null}
            {d.ease?.on ? <Muted>省心第 {d.ease.day ?? '?'} 天</Muted> : null}
          </Section>
          {d.readings.length ? (
            <Section title="今日一卦">
              {d.readings.map((r) => (
                <View key={r.id} className="gap-1">
                  <Muted>{r.lens_name ?? r.lens}{r.method ? ` · ${r.method}` : ''}</Muted>
                  <Md text={(store.get('reading', r.id)?.data ?? r).reading} />
                  <Link href={{ pathname: '/can/reading/[id]', params: { id: r.id } }} className="text-foreground underline text-xs">打开这一卦</Link>
                </View>
              ))}
            </Section>
          ) : null}
          {d.outlooks.length ? <Section title="今天的留意">{d.outlooks.map((o) => <OutlookCard key={o.id} o={store.get('outlook', o.id)?.data ?? o} />)}</Section> : null}
          {d.night.length ? <Section title="夜里来的">{d.night.map((n) => <Muted key={n.cat}>{CAT[n.cat] ?? n.cat}：{n.n}</Muted>)}</Section> : null}
          {d.fyi ? <Muted>知道就好：{d.fyi} 条</Muted> : null}
          {d.timers.length ? <Section title="今天到点的">{d.timers.map((t) => <Muted key={t.id}>{when(t.due_at)} · {t.note ?? '再看一眼'}</Muted>)}</Section> : null}
          <Go href="/ban/tidy" label="每日整理" hint={d.tidy_pending ? `${d.tidy_pending} 个待整理` : '没有'} testID="today-tidy" />
          <Go href="/ban/suggestions" label="建议" hint={d.suggestions_new ? `${d.suggestions_new} 条新的` : '没有'} />
        </>
      ) : null}
    </Page>
  )
}
