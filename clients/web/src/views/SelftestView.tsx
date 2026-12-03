// /selftest view matching clients/desktop/main.ts:248-269 contract:
// Renders all EVIL_SAMPLES through whitelisted Markdown and EVIL_DIFFS through @pierre/diffs (allOpen),
// emitting data-testid="selftest-sample", "selftest-diff", and "selftest-done".
import { useEffect, useMemo, useState } from 'react'
import { parseMarkdown } from '../../../shared/src/render/md.ts'
import { EVIL_DIFFS, EVIL_SAMPLES } from '../../../shared/src/selftest/evil.ts'
import { splitDiff } from '../../../shared/src/task/diff.ts'
import { DiffView } from '../render/DiffView.tsx'
import { Markdown } from '../render/Markdown.tsx'

export function SelftestView() {
  const trees = useMemo(() => EVIL_SAMPLES.map((s) => ({ id: s.id, tree: parseMarkdown(s.md) })), [])
  const diffs = useMemo(() => EVIL_DIFFS.map((d) => ({ id: d.id, diff: splitDiff(d.diff) })), [])
  const [done, setDone] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setDone(true), 300)
    return () => clearTimeout(t)
  }, [])

  return (
    <div className="h-full overflow-y-auto p-5 flex flex-col gap-3 bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <div className="text-sm font-semibold">自检：恶意样本 {trees.length} 条，恶意 diff {diffs.length} 条</div>
      {trees.map((s) => (
        <div key={s.id} data-testid="selftest-sample" className="ut-card p-3">
          <div className="text-xs text-[var(--ink-tertiary)] mb-1 font-mono">{s.id}</div>
          <Markdown tree={s.tree} />
        </div>
      ))}
      {diffs.map((d) => (
        <div key={d.id} data-testid="selftest-diff" className="ut-card p-3">
          <div className="text-xs text-[var(--ink-tertiary)] mb-1 font-mono">{d.id}</div>
          <DiffView diff={d.diff} allOpen />
        </div>
      ))}
      {done ? <div data-testid="selftest-done" className="text-xs text-[var(--ink-tertiary)]">完</div> : null}
    </div>
  )
}
