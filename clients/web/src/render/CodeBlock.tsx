import { memo, useMemo, useState } from 'react'
import { FOLD_PREVIEW, foldLines, highlight, splitRuns, TOKEN_COLORS, type Run } from '../../../shared/src/render/code.ts'
import { Icon } from '../lib/icons.tsx'

const FOLD_LINES = foldLines('web')

function renderRuns(runs: Run[]) {
  return runs.map((r, i) =>
    r.cls && TOKEN_COLORS[r.cls] ? (
      <span key={i} style={{ color: TOKEN_COLORS[r.cls] }}>
        {r.text}
      </span>
    ) : (
      r.text
    ),
  )
}

export const CodeBlock = memo(function CodeBlock({
  text,
  lang = '',
  open = false,
}: {
  text: string
  lang?: string
  open?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)

  const rawLines = useMemo(() => text.split('\n'), [text])
  const folded = !expanded && rawLines.length > FOLD_LINES
  const shownText = folded ? rawLines.slice(0, FOLD_PREVIEW).join('\n') : text
  const byLine = useMemo(
    () => splitRuns(open ? [{ text: shownText, cls: null }] : highlight(shownText, lang)),
    [shownText, lang, open],
  )

  const handleCopy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <div className="my-2.5 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 text-[11px] text-[var(--ink-tertiary)]">
        <span className="font-mono lowercase select-none">{lang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          data-testid="code-copy"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--r-micro)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
        >
          {copied ? (
            <>
              <Icon name="check" size={12} className="text-[var(--status-ok)]" />
              <span className="text-[var(--status-ok)]">已复制</span>
            </>
          ) : (
            <>
              <Icon name="copy" size={12} />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <div className="overflow-x-auto px-3.5 py-3 font-mono text-[12px] leading-[1.6] text-[var(--ink-primary)] select-text">
        {byLine.map((runs, idx) => (
          <div key={idx} className="whitespace-pre">
            {runs.length ? renderRuns(runs) : ' '}
          </div>
        ))}
      </div>
      {folded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full py-1.5 border-t border-[var(--border-subtle)] text-xs text-[var(--accent)] hover:bg-[var(--bg-surface)]/60 transition-colors"
        >
          展开全部（共 {rawLines.length} 行）
        </button>
      ) : null}
    </div>
  )
})
