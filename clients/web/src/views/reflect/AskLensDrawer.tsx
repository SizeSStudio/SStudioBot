import { useEffect, useState } from 'react'
import type { z } from 'zod'
import type { LensesRes as LensesResSchema } from '../../../../../protocol/api/ledgers.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { w5 } from '../../conn/client.ts'
import { RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import type { SettingsPane } from '../../lib/workbench.ts'

type LensItem = z.infer<typeof LensesResSchema>['lenses'][number]

export function AskLensDrawer({
  lenses,
  onSubmitted,
  onOpenSettings,
}: {
  lenses: LensItem[]
  onSubmitted: () => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  const [askLens, setAskLens] = useState(() => lenses.find((l) => l.on && !l.unavailable)?.id ?? '')
  const [askQuestion, setAskQuestion] = useState('')
  const { busy: askBusy, refusal: askRefusal } = useTarget('reading-ask')

  useEffect(() => {
    if (!askLens) {
      const first = lenses.find((l) => l.on && !l.unavailable)
      if (first) setAskLens(first.id)
    }
  }, [askLens, lenses])

  const submitAsk = async () => {
    // Same guard as the button: Enter must not start a second (costly) reading run while one is in flight.
    if (askBusy || !askLens || !askQuestion.trim()) return
    const r = await w5.askReading({ lens: askLens, question: askQuestion.trim() })
    if (r.ok) {
      setAskQuestion('')
      onSubmitted()
    }
  }

  return (
    <div className="ut-reveal ut-card p-4 flex flex-col gap-3">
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
  )
}
