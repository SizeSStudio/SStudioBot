import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../lib/icons.tsx'
import { usePresence } from '../../lib/motion.ts'

export type ChatTier = 'chat' | 'work' | 'light' | 'expert'

export type TierOption = {
  tier: ChatTier
  label: string
  hint: string
  model?: string | null
  endpoint?: string | null
  configured?: boolean
}

export const DEFAULT_TIER_META: Record<ChatTier, { label: string; short: string; hint: string }> = {
  chat: { label: '主对话', short: 'chat', hint: '日常交流与主线思考' },
  work: { label: '干活档', short: 'work', hint: '任务编排与结构化整理' },
  light: { label: '轻量档', short: 'light', hint: '快速问答与低开销分拣' },
  expert: { label: '专家档', short: 'expert', hint: '深度推理与复杂判断' },
}

export type TierSwitcherProps = {
  tier: ChatTier
  onChangeTier: (tier: ChatTier) => void
  /** Resolved tier options (from `/api/v1/models`). Falls back to defaults if omitted. */
  tiers?: TierOption[]
  thinking: boolean
  onToggleThinking: (next: boolean) => void
  /** Optional shortcut to jump straight into Settings → Models. */
  onOpenModels?: () => void
  disabled?: boolean
}

function shortModelLabel(model: string | null | undefined): string {
  if (!model) return '未配置'
  const idx = model.lastIndexOf('/')
  const base = idx >= 0 ? model.slice(idx + 1) : model
  return base.length > 26 ? `${base.slice(0, 24)}…` : base
}

/**
 * Compact Cindy-style in-composer Tier/Model & Thinking toggle pill.
 * Pure props-driven so Wave 2B wires it directly into ChatView's composer bar.
 */
export function TierSwitcher({
  tier,
  onChangeTier,
  tiers,
  thinking,
  onToggleThinking,
  onOpenModels,
  disabled = false,
}: TierSwitcherProps) {
  const [open, setOpen] = useState(false)
  const { mounted, closing } = usePresence(open)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const resolvedTiers: TierOption[] = tiers?.length
    ? tiers
    : (['chat', 'work', 'light', 'expert'] as const).map((t) => ({
        tier: t,
        label: DEFAULT_TIER_META[t].label,
        hint: DEFAULT_TIER_META[t].hint,
        model: null,
        endpoint: null,
        configured: false,
      }))

  const active = resolvedTiers.find((t) => t.tier === tier) ?? resolvedTiers[0]!

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    // Focus the checked option so arrow keys work right away (menu button pattern).
    const menu = menuRef.current
    const first = menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLElement>('[role="menuitemradio"]')
    first?.focus({ preventScroll: true })
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  const closeToTrigger = () => {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Handled here: keep the workbench's global Escape (clear inspector selection) out of it.
      e.preventDefault()
      e.stopPropagation()
      closeToTrigger()
      return
    }
    if (e.key === 'Tab') {
      setOpen(false)
      return
    }
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    let next = -1
    if (e.key === 'ArrowDown') next = (at + 1) % items.length
    else if (e.key === 'ArrowUp') next = (at - 1 + items.length) % items.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    if (next < 0) return
    e.preventDefault()
    items[next]!.focus()
  }

  return (
    <div ref={rootRef} className="relative inline-flex items-center gap-1">
      <button
        ref={triggerRef}
        type="button"
        data-testid="tier-switcher-trigger"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (open && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setOpen(false)
          } else if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            setOpen(true)
          }
        }}
        title={`当前档位：${active.label} (${active.tier})${active.model ? ` · ${active.model}` : ''}`}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 hover:border-[var(--border-strong)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors disabled:opacity-50"
      >
        <Icon name="cpu" size={11} className="text-[var(--accent)]" />
        <span className="font-medium text-[var(--ink-primary)]">{active.label}</span>
        <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)] max-w-[140px] truncate">
          {shortModelLabel(active.model)}
        </span>
        <Icon name="chevronDown" size={11} className={`ut-chevron text-[var(--ink-tertiary)] transition-transform duration-150 ease-[var(--ease-ui)] ${open ? 'rotate-180' : ''}`} />
      </button>

      <button
        type="button"
        data-testid="thinking-toggle"
        disabled={disabled}
        aria-pressed={thinking}
        onClick={() => onToggleThinking(!thinking)}
        title={thinking ? '深度思考已开启（消耗更多推理 Token）' : '点击开启深度思考'}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] transition-colors disabled:opacity-50 ${
          thinking
            ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)] font-medium'
            : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
        }`}
      >
        <Icon name="sparkle" size={11} />
        <span>思考</span>
      </button>

      {mounted ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label="对话档位"
          data-testid="tier-switcher-menu"
          data-closing={closing || undefined}
          onKeyDown={onMenuKeyDown}
          className="ut-pop ut-pop-up origin-bottom-left absolute left-0 bottom-full mb-2 z-30 w-[290px] ut-card shadow-[var(--shadow-lg)] overflow-hidden py-1"
        >
          <div className="px-3 py-1.5 text-[10.5px] font-medium text-[var(--ink-tertiary)] border-b border-[var(--border-subtle)] flex items-center justify-between">
            <span>本轮对话档位</span>
            <span className="font-mono">tier</span>
          </div>
          <div className="py-1 flex flex-col">
            {resolvedTiers.map((opt) => {
              const selected = opt.tier === tier
              const unconfigured = opt.configured === false && !opt.model
              return (
                <button
                  key={opt.tier}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-testid={`tier-option-${opt.tier}`}
                  onClick={() => {
                    onChangeTier(opt.tier)
                    closeToTrigger()
                  }}
                  className={`w-full px-3 py-2 text-left flex items-start gap-2.5 transition-colors ${
                    selected
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span className="mt-0.5 w-3.5 h-3.5 flex items-center justify-center shrink-0">
                    {selected ? <Icon name="check" size={12} className="text-[var(--accent)]" /> : null}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">{opt.label}</span>
                      <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">{opt.tier}</span>
                    </div>
                    <div className="text-[11px] text-[var(--ink-tertiary)] truncate mt-0.5">
                      {unconfigured ? `${opt.hint} · 尚未配置模型` : `${opt.endpoint ? `${opt.endpoint} / ` : ''}${opt.model}`}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
          {onOpenModels ? (
            <div className="px-2 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onOpenModels()
                }}
                className="w-full px-2 py-1 rounded-[var(--r-micro)] text-left text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] inline-flex items-center justify-between transition-colors"
              >
                <span>管理供应商与分档模型…</span>
                <Icon name="chevron" size={12} />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
