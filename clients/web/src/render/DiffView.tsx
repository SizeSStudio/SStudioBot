import { Component, memo, useMemo, useState, type ReactNode } from 'react'
import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'
import { FileDiff } from '@pierre/diffs/react'
import type { DiffFile, SplitDiff } from '../../../shared/src/task/diff.ts'
import { Icon } from '../lib/icons.tsx'
import { useTheme } from '../lib/theme.ts'
import { CodeBlock } from './CodeBlock.tsx'

class DiffFallback extends Component<{ text: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { /* render as plain diff block; never log untrusted diff text */ }
  render() { return this.state.failed ? <CodeBlock text={this.props.text} lang="diff" open={false} /> : this.props.children }
}

function parseOne(f: DiffFile): FileDiffMetadata | null {
  try {
    const p = parsePatchFiles(f.text)
    const one = p.length === 1 && p[0]!.files.length === 1 ? p[0]!.files[0]! : null
    return one ? { ...one, name: f.path, ...(one.prevName ? { prevName: f.old ?? undefined } : {}) } : null
  } catch {
    return null
  }
}

function FileDiffBody({ file }: { file: DiffFile }) {
  const { resolved } = useTheme()
  const fd = useMemo(() => (file.binary ? null : parseOne(file)), [file])
  if (file.binary) {
    return (
      <div className="px-3 py-2 text-xs text-[var(--ink-tertiary)] bg-[var(--bg-subtle)]">
        二进制文件（无法预览文本差异）
      </div>
    )
  }
  if (!fd) return <CodeBlock text={file.text} lang="diff" open={false} />
  return (
    <DiffFallback text={file.text}>
      <div className="overflow-x-auto text-[12px]">
        <FileDiff
          fileDiff={fd}
          disableWorkerPool
          options={{
            diffStyle: 'unified',
            overflow: 'wrap',
            themeType: resolved,
            preferredHighlighter: 'shiki-js',
            disableFileHeader: true,
            expandUnchanged: false,
          }}
        />
      </div>
    </DiffFallback>
  )
}

export const DiffView = memo(function DiffView({
  diff,
  allOpen = false,
}: {
  diff: SplitDiff
  allOpen?: boolean
}) {
  const [openSet, setOpenSet] = useState<Set<number>>(
    () => new Set(allOpen ? diff.files.map((_, i) => i) : diff.files.length ? [0] : []),
  )
  const toggle = (i: number) =>
    setOpenSet((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })

  if (!diff.files.length) {
    return <div className="text-xs text-[var(--ink-tertiary)] py-2">暂无代码改动</div>
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-[11px] text-[var(--ink-tertiary)] px-0.5">
        <span className="ut-num">
          {diff.files.length} 个文件 · <span className="text-[var(--status-ok)]">+{diff.added}</span>{' '}
          <span className="text-[var(--status-danger)]">−{diff.removed}</span>
          {diff.truncated ? '（仅展示前段，完整内容请去 git 看）' : ''}
        </span>
      </div>
      {diff.files.map((f, i) => {
        const isOpen = allOpen || openSet.has(i)
        return (
          <div
            key={`${f.path}-${i}`}
            className="rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
          >
            <button
              type="button"
              onClick={() => toggle(i)}
              className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[var(--bg-subtle)]/70 transition-colors"
            >
              {isOpen ? (
                <Icon name="chevronDown" size={14} className="text-[var(--ink-tertiary)]" />
              ) : (
                <Icon name="chevron" size={14} className="text-[var(--ink-tertiary)]" />
              )}
              <span className="font-mono text-xs text-[var(--ink-primary)] truncate flex-1">
                {f.old ? `${f.old} → ${f.path}` : f.path}
              </span>
              <span className="font-mono text-[11px] ut-num shrink-0 flex items-center gap-1.5">
                {f.added ? <span className="text-[var(--status-ok)]">+{f.added}</span> : null}
                {f.removed ? <span className="text-[var(--status-danger)]">−{f.removed}</span> : null}
              </span>
            </button>
            {isOpen ? (
              <div className="border-t border-[var(--border-subtle)]">
                <FileDiffBody file={f} />
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
})
