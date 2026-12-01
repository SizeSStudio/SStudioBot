import { useEffect, useMemo, useState } from 'react'
import { w5, writes } from '../../../app/src/conn/client.ts'
import { parseMarkdown } from '../../../app/src/render/md.ts'
import { Icon } from '../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../lib/runtime.tsx'
import { VOICE_MAX, VOICE_PATH } from '../lib/voice.ts'
import { Markdown } from '../render/Markdown.tsx'
import { useVoiceState } from '../views/settings/VoiceSetup.tsx'
import { StatusPill } from './ui.tsx'

const VIA: Record<string, string> = { console: '客户端', chat: '对话里', review: '复盘' }
const viaLabel = (via: string | null) => (via ? VIA[via] ?? via : '默认值 / 系统')

/**
 * VOICE.md in 自己 (DESIGN §寸7, US-18): read it, edit it (hash-locked), see its versions and go back to one in a click.
 * Each save or rollback is one git commit, so it can be undone too. Owner-only like self/practice.md: the client
 * is a place that shows personal things whole (§读5.1); the hub refuses VOICE.md to timers, shared places and others.
 */
export function VoiceCard({ onOpenSetup }: { onOpenSetup?: () => void }) {
  const voice = useVoiceState()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const target = `self_page:${VOICE_PATH}`
  const { busy, refusal } = useTarget(target)

  useEffect(() => { if (!editing && voice.page) setDraft(voice.page.text) }, [voice.page, editing])
  const tree = useMemo(() => parseMarkdown(voice.page?.text || '（还没有 VOICE.md。确定一次口吻，或者直接编辑写一版。）'), [voice.page?.text])
  const current = voice.entries[0]
  const tooLong = [...draft].length > VOICE_MAX

  const done = (r: { ok: boolean; body?: unknown }, what: string) => {
    if (!r.ok) return
    const stale = writes.refusal(target)
    if (stale) writes.dismiss(stale.id)
    const b = r.body as { changed?: boolean; sha?: string | null } | undefined
    setNote(b?.changed ? `${what}，新版本 ${b.sha ?? ''}，从下一轮对话起生效。` : '内容没有变化，没有新版本。')
    voice.reload()
  }

  const save = async () => {
    if (!voice.page) return
    const r = await w5.putSelfPage(VOICE_PATH, draft, voice.page.hash)
    if (r.ok) setEditing(false)
    done(r, '已保存')
  }

  const rollback = async (sha: string) => {
    setAsking(null)
    done(await w5.rollbackSelfPage(VOICE_PATH, sha), `已回到 ${sha}`)
  }

  return (
    <section data-testid="voice-card" className="ut-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 flex-wrap px-5 py-3.5 border-b border-[var(--border-subtle)]">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">说话的方式</h2>
          <code className="font-mono text-[11px] text-[var(--ink-tertiary)]">VOICE.md</code>
          <StatusPill tone={voice.confirmed ? 'ok' : 'warn'} dot>
            {voice.confirmed ? `已确认${current ? ` · ${current.sha}` : ''}` : '默认值 · 待确认'}
          </StatusPill>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!voice.confirmed && onOpenSetup ? (
            <button type="button" data-testid="voice-open-setup" onClick={onOpenSetup} className="ut-btn-primary px-3 py-1.5 text-xs font-medium">
              去确定口吻
            </button>
          ) : null}
          <button
            type="button"
            data-testid="voice-history-toggle"
            onClick={() => setShowHistory((v) => !v)}
            className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
          >
            <Icon name="clock" size={12} />
            <span>历史（{voice.entries.length}）</span>
          </button>
          {editing ? (
            <>
              <button type="button" onClick={() => { setEditing(false); setDraft(voice.page?.text ?? '') }} className="ut-btn-ghost px-2.5 py-1.5 text-xs">
                取消
              </button>
              <button
                type="button"
                data-testid="voice-save"
                disabled={Boolean(busy) || tooLong || !voice.page}
                onClick={() => void save()}
                className="ut-btn-primary px-3 py-1.5 text-xs font-medium"
              >
                {busy ? '保存中…' : '保存'}
              </button>
            </>
          ) : (
            <button
              type="button"
              data-testid="voice-edit"
              disabled={!voice.page}
              onClick={() => { setDraft(voice.page?.text ?? ''); setEditing(true); setNote(null) }}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              <Icon name="edit" size={12} />
              <span>编辑</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-5 flex flex-col gap-3">
        <div className="text-[11px] text-[var(--ink-tertiary)]">
          它跟你说话时照这份来，只在你本人的对话里用，不进群、工作台和别人的会话。只写怎么说话，不写盘面原文。保存或回滚各是一个版本，都能再改回去。
        </div>
        {editing ? (
          <>
            <textarea
              data-testid="voice-editor"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={12}
              className="w-full p-3 rounded-[var(--r-inset)] border border-[var(--accent)] bg-[var(--bg-subtle)]/40 font-mono text-xs leading-relaxed text-[var(--ink-primary)] focus:outline-none resize-y"
            />
            <div className={`text-[11px] ${tooLong ? 'text-[var(--status-danger)]' : 'text-[var(--ink-tertiary)]'}`}>
              {[...draft].length} / {VOICE_MAX} 字
            </div>
          </>
        ) : (
          <Markdown tree={tree} />
        )}
        {note ? <div data-testid="voice-note" className="text-xs text-[var(--status-ok)]">{note}</div> : null}
        <RefusalBanner op={refusal} />

        {showHistory ? (
          <div data-testid="voice-history" className="flex flex-col gap-1.5 pt-2 border-t border-[var(--border-subtle)]">
            {voice.entries.length === 0 ? (
              <div className="text-xs text-[var(--ink-tertiary)]">还没有历史</div>
            ) : (
              voice.entries.map((e, i) => (
                <div key={e.sha} className="flex items-center justify-between gap-2 text-xs py-1">
                  <div className="min-w-0 flex items-center gap-2">
                    <code className="font-mono text-[var(--ink-primary)]">{e.sha}</code>
                    <span className="text-[var(--ink-tertiary)]">{fmtTime(e.at)}</span>
                    <span className="text-[var(--ink-secondary)]">{viaLabel(e.via)}</span>
                    {i === 0 ? <span className="text-[10.5px] text-[var(--accent)]">现在用的</span> : null}
                  </div>
                  {i === 0 ? null : asking === e.sha ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[var(--ink-secondary)]">回到这一版？</span>
                      <button type="button" data-testid={`voice-rollback-confirm-${e.sha}`} disabled={Boolean(busy)} onClick={() => void rollback(e.sha)} className="ut-btn-primary px-2 py-0.5 text-[11px]">
                        确认
                      </button>
                      <button type="button" onClick={() => setAsking(null)} className="ut-btn-ghost px-2 py-0.5 text-[11px]">取消</button>
                    </div>
                  ) : (
                    <button type="button" data-testid={`voice-rollback-${e.sha}`} onClick={() => setAsking(e.sha)} className="ut-btn-ghost px-2 py-0.5 text-[11px] shrink-0">
                      回到这一版
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}
