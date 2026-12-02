// Continuity motion primitives for the desktop workbench (#109).
// Zero dependencies: FLIP via the Web Animations API, enter/exit via CSS transitions + @starting-style
// (see `.ut-pop` / `.ut-panel` / `.ut-fade` in styles/workbench.css).
// Rules: animate only transform/opacity; never block input (animations are interruptible and
// restart from the current frame); no motion while the window is being resized; honour
// prefers-reduced-motion by dropping translate/scale and keeping a short fade.
import { createElement, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export const EASE_UI = 'cubic-bezier(0.32, 0.72, 0, 1)'
/** Mirrors the --dur-* tokens in workbench.css. */
export const DUR = { fast: 150, base: 200, slow: 240, stagger: 24, reduced: 150 } as const
/** Upper bound on list stagger so a long list never trails behind input. */
export const MAX_STAGGER_STEPS = 5

export type Box = { x: number; y: number; w: number; h: number }

/** Keyboard-triggered transitions run shorter (they are repeated in fast succession). */
export function scaleDuration(ms: number, keyboard: boolean): number {
  return keyboard ? Math.round(ms * 0.6) : ms
}

export function staggerDelay(index: number): number {
  return Math.min(Math.max(index, 0), MAX_STAGGER_STEPS) * DUR.stagger
}

/**
 * Inverse transform that puts an element laid out at `to` visually back at `from`.
 * Returns null when the move is sub-pixel or a box is degenerate (hidden / detached).
 */
export function invertBox(from: Box, to: Box, withScale: boolean): { dx: number; dy: number; sx: number; sy: number } | null {
  if (to.w <= 0 || to.h <= 0 || from.w <= 0 || from.h <= 0) return null
  const dx = from.x - to.x
  const dy = from.y - to.y
  const sx = withScale ? from.w / to.w : 1
  const sy = withScale ? from.h / to.h : 1
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return null
  return { dx, dy, sx, sy }
}

// ── Environment ────────────────────────────────────────────────────────────

const hasWindow = typeof window !== 'undefined'
const reduceQuery = hasWindow && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null
let lastInputKeyboard = false
let guardsInstalled = false

export function prefersReducedMotion(): boolean {
  return reduceQuery?.matches ?? false
}

/** True while the window is being resized: layout jumps there must not animate. */
export function motionSuspended(): boolean {
  return hasWindow && document.documentElement.dataset.motion === 'off'
}

export function motionDuration(ms: number): number {
  return scaleDuration(ms, lastInputKeyboard)
}

/**
 * Install once at startup: tracks input modality (keyboard → shorter motion) and flags
 * `<html data-motion="off">` during window resizes so CSS transitions and FLIP stay still
 * across breakpoint changes.
 */
export function installMotionGuards(): void {
  if (!hasWindow || guardsInstalled) return
  guardsInstalled = true
  window.addEventListener('keydown', () => { lastInputKeyboard = true }, { capture: true, passive: true })
  window.addEventListener('pointerdown', () => { lastInputKeyboard = false }, { capture: true, passive: true })
  let timer: number | undefined
  window.addEventListener('resize', () => {
    document.documentElement.dataset.motion = 'off'
    window.clearTimeout(timer)
    timer = window.setTimeout(() => { delete document.documentElement.dataset.motion }, 200)
  }, { passive: true })
}

function canAnimate(el: Element): el is HTMLElement {
  return typeof (el as HTMLElement).animate === 'function' && !motionSuspended()
}

function boxIn(el: Element, container: Element): Box {
  const r = el.getBoundingClientRect()
  const c = container.getBoundingClientRect()
  return { x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height }
}

// ── Shared selection indicator (Pattern g) ─────────────────────────────────

type GroupRecord = { box: Box; cw: number; ch: number }
const groupRecords = new WeakMap<Element, GroupRecord>()

/**
 * Selection highlight rendered *inside the active item* (so the resting layout is exactly the
 * plain highlighted item). When the active item changes inside the same `[data-motion-group]`,
 * the new indicator FLIPs in from where the old one was last drawn — including mid-animation,
 * so rapid clicks reverse from the current frame instead of jumping.
 *
 * The host item needs `relative isolate`; the indicator sits at z-index -1 under its content.
 */
export function MotionIndicator({ className = '', bleed = false }: { className?: string; bleed?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const group = el?.closest('[data-motion-group]')
    if (!el || !group) return
    const prev = groupRecords.get(group)
    groupRecords.delete(group)
    if (prev && canAnimate(el)) {
      const c = group.getBoundingClientRect()
      // Container resized since (sidebar drag, window resize): a jump is correct, not a slide.
      if (Math.abs(c.width - prev.cw) < 1 && Math.abs(c.height - prev.ch) < 1) {
        const next = boxIn(el, group)
        const reduced = prefersReducedMotion()
        const inv = invertBox(prev.box, next, true)
        if (inv && reduced) {
          el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.reduced, easing: 'linear' })
        } else if (inv) {
          el.animate(
            [
              { transformOrigin: '0 0', transform: `translate(${inv.dx}px, ${inv.dy}px) scale(${inv.sx}, ${inv.sy})` },
              { transformOrigin: '0 0', transform: 'none' },
            ],
            { duration: motionDuration(DUR.base), easing: EASE_UI },
          )
        }
      }
    }
    return () => {
      // Runs while the node is still attached: record the frame currently on screen.
      const c = group.getBoundingClientRect()
      const rec: GroupRecord = { box: boxIn(el, group), cw: c.width, ch: c.height }
      groupRecords.set(group, rec)
      // Only a successor mounted in the same commit may consume it; otherwise drop it so a
      // later, unrelated selection does not slide in from a stale position.
      queueMicrotask(() => { if (groupRecords.get(group) === rec) groupRecords.delete(group) })
    }
  }, [])
  return createElement('span', {
    ref,
    'aria-hidden': true,
    // bleed: cover the host's (transparent) 1px border too, for bordered chips.
    className: `pointer-events-none absolute ${bleed ? '-inset-px' : 'inset-0'} -z-10 ${className}`,
  })
}

// ── FLIP list reorder / insert (Pattern h) ─────────────────────────────────

const FLIP_ID = 'ut-flip'

/**
 * FLIP the direct children of `ref` that carry `data-flip-key` whenever `signature` changes:
 * survivors glide from their previous slot, new entries fade (and rise 4px) in with a capped
 * stagger. Removed entries leave immediately; the gap closes by the survivors moving.
 * Positions are container-relative, so scrolling between updates never fakes a move.
 */
export function useFlipList(ref: RefObject<HTMLElement | null>, signature: unknown): void {
  const prev = useRef<{ boxes: Map<string, Box>; cw: number } | null>(null)
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) {
      prev.current = null
      return
    }
    const cr = root.getBoundingClientRect()
    const before = prev.current
    const animate = before !== null && canAnimate(root) && Math.abs(before.cw - cr.width) < 1
    const reduced = prefersReducedMotion()
    const boxes = new Map<string, Box>()
    let entering = 0
    for (const child of Array.from(root.children)) {
      if (!(child instanceof HTMLElement)) continue
      const key = child.dataset.flipKey
      if (!key) continue
      const visual = child.getBoundingClientRect()
      const running = child.getAnimations().filter((a) => a.id === FLIP_ID)
      for (const a of running) a.cancel()
      const layout = running.length ? child.getBoundingClientRect() : visual
      const box = { x: layout.left - cr.left, y: layout.top - cr.top, w: layout.width, h: layout.height }
      boxes.set(key, box)
      if (!animate) continue
      const old = before.boxes.get(key)
      if (old) {
        if (reduced) continue
        // Where it was on screen a moment ago = old slot + whatever offset was still in flight.
        const from = { ...old, x: old.x + (visual.left - layout.left), y: old.y + (visual.top - layout.top) }
        const inv = invertBox(from, box, false)
        if (!inv) continue
        child.animate(
          [{ transform: `translate(${inv.dx}px, ${inv.dy}px)` }, { transform: 'none' }],
          { id: FLIP_ID, duration: motionDuration(DUR.slow), easing: EASE_UI },
        )
      } else {
        child.animate(
          reduced
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
          {
            id: FLIP_ID,
            duration: reduced ? DUR.reduced : motionDuration(DUR.base),
            delay: reduced ? 0 : staggerDelay(entering),
            easing: reduced ? 'linear' : EASE_UI,
            fill: 'backwards',
          },
        )
        entering += 1
      }
    }
    prev.current = { boxes, cw: cr.width }
  }, [ref, signature])
}

// ── Exit presence ──────────────────────────────────────────────────────────

/**
 * Keeps a closing element mounted for its exit transition. `closing` should be reflected as
 * `data-closing` (CSS fades it out and drops pointer events, so input is never blocked).
 * Re-opening mid-exit cancels the unmount and the CSS transition reverses from the current frame.
 */
export function usePresence(open: boolean, exitMs: number = DUR.fast): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  useEffect(() => {
    if (open || !mounted) return
    if (motionSuspended()) {
      setMounted(false)
      return
    }
    const t = window.setTimeout(() => setMounted(false), exitMs)
    return () => window.clearTimeout(t)
  }, [open, mounted, exitMs])
  return { mounted: open || mounted, closing: !open && mounted }
}
