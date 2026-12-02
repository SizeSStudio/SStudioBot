import { useEffect, useMemo, useState } from 'react'
import type { Approval } from '../../../../protocol/api/entities.ts'
import { answersOf, detailOf, pick, type Picks, type Question } from '../../../app/src/chat/permission.ts'
import { actions, conn } from '../../../app/src/conn/client.ts'
import { pullBlob } from '../../../app/src/html/pull.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { decodeText, DIFF_MAX, shaOf, splitDiff } from '../../../app/src/task/diff.ts'
import { Icon } from '../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../lib/runtime.tsx'
import { CodeBlock } from '../render/CodeBlock.tsx'
import { DiffView } from '../render/DiffView.tsx'

const KIND_LABEL: Record<string, string> = {
  send: '发消息确认',
  plan: '行动方案确认',
  glance: '看一眼 · 节点授权',
  ask: '问我 · 节点提问',
  proposal: '自我改进提案',
  rollback: '回滚确认',
}

const STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  pending: { text: '等你点头', tone: 'bg-[var(--status-warn)]/12 text-[var(--status-warn)] border-[var(--status-warn)]/25' },
  approved: { text: '已批准', tone: 'bg-[var(--status-ok)]/12 text-[var(--status-ok)] border-[var(--status-ok)]/25' },
  rejected: { text: '已拒绝', tone: 'bg-[var(--status-danger)]/10 text-[var(--status-danger)] border-[var(--status-danger)]/20' },
  expired: { text: '已过期', tone: 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)] border-[var(--border-subtle)]' },
  superseded: { text: '已被新稿替代', tone: 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)] border-[var(--border-subtle)]' },
  invalidated: { text: '已作废', tone: 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)] border-[var(--border-subtle)]' },
}

const SNOOZE_OPTS: { id: 'tonight' | 'morning' | 'monday'; label: string }[] = [
  { id: 'tonight', label: '今晚再看' },
  { id: 'morning', label: '明早再看' },
  { id: 'monday', label: '下周一' },
]

function AskQuestions({
  questions,
  picks,
  onChange,
  disabled,
}: {
  questions: Question[]
  picks: Picks
  onChange: (next: Picks) => void
  disabled: boolean
}) {
  return (
    <div className="flex flex-col gap-3">
      {questions.map((q) => {
        const cur = picks[q.question] ?? { chosen: [], text: '' }
        return (
          <div key={q.question} className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-3">
            {q.header ? (
              <div className="text-[11px] font-medium text-[var(--ink-tertiary)] mb-0.5">{q.header}</div>
            ) : null}
            <div className="text-[13px] font-medium text-[var(--ink-primary)] mb-2 leading-snug">{q.question}</div>
            {q.options.length ? (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {q.options.map((opt) => {
                  const active = cur.chosen.includes(opt.label)
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={disabled}
                      onClick={() => onChange(pick(picks, q, opt.label))}
                      className={`px-2.5 py-1.5 rounded-[var(--r-inset)] border text-left text-xs transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div>{opt.label}</div>
                      {opt.description ? (
                        <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">{opt.description}</div>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            ) : null}
            <input
              type="text"
              disabled={disabled}
              value={cur.text}
              onChange={(e) => onChange({ ...picks, [q.question]: { ...cur, text: e.target.value } })}
              placeholder={q.options.length ? '或者直接写你的回答（优先使用手写内容）' : '写下你的回答…'}
              className="w-full px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
        )
      })}
    </div>
  )
}

export function ApprovalCard({
  approval: a,
  compact = false,
  onInspect,
}: {
  approval: Approval
  compact?: boolean
  onInspect?: () => void
}) {
  const { busy, refusal } = useTarget(`approval:${a.id}`)
  const isPending = a.status === 'pending'
  const detail = useMemo(() => detailOf(a.request), [a.request])
  const [editing, setEditing] = useState(false)
  const [draftText, setDraftText] = useState(a.draft ?? '')
  const [mode, setMode] = useState<'none' | 'redraft' | 'reject' | 'snooze'>('none')
  const [note, setNote] = useState('')
  const [picks, setPicks] = useState<Picks>({})
  const [fullReq, setFullReq] = useState<string | null>(null)
  const [loadingBlob, setLoadingBlob] = useState(false)
  const [blobErr, setBlobErr] = useState<string | null>(null)

  // Keep draft editor synced only when draft_version changes and user is not mid-edit
  useEffect(() => {
    if (!editing) setDraftText(a.draft ?? '')
  }, [a.draft, a.draft_version, editing])

  const isAsk = a.kind === 'ask' && detail.questions.length > 0
  const askAnswers = useMemo(() => (isAsk ? answersOf(detail.questions, picks) : null), [isAsk, detail.questions, picks])
  const parsedDiff = useMemo(() => (detail.diff ? splitDiff(detail.diff) : null), [detail.diff])
  const st = STATUS_LABEL[a.status] ?? { text: a.status, tone: 'bg-[var(--bg-subtle)] text-[var(--ink-tertiary)] border-[var(--border-subtle)]' }

  const loadFullRequest = async () => {
    const sha = shaOf(a.request_blob?.ref)
    if (!sha) return
    setLoadingBlob(true)
    setBlobErr(null)
    const r = await pullBlob(sha, DIFF_MAX, { request: (m, p, o) => conn.request(m, p, o) })
    setLoadingBlob(false)
    if (r.ok) setFullReq(decodeText(r.bytes))
    else setBlobErr(r.error)
  }

  const handleApprove = async () => {
    if (isAsk) {
      if (!askAnswers) return
      await actions.decide(a, a.draft_version, { action: 'answer', answers: askAnswers })
      return
    }
    if (editing && draftText !== (a.draft ?? '')) {
      const saved = await actions.saveDraft(a.id, draftText, a.draft_version)
      if (!saved.ok) return
      setEditing(false)
      const nextVersion =
        (saved.body as { approval?: { draft_version?: number } } | null)?.approval?.draft_version ??
        a.draft_version + 1
      await actions.decide(a, nextVersion, { action: 'approve' })
      return
    }
    await actions.decide(a, a.draft_version, { action: 'approve' })
  }

  const handleSaveDraft = async () => {
    const r = await actions.saveDraft(a.id, draftText, a.draft_version)
    if (r.ok) setEditing(false)
  }

  const handleRedraft = async () => {
    if (busy || !note.trim()) return
    const r = await actions.redraft(a.id, note.trim(), a.draft_version)
    if (r.ok) {
      setNote('')
      setMode('none')
    }
  }

  const handleReject = async () => {
    // Enter in the note field bypasses the disabled button: never send a second decision.
    if (busy) return
    const r = await actions.decide(a, a.draft_version, { action: 'reject', ...(note.trim() ? { note: note.trim() } : {}) })
    if (r.ok) {
      setNote('')
      setMode('none')
    }
  }

  const handleSnooze = async (until: 'tonight' | 'morning' | 'monday') => {
    const r = await actions.snooze(a.id, until)
    if (r.ok) setMode('none')
  }

  const targetSummary = useMemo(() => {
    if (!a.target) return null
    if (typeof a.target === 'string') return a.target
    if (typeof a.target === 'object') {
      const o = a.target as Record<string, unknown>
      const name = o.name ?? o.title ?? o.chat ?? o.to ?? o.email
      if (typeof name === 'string') return name
    }
    return null
  }, [a.target])

  return (
    <div
      data-testid={`approval-card-${a.id}`}
      className={`ut-card flex flex-col gap-2.5 ${compact ? 'p-3.5' : 'p-4'} ${
        isPending ? 'border-[var(--status-warn)]/35' : ''
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--r-micro)] border text-[11px] font-medium ${st.tone}`}>
              {isPending ? <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-warn)]" /> : null}
              {st.text}
            </span>
            <span className="text-[11px] text-[var(--ink-tertiary)] font-medium">
              {KIND_LABEL[a.kind] ?? a.kind}
            </span>
            {a.channel ? (
              <span className="text-[11px] text-[var(--ink-tertiary)] font-mono">{a.channel}</span>
            ) : null}
            {a.snooze ? (
              <span className="text-[11px] px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[var(--ink-tertiary)]">
                已暂缓
              </span>
            ) : null}
          </div>
          <div className="mt-1.5 text-[14px] font-semibold text-[var(--ink-primary)] leading-snug break-words">
            {a.title || targetSummary || `审批 #${a.id}`}
          </div>
          {targetSummary && a.title && targetSummary !== a.title ? (
            <div className="text-xs text-[var(--ink-tertiary)] mt-0.5 truncate">对象：{targetSummary}</div>
          ) : null}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[11px] text-[var(--ink-tertiary)] ut-num">{fmtTime(a.ts)}</span>
          {onInspect ? (
            <button
              type="button"
              onClick={onInspect}
              title="在右侧检查器打开"
              className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Icon name="inspector" size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Draft (untrusted plain text only) */}
      {a.draft !== null && a.draft !== undefined ? (
        editing ? (
          <div className="flex flex-col gap-2">
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              rows={5}
              className="w-full p-2.5 rounded-[var(--r-inset)] border border-[var(--accent)] bg-[var(--bg-surface)] text-[13px] leading-relaxed text-[var(--ink-primary)] focus:outline-none resize-y"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--ink-tertiary)]">版本 v{a.draft_version} · 保存后会更新草稿版本</span>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => { setEditing(false); setDraftText(a.draft ?? '') }} className="ut-btn-ghost px-2.5 py-1 text-xs">
                  取消
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void handleSaveDraft()} className="ut-btn-primary px-3 py-1 text-xs font-medium">
                  保存草稿
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 px-3 py-2.5 text-[13px] leading-relaxed text-[var(--ink-primary)] whitespace-pre-wrap break-words select-text">
            {a.draft}
          </div>
        )
      ) : null}

      {/* Node Permission Request Detail (plain text + DiffView) */}
      {detail.tool || detail.command || detail.path || detail.raw || detail.args ? (
        <div className="flex flex-col gap-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-3 text-xs">
          {detail.tool ? (
            <div className="flex items-center gap-2">
              <span className="text-[var(--ink-tertiary)] shrink-0">工具</span>
              <span className="font-mono font-medium text-[var(--ink-primary)]">{detail.tool}</span>
              {detail.cwd ? <span className="font-mono text-[11px] text-[var(--ink-tertiary)] truncate">({detail.cwd})</span> : null}
            </div>
          ) : null}
          {detail.path ? (
            <div className="flex items-center gap-2">
              <span className="text-[var(--ink-tertiary)] shrink-0">路径</span>
              <span className="font-mono text-[var(--ink-primary)] break-all">{detail.path}</span>
            </div>
          ) : null}
          {detail.command ? <CodeBlock text={detail.command} lang="bash" /> : null}
          {detail.args && !detail.command ? <CodeBlock text={detail.args} lang="json" /> : null}
          {detail.raw ? <CodeBlock text={detail.raw} lang="text" /> : null}
          {a.request_blob && !fullReq ? (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={loadingBlob}
                onClick={() => void loadFullRequest()}
                className="ut-btn-ghost px-2.5 py-1 text-[11px]"
              >
                {loadingBlob ? '正在拉取完整内容…' : `查看完整请求（${Math.ceil(a.request_blob.size / 1024)} KB）`}
              </button>
              {blobErr ? <span className="text-[11px] text-[var(--status-danger)]">{blobErr}</span> : null}
            </div>
          ) : null}
          {fullReq ? <CodeBlock text={fullReq} lang="text" /> : null}
        </div>
      ) : null}

      {parsedDiff ? <DiffView diff={parsedDiff} /> : null}

      {/* AskUserQuestion */}
      {isAsk && isPending ? (
        <AskQuestions questions={detail.questions} picks={picks} onChange={setPicks} disabled={Boolean(busy)} />
      ) : null}

      {/* Delivery status */}
      {a.delivery ? (
        <div className="text-[11px] text-[var(--ink-tertiary)] flex items-center gap-2">
          <span>投递状态：{a.delivery.status}</span>
          {a.delivery.error ? <span className="text-[var(--status-danger)]">{a.delivery.error}</span> : null}
        </div>
      ) : null}

      {a.decide_note ? (
        <div className="text-xs text-[var(--ink-secondary)]">备注：{a.decide_note}</div>
      ) : null}

      <RefusalBanner op={refusal} />

      {/* Action Bar */}
      {isPending ? (
        <div className="flex flex-col gap-2 pt-1 border-t border-[var(--border-subtle)]">
          <div className="flex items-center flex-wrap gap-1.5">
            <button
              type="button"
              data-testid={`approve-${a.id}`}
              disabled={Boolean(busy) || (isAsk && !askAnswers)}
              onClick={() => void handleApprove()}
              className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Icon name="check" size={13} />
              <span>{busy ? '处理中…' : isAsk ? '提交回答' : editing && draftText !== (a.draft ?? '') ? '保存并批准' : '批准通过'}</span>
            </button>

            {a.draft != null && !editing ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => setEditing(true)}
                className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
              >
                <Icon name="edit" size={12} />
                <span>编辑草稿</span>
              </button>
            ) : null}

            {a.kind === 'send' || a.kind === 'plan' ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => setMode(mode === 'redraft' ? 'none' : 'redraft')}
                className="ut-btn-ghost px-2.5 py-1.5 text-xs"
              >
                让它重写
              </button>
            ) : null}

            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setMode(mode === 'snooze' ? 'none' : 'snooze')}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs"
            >
              暂缓
            </button>

            <button
              type="button"
              data-testid={`reject-${a.id}`}
              disabled={Boolean(busy)}
              onClick={() => setMode(mode === 'reject' ? 'none' : 'reject')}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs text-[var(--status-danger)] hover:bg-[var(--status-danger)]/8 ml-auto"
            >
              拒绝
            </button>
          </div>

          {mode === 'redraft' || mode === 'reject' ? (
            <div key={mode} className="ut-reveal flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                aria-label={mode === 'redraft' ? '重写要求' : '拒绝原因'}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    // Collapse the note row only; don't also clear the inspector selection.
                    e.preventDefault()
                    setMode('none')
                  } else if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) {
                    if (mode === 'redraft') void handleRedraft()
                    else void handleReject()
                  }
                }}
                placeholder={mode === 'redraft' ? '说一句怎么改（如：语气更客气一点）…' : '拒绝原因（可选）…'}
                className="flex-1 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={Boolean(busy) || (mode === 'redraft' && !note.trim())}
                onClick={() => (mode === 'redraft' ? void handleRedraft() : void handleReject())}
                className={mode === 'reject' ? 'px-3 py-1.5 rounded-[var(--r-inset)] bg-[var(--status-danger)] text-white text-xs font-medium' : 'ut-btn-primary px-3 py-1.5 text-xs font-medium'}
              >
                {mode === 'redraft' ? '发给它改' : '确认拒绝'}
              </button>
            </div>
          ) : null}

          {mode === 'snooze' ? (
            <div className="ut-reveal flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-[var(--ink-tertiary)] mr-1">暂缓到：</span>
              {SNOOZE_OPTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void handleSnooze(s.id)}
                  className="ut-btn-ghost px-2.5 py-1 text-xs"
                >
                  {s.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
