import { useEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react'
import { Popover as BasePopover, type PopoverPositionerProps, type PopoverRootChangeEventDetails } from '@base-ui/react/popover'
import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { Icon, type IconName } from '../lib/icons.tsx'
import { MotionIndicator, usePresence } from '../lib/motion.ts'

export { AppToaster, toast, toastManager, type ToastCallOptions, type ToastTone } from './toast.tsx'

/** Cindy-style Settings page header with title, subtitle, and right-aligned action slot. */
export function SettingsPageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: string
  actions?: ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]">{title}</h1>
        {description ? (
          <p className="text-[13.5px] text-[var(--ink-secondary)] mt-1.5 leading-relaxed">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  )
}

/** Grouped settings section: crisp section header + elevated SettingsCard container. */
export function SettingsSection({
  title,
  description,
  actions,
  children,
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3 px-0.5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">{title}</h2>
          {description ? (
            <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <SettingsCard>{children}</SettingsCard>
    </section>
  )
}

/** Elevated settings card with subtle hairline dividers between rows. */
export function SettingsCard({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`ut-card divide-y divide-[var(--border-subtle)] overflow-hidden ${className}`}>
      {children}
    </div>
  )
}

/** Standard horizontal setting row: left title/meta/description, right-aligned control. */
export function SettingsRow({
  title,
  description,
  badge,
  icon,
  control,
  children,
  className = '',
}: {
  title: ReactNode
  description?: ReactNode
  badge?: ReactNode
  icon?: IconName
  control?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={`px-4 py-3.5 flex flex-col gap-2.5 ${className}`}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {icon ? (
            <div className="w-8 h-8 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] flex items-center justify-center shrink-0 mt-0.5">
              <Icon name={icon} size={16} />
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium text-[var(--ink-primary)] leading-snug">{title}</span>
              {badge}
            </div>
            {description ? (
              <div className="text-[13px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">{description}</div>
            ) : null}
          </div>
        </div>
        {control ? <div className="shrink-0 flex items-center gap-2">{control}</div> : null}
      </div>
      {children ? <div>{children}</div> : null}
    </div>
  )
}

/** Tactile macOS-grade pill toggle switch built on @base-ui/react Switch. */
export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
  testId,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label?: string
  testId?: string
}) {
  return (
    <BaseSwitch.Root
      nativeButton
      render={<button type="button" />}
      checked={checked}
      onCheckedChange={(next) => onChange(next)}
      disabled={disabled}
      aria-label={label}
      data-testid={testId}
      className="relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-track)] transition-colors duration-150 cursor-pointer data-[checked]:bg-[var(--accent)] data-[checked]:border-transparent data-[disabled]:opacity-45 data-[disabled]:cursor-not-allowed"
    >
      <BaseSwitch.Thumb
        className="ut-switch-thumb inline-block h-[16px] w-[16px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.28)] transition-transform duration-150 ease-[var(--ease-ui)] translate-x-[2px] data-[checked]:translate-x-[19px]"
      />
    </BaseSwitch.Root>
  )
}

export type FloatingPopoverProps = {
  open: boolean
  onOpenChange: (open: boolean, details: PopoverRootChangeEventDetails) => void
  /** Anchor element or ref for triggerless controlled popovers (e.g. SlashPopover, @ mentions). */
  anchor?: PopoverPositionerProps['anchor']
  /** Optional trigger element rendered via Base UI Popover.Trigger. */
  trigger?: ReactElement
  side?: PopoverPositionerProps['side']
  align?: PopoverPositionerProps['align']
  sideOffset?: number
  alignOffset?: number
  collisionPadding?: number
  /** Optional portal container (pass a <dialog> ref when opening a popover inside a top-layer ModalSheet). */
  container?: HTMLElement | RefObject<HTMLElement | null> | null
  initialFocus?: boolean | RefObject<HTMLElement | null>
  finalFocus?: boolean | RefObject<HTMLElement | null>
  modal?: boolean | 'trap-focus'
  role?: string
  ariaLabel?: string
  testId?: string
  className?: string
  children: ReactNode
}

/**
 * Reusable collision-aware floating surface built on @base-ui/react Popover.
 * Supports both trigger-bound menus and anchor-bound input overlays (SlashPopover / #206 @ mentions).
 */
export function FloatingPopover({
  open,
  onOpenChange,
  anchor,
  trigger,
  side = 'top',
  align = 'start',
  sideOffset = 8,
  alignOffset = 0,
  collisionPadding = 8,
  container,
  initialFocus,
  finalFocus,
  modal = false,
  role,
  ariaLabel,
  testId,
  className = '',
  children,
}: FloatingPopoverProps) {
  const defaultFocus = trigger ? undefined : false
  return (
    <BasePopover.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      {trigger ? <BasePopover.Trigger render={trigger} /> : null}
      <BasePopover.Portal container={container}>
        <BasePopover.Positioner
          anchor={anchor}
          side={side}
          align={align}
          sideOffset={sideOffset}
          alignOffset={alignOffset}
          collisionPadding={collisionPadding}
          className="z-50 outline-none"
        >
          <BasePopover.Popup
            role={role}
            aria-label={ariaLabel}
            data-testid={testId}
            initialFocus={initialFocus ?? defaultFocus}
            finalFocus={finalFocus ?? defaultFocus}
            className={`ut-pop origin-[var(--transform-origin)] ut-card shadow-[var(--shadow-lg)] overflow-hidden outline-none ${
              side === 'top' ? 'ut-pop-up' : ''
            } ${className}`}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  )
}

export const TooltipProvider = BaseTooltip.Provider

/** Lightweight hover/focus tooltip built on @base-ui/react Tooltip, styled with UnTread tokens. */
export function Tooltip({
  content,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  delay = 450,
  disabled = false,
  children,
}: {
  content: ReactNode
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  delay?: number
  disabled?: boolean
  children: ReactElement
}) {
  if (disabled || !content) return children
  return (
    <BaseTooltip.Root disabled={disabled}>
      <BaseTooltip.Trigger delay={delay} render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} align={align} sideOffset={sideOffset} collisionPadding={8} className="z-[55] pointer-events-none">
          <BaseTooltip.Popup className="ut-pop origin-[var(--transform-origin)] px-2 py-1 rounded-[var(--r-micro)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] text-xs leading-snug shadow-[var(--shadow-md)] max-w-[260px]">
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}

/** Crisp tactile SegmentedControl replacing raw radio buttons and clunky dropdowns. */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  size = 'sm',
}: {
  value: T
  options: { value: T; label: string; badge?: number }[]
  onChange: (v: T) => void
  disabled?: boolean
  size?: 'xs' | 'sm'
}) {
  const pad = size === 'xs' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-[13px]'
  return (
    <div
      data-motion-group
      className="inline-flex items-center p-0.5 rounded-[var(--r-inset)] bg-[var(--bg-track)] border border-[var(--border-subtle)]"
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={`${pad} relative isolate rounded-[6px] font-medium transition-colors inline-flex items-center gap-1.5 ${
              active
                ? 'text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            {active ? (
              <MotionIndicator className="rounded-[6px] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]" />
            ) : null}
            <span>{opt.label}</span>
            {opt.badge !== undefined && opt.badge > 0 ? (
              <span className="px-1.5 rounded-full text-xs ut-num bg-[var(--accent-soft)] text-[var(--accent)]">
                {opt.badge}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/** Styled select wrapper (eliminates harsh default browser arrow chrome). */
export function SelectField({
  value,
  onChange,
  disabled = false,
  ariaLabel,
  className = '',
  children,
}: {
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  ariaLabel?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <select
        aria-label={ariaLabel}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full appearance-none pl-3 pr-8 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none text-[13px] text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-50"
      >
        {children}
      </select>
      <Icon
        name="chevronDown"
        size={14}
        className="pointer-events-none absolute right-2.5 text-[var(--ink-tertiary)]"
      />
    </div>
  )
}

export type PillTone = 'ok' | 'warn' | 'danger' | 'accent' | 'neutral'

const PILL_CLS: Record<PillTone, { wrap: string; dot: string }> = {
  ok: {
    wrap: 'bg-[var(--status-online-bg)] text-[var(--status-ok)] border-[var(--status-ok)]/20',
    dot: 'bg-[var(--status-ok)]',
  },
  warn: {
    wrap: 'bg-[var(--status-pending-bg)] text-[var(--status-warn)] border-[var(--status-warn)]/20',
    dot: 'bg-[var(--status-warn)]',
  },
  danger: {
    wrap: 'bg-[var(--status-danger-bg)] text-[var(--status-danger)] border-[var(--status-danger)]/20',
    dot: 'bg-[var(--status-danger)]',
  },
  accent: {
    wrap: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/20',
    dot: 'bg-[var(--accent)]',
  },
  neutral: {
    wrap: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border-subtle)]',
    dot: 'bg-[var(--ink-tertiary)]',
  },
}

export function StatusPill({
  tone = 'neutral',
  dot = false,
  children,
}: {
  tone?: PillTone
  dot?: boolean
  children: ReactNode
}) {
  const c = PILL_CLS[tone]
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-medium ${c.wrap}`}>
      {dot ? <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} /> : null}
      <span>{children}</span>
    </span>
  )
}

/** Actionable, refined empty state card (replaces bare grey text boxes). */
export function EmptyCard({
  icon,
  title,
  description,
  action,
}: {
  icon: IconName
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="ut-card px-6 py-9 flex flex-col items-center text-center">
      <div className="w-10 h-10 rounded-[var(--r-card)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--ink-tertiary)] flex items-center justify-center mb-3">
        <Icon name={icon} size={18} />
      </div>
      <div className="text-[15px] font-semibold text-[var(--ink-primary)]">{title}</div>
      <div className="text-[13px] text-[var(--ink-secondary)] mt-1 max-w-[400px] leading-relaxed">{description}</div>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

/** Native top-layer <dialog closedby="any"> modal sheet for diff viewers, channel groups, and confirmations. */
export function ModalSheet({
  open,
  title,
  subtitle,
  width = '680px',
  onClose,
  children,
}: {
  open: boolean
  title: string
  subtitle?: string
  width?: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // Keep the body rendered through the dialog's 180ms exit fade instead of fading an empty box.
  const { mounted } = usePresence(open, 200)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    else if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      closedby="any"
      aria-label={title}
      style={{ width: `min(${width}, calc(100vw - 32px))` }}
      className="ut-dialog ut-dialog-scale m-auto max-h-[84vh]"
      onClose={onClose}
      onClick={(e) => {
        // Fallback light-dismiss for runtimes without closedby; skip if it already closed natively.
        if (e.target !== ref.current || !ref.current.open) return
        const r = ref.current.getBoundingClientRect()
        if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) onClose()
      }}
    >
      {mounted ? (
        <div className="ut-card flex flex-col max-h-[84vh] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-[var(--ink-primary)] truncate">{title}</h3>
              {subtitle ? <div className="text-[13px] text-[var(--ink-secondary)] truncate mt-0.5">{subtitle}</div> : null}
            </div>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="p-1.5 rounded-[var(--r-inset)] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <Icon name="close" size={15} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-5">{children}</div>
        </div>
      ) : null}
    </dialog>
  )
}
