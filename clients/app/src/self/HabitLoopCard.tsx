// Shared Habit Loop Card & Quick-Add (UnTread Human-RSI Stage — reused by `自己` /gai and /du/self-items).
// Visualizes the 4-stage lifecycle (看见 — 愿改 — 送一程 — 放下) backed directly by protocol `SelfItem`.
// Enforces optimistic `op:` guards, `w5.dismiss` for candidate rejection, `useTarget` busy state, and `TargetRefusal`.
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { SelfItem } from '../../../../protocol/api/entities.ts'
import { store, w5 } from '../conn/client.ts'
import { Btn, Row } from '../ui/kit.tsx'
import { Chips, Field, Go, Muted, Section, TargetRefusal, Txt, useConfirm, useTarget } from '../ui/page.tsx'
import { when } from '../w5/dates.ts'
import { selfKind, selfStatus, sideName } from '../w5/labels.ts'
import { refRoute } from '../w5/refs.ts'

const KINDS = [{ v: 'habit', label: '习气' }, { v: 'rhythm', label: '节律' }] as const
const SIDES = [{ v: '', label: '不分' }, { v: 'drain', label: '耗' }, { v: 'nourish', label: '养' }] as const
const STAGES = ['看见', '愿改', '送一程', '放下'] as const

function stageIndex(status: string): number {
  switch (status) {
    case 'candidate': return 0
    case 'endorsed': return 1
    case 'seeing_off': return 2
    case 'let_go':
    case 'faded': return 3
    default: return 0
  }
}

function StageRail({ status }: { status: string }) {
  const cur = stageIndex(status)
  return (
    <View className="flex-row items-center gap-1">
      {STAGES.map((lbl, idx) => {
        const done = idx < cur
        const now = idx === cur
        return (
          <View key={lbl} className="flex-row items-center gap-1">
            {idx > 0 ? <View className={`w-2.5 h-[1px] ${done ? 'bg-success' : 'bg-border'}`} /> : null}
            <View className={`px-1.5 py-0.5 rounded-md ${now ? 'bg-primary/12' : ''}`}>
              <Text className={`text-[10.5px] ${now ? 'text-primary font-semibold' : done ? 'text-success' : 'text-muted-foreground/70'}`}>
                {lbl}
              </Text>
            </View>
          </View>
        )
      })}
    </View>
  )
}

export function HabitLoopCard({ it, byId }: { it: SelfItem; byId: Map<string, SelfItem> }) {
  const target = `self_item:${it.id}`
  const { busy } = useTarget(target)
  const [edit, setEdit] = useState<{ text: string; side: '' | 'drain' | 'nourish'; note: string } | null>(null)
  const [showEv, setShowEv] = useState(false)
  const [confirm, ask] = useConfirm()
  const pending = it.id.startsWith('op:')
  const mark = (status: 'endorsed' | 'dropped' | 'candidate' | 'seeing_off' | 'let_go') => void w5.markSelfItem(it.id, { status })

  const active = it.status === 'endorsed' || it.status === 'seeing_off'
  const statusTone = it.status === 'seeing_off' || it.status === 'endorsed'
    ? 'bg-success/12 text-success'
    : 'bg-secondary text-muted-foreground'
  const statusLabel = it.status === 'candidate'
    ? '仅看见 · 观察中（不提醒）'
    : it.status === 'seeing_off'
      ? '送一程 · 场景轻提醒'
      : selfStatus(it.status)

  return (
    <View
      testID={it.status === 'candidate' ? 'candidate' : 'self-item'}
      className={`rounded-xl border bg-card p-4 gap-2.5 ${active ? 'border-primary/35' : 'border-border'}`}
    >
      <View className="flex-row items-center justify-between flex-wrap gap-2">
        <View className="flex-row items-center flex-wrap gap-1.5">
          <View className={`px-2 py-0.5 rounded-md ${statusTone.split(' ')[0]}`}>
            <Text className={`text-[11px] font-medium ${statusTone.split(' ')[1]}`}>
              {pending ? '同步中…' : statusLabel}
            </Text>
          </View>
          <View className="px-2 py-0.5 rounded-md bg-muted">
            <Text className="text-muted-foreground text-[11px]">{selfKind(it.kind)}</Text>
          </View>
          {it.side ? (
            <View className={`px-2 py-0.5 rounded-md ${it.side === 'drain' ? 'bg-warning/15' : 'bg-success/15'}`}>
              <Text className={`text-[11px] font-medium ${it.side === 'drain' ? 'text-warning' : 'text-success'}`}>
                {sideName(it.side)}
              </Text>
            </View>
          ) : null}
        </View>
        <StageRail status={it.status} />
      </View>

      {edit ? (
        <View className="gap-2">
          <Field value={edit.text} onChange={(text) => setEdit({ ...edit, text })} max={500} multiline />
          <Chips options={SIDES} value={edit.side} onChange={(side) => setEdit({ ...edit, side })} />
          <Field value={edit.note} onChange={(note) => setEdit({ ...edit, note })} placeholder="备注或破环新做法" max={300} />
          <Row>
            <Btn variant="primary" small label="保存" busy={busy} disabled={!edit.text.trim()} onPress={() => {
              void w5.patchSelfItem(it.id, { text: edit.text.trim(), side: edit.side || null, note: edit.note.trim() || null })
              setEdit(null)
            }} />
            <Btn variant="ghost" small label="算了" onPress={() => setEdit(null)} />
          </Row>
        </View>
      ) : (
        <View className="gap-1.5">
          <Txt bold>{it.text}</Txt>
          {it.note ? (
            <View className="rounded-lg bg-secondary px-3 py-2">
              <Text selectable className="text-foreground/90 text-xs leading-5">{it.note}</Text>
            </View>
          ) : null}
          <Muted>
            {[it.owner_said ? '你自己写下的' : '来自真实痕迹', it.last_seen ? `最近 ${when(it.last_seen)}` : null, it.evidence.length ? `依据 ${it.evidence.length} 条` : null]
              .filter(Boolean)
              .join(' · ')}
          </Muted>
          {it.mismatch.length ? (
            <View className="rounded-lg bg-warning/10 border border-warning/30 px-3 py-2">
              <Text className="text-warning text-xs leading-5">
                对不上：{it.mismatch.map((m) => byId.get(String(m))?.text ?? `#${m}`).join('；')}
              </Text>
            </View>
          ) : null}
        </View>
      )}

      {it.evidence.length ? (
        <View className="gap-1.5">
          <Pressable onPress={() => setShowEv((s) => !s)} accessibilityRole="button" className="self-start">
            <Text className="text-muted-foreground text-xs font-medium">
              {showEv ? '▾ 收起原始证据' : `▸ 查看 ${it.evidence.length} 条原始证据（只摆事实）`}
            </Text>
          </Pressable>
          {showEv ? (
            <View className="gap-1">
              {it.evidence.map((e) => {
                const r = refRoute(e)
                return r ? <Go key={e} href={r} label={e} /> : <Muted key={e}>· {e}</Muted>
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {!pending && !edit ? (
        <Row wrap>
          {it.status === 'candidate' ? (
            <>
              <Btn small variant="primary" label="认可，我想改" busy={busy} testID="self-endorse" onPress={() => mark('endorsed')} />
              <Btn small variant="ghost" label="先放一边" busy={busy} onPress={() => void w5.dismiss(target)} />
            </>
          ) : null}
          {it.status === 'endorsed' ? (
            <>
              <Btn small variant="primary" label="送一程" busy={busy} onPress={() => mark('seeing_off')} />
              <Btn small variant="outline" label="已经顺了，放下" busy={busy} onPress={() => mark('let_go')} />
            </>
          ) : null}
          {it.status === 'seeing_off' ? (
            <>
              <Btn small variant="outline" label="已经顺了，放下" busy={busy} onPress={() => mark('let_go')} />
              <Btn small variant="ghost" label="暂停提醒" busy={busy} onPress={() => mark('endorsed')} />
            </>
          ) : null}
          {it.status === 'let_go' || it.status === 'faded' ? (
            <Btn small variant="outline" label="再看看" busy={busy} onPress={() => mark('candidate')} />
          ) : null}
          <Btn small variant="ghost" label="改" onPress={() => setEdit({ text: it.text, side: (it.side ?? '') as '' | 'drain' | 'nourish', note: it.note ?? '' })} />
          <Btn small variant="ghost" label="删" busy={busy} onPress={() => ask('从它的看法里删掉这条？', () => void w5.deleteSelfItem(it.id).then((r) => { if (r.ok) store.forget('self_item', it.id) }))} />
        </Row>
      ) : null}

      {confirm}
      <TargetRefusal target={target} />
    </View>
  )
}

export function SelfItemQuickAdd({ paired, defaultKind = 'habit', lockedKind }: { paired: boolean; defaultKind?: 'habit' | 'rhythm'; lockedKind?: 'habit' | 'rhythm' }) {
  const [kind, setKind] = useState<'habit' | 'rhythm'>(lockedKind ?? defaultKind)
  const [text, setText] = useState('')
  const [side, setSide] = useState<'' | 'drain' | 'nourish'>('')
  const { busy } = useTarget('self_items')
  const activeKind = lockedKind ?? kind

  return (
    <Section title={lockedKind ? `我自己说一条${selfKind(lockedKind)}` : '顺手记一条习气或耗与养'}>
      <Field
        value={text}
        onChange={setText}
        editable={paired}
        placeholder={activeKind === 'habit' ? '比如：深夜收到临时需求容易仓促答应' : '比如：上午 9–11 点免打扰最清明'}
        max={500}
        testID="self-new"
      />
      <Row wrap>
        {!lockedKind ? <Chips options={KINDS} value={kind} onChange={setKind} /> : null}
        <Chips options={SIDES} value={side} onChange={setSide} />
      </Row>
      <Row>
        <Btn
          small
          variant="primary"
          label="记下"
          testID="self-new-submit"
          busy={busy}
          disabled={!paired || !text.trim()}
          onPress={() => {
            const t = text.trim()
            setText('')
            void w5.createSelfItem({ kind: activeKind, text: t, side: side || null }).then((r) => { if (!r.ok) setText(t) })
          }}
        />
      </Row>
      <TargetRefusal target="self_items" />
    </Section>
  )
}
