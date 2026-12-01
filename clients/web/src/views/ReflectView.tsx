import { useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { Crosscheck, Outlook, Reading } from '../../../../protocol/api/entities.ts'
import type { LensesRes as LensesResSchema, TimelineRes } from '../../../../protocol/api/ledgers.ts'
import { store, w5 } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { useList } from '../../../app/src/store/hooks.ts'
import { Icon } from '../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget, useViewing } from '../lib/runtime.tsx'
import { localDateStr, useHubGet, type InspectorSelection, type SettingsPane } from '../lib/workbench.ts'

type LensesRes = z.infer<typeof LensesResSchema>
type OutlooksRes = { seq: number; outlooks: Outlook[] }
type CrosschecksRes = { seq: number; crosschecks: Crosscheck[] }
type ReadingsRes = { seq: number; readings: Reading[] }

const KIND_ZH: Record<string, string> = {
  said: '我说',
  note: '随手记',
  sent: '发出',
  approval: '审批',
  task: '任务',
  matter: '事项',
  event: '事件',
  outlook: '前瞻',
  revisit: '回看',
  review: '复盘',
}

export function ReflectView({
  selection,
  onSelect,
  onOpenSettings,
}: {
  selection: InspectorSelection
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  useViewing('reflect')
  const [horizon, setHorizon] = useState<'all' | 'day' | 'week' | 'month'>('all')
  const [days, setDays] = useState<7 | 14 | 30>(7)
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [askOpen, setAskOpen] = useState(false)
  const [askLens, setAskLens] = useState('')
  const [askQuestion, setAskQuestion] = useState('')
  const [noteText, setNoteText] = useState('')
  const [noteDomain, setNoteDomain] = useState<'work' | 'mind' | 'body' | 'family' | 'friends'>('mind')

  const fromDate = useMemo(() => localDateStr(-(days - 1)), [days])
  const toDate = useMemo(() => localDateStr(0), [])

  const { data: outlooksRes } = useHubGet<OutlooksRes>('/api/v1/outlooks')
  const { data: crosschecksRes } = useHubGet<CrosschecksRes>('/api/v1/crosschecks')
  const { data: readingsRes, reload: reloadReadings } = useHubGet<ReadingsRes>('/api/v1/readings')
  const { data: lensesRes } = useHubGet<LensesRes>('/api/v1/lenses')
  const { data: timelineRes, reload: reloadTimeline } = useHubGet<TimelineRes>('/api/v1/timeline', {
    from: fromDate,
    to: toDate,
  })

  useEffect(() => {
    if (outlooksRes?.outlooks) for (const o of outlooksRes.outlooks) store.current('outlook', o, outlooksRes.seq)
  }, [outlooksRes])
  useEffect(() => {
    if (crosschecksRes?.crosschecks) for (const c of crosschecksRes.crosschecks) store.current('crosscheck', c, crosschecksRes.seq)
  }, [crosschecksRes])
  useEffect(() => {
    if (readingsRes?.readings) for (const r of readingsRes.readings) store.current('reading', r, readingsRes.seq)
  }, [readingsRes])

  const storeOutlooks = useList(store, 'outlook')
  const storeCrosschecks = useList(store, 'crosscheck')
  const storeReadings = useList(store, 'reading')

  const outlooks = useMemo(() => {
    const list = storeOutlooks.map((r) => r.data)
    return list
      .filter((o) => horizon === 'all' || o.horizon === horizon)
      .sort((a, b) => b.ts - a.ts)
  }, [storeOutlooks, horizon])

  const crosschecks = useMemo(
    () => [...storeCrosschecks.map((r) => r.data)].sort((a, b) => b.ts - a.ts),
    [storeCrosschecks],
  )
  const readings = useMemo(
    () => [...storeReadings.map((r) => r.data)].sort((a, b) => b.ts - a.ts),
    [storeReadings],
  )

  const lenses = lensesRes?.lenses ?? []
  const enabledLenses = useMemo(() => lenses.filter((l) => l.on && !l.unavailable), [lenses])
  const timelineLines = useMemo(() => {
    const all = timelineRes?.lines ?? []
    return kindFilter === 'all' ? all : all.filter((l) => l.kind === kindFilter)
  }, [timelineRes, kindFilter])

  const { busy: askBusy, refusal: askRefusal } = useTarget('reading-ask')
  const { busy: noteBusy, refusal: noteRefusal } = useTarget('notes')

  const submitAsk = async () => {
    if (!askLens || !askQuestion.trim()) return
    const r = await w5.askReading({ lens: askLens, question: askQuestion.trim() })
    if (r.ok) {
      setAskQuestion('')
      setAskOpen(false)
      reloadReadings()
    }
  }

  const submitNote = async () => {
    const t = noteText.trim()
    if (!t) return
    const r = await w5.addNote({ text: t, domain: noteDomain })
    if (r.ok) {
      setNoteText('')
      reloadTimeline()
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="max-w-[960px] flex flex-col gap-6">
        {/* Header + Truthful Activity Summary Strip */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[var(--ink-primary)]">回看工作台</h1>
            <p className="text-xs text-[var(--ink-tertiary)] mt-0.5">
              冻结的前瞻、多视角互参对照与近期事实时间线 · 所有结论以你事后的真实感受为准
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAskOpen((v) => !v)
                if (!askLens && enabledLenses[0]) setAskLens(enabledLenses[0].id)
              }}
              className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
            >
              <Icon name="sparkle" size={13} />
              <span>问一个视角</span>
            </button>
          </div>
        </div>

        {/* Truthful KPI Strip (100% real data from Hub) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="ut-card p-3.5">
            <div className="text-[11px] text-[var(--ink-tertiary)]">冻结前瞻</div>
            <div className="text-[20px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">{storeOutlooks.length}</div>
            <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">
              已回看 {storeOutlooks.filter((o) => o.data.revisits.length > 0).length} 条
            </div>
          </div>
          <div className="ut-card p-3.5">
            <div className="text-[11px] text-[var(--ink-tertiary)]">多视角互参</div>
            <div className="text-[20px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">{crosschecks.length}</div>
            <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">冻结对照留档</div>
          </div>
          <div className="ut-card p-3.5">
            <div className="text-[11px] text-[var(--ink-tertiary)]">视角读盘</div>
            <div className="text-[20px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">{readings.length}</div>
            <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">
              可用视角 {enabledLenses.length} / {lenses.length} 个
            </div>
          </div>
          <div className="ut-card p-3.5">
            <div className="text-[11px] text-[var(--ink-tertiary)]">近 {days} 天轨迹</div>
            <div className="text-[20px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
              {timelineRes?.lines.length ?? 0}
            </div>
            <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">事实与随手记</div>
          </div>
        </div>

        {/* Ask a Lens inline drawer */}
        {askOpen ? (
          <div className="ut-card p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--ink-primary)]">发起一次视角参考</div>
              <button
                type="button"
                onClick={() => onOpenSettings('profile')}
                className="text-[11.5px] text-[var(--accent)] hover:underline"
              >
                去配置出生信息与视角 →
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {lenses.length === 0 ? (
                <span className="text-xs text-[var(--ink-tertiary)]">主节点尚未发现可用视角插件</span>
              ) : (
                lenses.map((l) => {
                  const usable = l.on && !l.unavailable
                  return (
                    <button
                      key={l.id}
                      type="button"
                      disabled={!usable}
                      title={l.unavailable || (!l.on ? '尚未开启（前往 个人资料与初始化 开启）' : l.name)}
                      onClick={() => { if (usable) setAskLens(l.id) }}
                      className={`px-2.5 py-1 rounded-[var(--r-inset)] border text-xs transition-colors ${
                        !usable
                          ? 'border-[var(--border-subtle)] text-[var(--ink-tertiary)] opacity-55 cursor-not-allowed'
                          : askLens === l.id
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                            : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {l.name || l.id}
                      {l.unavailable ? `（${l.unavailable}）` : !l.on ? '（未开）' : ''}
                    </button>
                  )
                })
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={askQuestion}
                onChange={(e) => setAskQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submitAsk()
                }}
                placeholder="写下你当下想对照看清楚的一个具体问题…"
                className="flex-1 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={Boolean(askBusy) || !askLens || !askQuestion.trim()}
                onClick={() => void submitAsk()}
                className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium shrink-0"
              >
                {askBusy ? '起盘中…' : '开始参考'}
              </button>
            </div>
            <RefusalBanner op={askRefusal} />
          </div>
        ) : null}

        {/* Section 1: Frozen Outlooks */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">前瞻与事后对照</h2>
            <div className="flex gap-1">
              {[
                { id: 'all', label: '全部' },
                { id: 'day', label: '今日' },
                { id: 'week', label: '本周' },
                { id: 'month', label: '本月' },
              ].map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHorizon(h.id as typeof horizon)}
                  className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                    horizon === h.id
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>

          {outlooks.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">
              暂无冻结前瞻记录。写下或生成前瞻后，会原样封存在这里供事后核对。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {outlooks.slice(0, 8).map((o) => {
                const selected = selection?.kind === 'outlook' && selection.id === o.id
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => onSelect({ kind: 'outlook', id: o.id })}
                    className={`ut-card ut-card-hover p-4 text-left flex flex-col gap-2 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
                      <span className="font-mono">{o.period} · {o.horizon}</span>
                      <span>{o.revisits.length > 0 ? `已回看 ${o.revisits.length}` : '待回看'}</span>
                    </div>
                    <div className="text-[13.5px] font-medium text-[var(--ink-primary)] line-clamp-3 leading-relaxed">
                      {o.text}
                    </div>
                    {o.look_for ? (
                      <div className="text-xs text-[var(--ink-secondary)] line-clamp-1">留意：{o.look_for}</div>
                    ) : null}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 2: Crosschecks & Readings */}
        <section className="flex flex-col gap-2.5">
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">多视角互参 & 读盘档案</h2>
          {crosschecks.length === 0 && readings.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">
              暂无互参或读盘记录。点击右上角「问一个视角」即可发起。
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {crosschecks.slice(0, 6).map((c) => {
                const selected = selection?.kind === 'crosscheck' && selection.id === c.id
                return (
                  <button
                    key={`cc-${c.id}`}
                    type="button"
                    onClick={() => onSelect({ kind: 'crosscheck', id: c.id })}
                    className={`ut-card ut-card-hover p-4 text-left flex flex-col gap-1.5 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                        互参对照
                      </span>
                      <span className="text-[var(--ink-tertiary)] ut-num">{fmtTime(c.ts)}</span>
                      {c.feeling ? <span className="ml-auto text-[var(--ink-secondary)]">感受：{c.feeling}</span> : null}
                    </div>
                    <div className="text-[14px] font-semibold text-[var(--ink-primary)]">{c.question || `互参 #${c.id}`}</div>
                    {c.suggestion ? (
                      <div className="text-xs text-[var(--ink-secondary)] line-clamp-2">{c.suggestion}</div>
                    ) : null}
                  </button>
                )
              })}

              {readings.slice(0, 8).map((r) => {
                const selected = selection?.kind === 'reading' && selection.id === r.id
                return (
                  <button
                    key={`rd-${r.id}`}
                    type="button"
                    onClick={() => onSelect({ kind: 'reading', id: r.id })}
                    className={`ut-card ut-card-hover p-3.5 text-left flex items-center justify-between gap-3 ${
                      selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] text-[var(--ink-tertiary)]">
                        <span className="font-medium text-[var(--ink-secondary)]">{r.lens_name || r.lens}</span>
                        <span>· {r.status}</span>
                        <span className="ut-num">{fmtTime(r.ts)}</span>
                      </div>
                      <div className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate mt-0.5">
                        {r.question || r.period || `读盘 #${r.id}`}
                      </div>
                    </div>
                    <Icon name="chevron" size={14} className="text-[var(--ink-tertiary)] shrink-0" />
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 3: Timeline + Quick Life Note */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">近期事实时间线</h2>
            <div className="flex items-center gap-1.5">
              {([7, 14, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-2.5 py-1 rounded-[var(--r-inset)] text-xs border transition-colors ${
                    days === d
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  近 {d} 天
                </button>
              ))}
            </div>
          </div>

          {/* Quick Life Note */}
          <div className="ut-card p-3 flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <select
              value={noteDomain}
              onChange={(e) => setNoteDomain(e.target.value as typeof noteDomain)}
              className="px-2 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)]"
            >
              <option value="mind">心境</option>
              <option value="work">工作</option>
              <option value="body">身体</option>
              <option value="family">家人</option>
              <option value="friends">朋友</option>
            </select>
            <input
              type="text"
              data-testid="quick-note-input"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submitNote()
              }}
              placeholder="随手记一句此刻的感受或事实，落进你的私人时间线…"
              className="flex-1 min-w-[200px] bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
            <button
              type="button"
              disabled={Boolean(noteBusy) || !noteText.trim()}
              onClick={() => void submitNote()}
              className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
            >
              记下来
            </button>
          </div>
          <RefusalBanner op={noteRefusal} />

          {/* Kind Filter Pills */}
          {timelineRes?.kinds && Object.keys(timelineRes.kinds).length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] border ${
                  kindFilter === 'all'
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--ink-tertiary)]'
                }`}
              >
                全部 ({timelineRes.lines.length})
              </button>
              {Object.entries(timelineRes.kinds).map(([k, count]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`px-2 py-0.5 rounded-[var(--r-micro)] text-[11px] border ${
                    kindFilter === k
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] text-[var(--ink-tertiary)]'
                  }`}
                >
                  {KIND_ZH[k] ?? k} ({count})
                </button>
              ))}
            </div>
          ) : null}

          {timelineLines.length === 0 ? (
            <div className="ut-card p-6 text-center text-xs text-[var(--ink-tertiary)]">这 {days} 天暂无时间线记录</div>
          ) : (
            <div className="ut-card divide-y divide-[var(--border-subtle)]">
              {timelineLines.slice(0, 40).map((line, i) => (
                <div key={`${line.ref}-${i}`} className="px-4 py-2.5 flex items-start gap-3 text-xs">
                  <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[10.5px] text-[var(--ink-secondary)] shrink-0 mt-0.5">
                    {KIND_ZH[line.kind] ?? line.kind}
                  </span>
                  <div className="flex-1 min-w-0 text-[var(--ink-primary)] leading-relaxed break-words">
                    {line.text}
                  </div>
                  <span className="text-[11px] text-[var(--ink-tertiary)] ut-num shrink-0">{fmtTime(line.ts)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
