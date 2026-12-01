// Atomic window bounds persistence clamped to visible display work areas (Paseo window-state pattern).
// Pure helpers accept display rects & file path so unit tests run directly under `node --test` without Electron.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const DEFAULT_WINDOW_WIDTH = 1200
export const DEFAULT_WINDOW_HEIGHT = 820
export const MIN_WINDOW_WIDTH = 820
export const MIN_WINDOW_HEIGHT = 580

// Minimum slice of a saved window that must remain visible on a display to keep its saved position.
const MIN_VISIBLE_WIDTH = 100
const MIN_VISIBLE_HEIGHT = 80

export type DisplayRect = {
  x: number
  y: number
  width: number
  height: number
}

export type WindowState = {
  x?: number
  y?: number
  width: number
  height: number
  isMaximized: boolean
}

type PersistedDoc = {
  version: 1
  state: WindowState
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function finiteInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null
}

/** Validate and normalize raw untrusted JSON into a safe WindowState, or return null if invalid. */
export function coerceWindowState(raw: unknown): WindowState | null {
  if (!isRecord(raw)) return null
  const w = finiteInt(raw.width)
  const h = finiteInt(raw.height)
  if (w === null || h === null) return null

  const state: WindowState = {
    width: Math.max(MIN_WINDOW_WIDTH, w),
    height: Math.max(MIN_WINDOW_HEIGHT, h),
    isMaximized: raw.isMaximized === true,
  }
  const x = finiteInt(raw.x)
  const y = finiteInt(raw.y)
  if (x !== null && y !== null) {
    state.x = x
    state.y = y
  }
  return state
}

function overlapArea(a: DisplayRect, b: DisplayRect): { area: number; w: number; h: number } {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return { area: w * h, w, h }
}

/**
 * Clamp saved window bounds into the current display work areas so disconnected monitors never leave the
 * window off-screen. Drops x/y when no display holds enough of the window, and caps oversized dimensions.
 */
export function clampWindowStateToDisplays(
  state: WindowState,
  displays: readonly DisplayRect[],
): WindowState {
  const primary = displays[0]
  if (!primary) {
    return { width: state.width, height: state.height, isMaximized: state.isMaximized }
  }

  let target: DisplayRect = primary
  let keepPos = false

  if (state.x !== undefined && state.y !== undefined) {
    const reqW = Math.min(MIN_VISIBLE_WIDTH, state.width)
    const reqH = Math.min(MIN_VISIBLE_HEIGHT, state.height)
    const rect: DisplayRect = { x: state.x, y: state.y, width: state.width, height: state.height }
    let bestArea = 0
    for (const d of displays) {
      const ov = overlapArea(rect, d)
      if (ov.w >= reqW && ov.h >= reqH && ov.area > bestArea) {
        bestArea = ov.area
        target = d
        keepPos = true
      }
    }
  }

  const width = Math.min(Math.max(MIN_WINDOW_WIDTH, state.width), Math.max(MIN_WINDOW_WIDTH, target.width))
  const height = Math.min(Math.max(MIN_WINDOW_HEIGHT, state.height), Math.max(MIN_WINDOW_HEIGHT, target.height))

  if (!keepPos || state.x === undefined || state.y === undefined) {
    return { width, height, isMaximized: state.isMaximized }
  }

  const maxX = Math.max(target.x, target.x + target.width - width)
  const maxY = Math.max(target.y, target.y + target.height - height)
  const x = Math.min(maxX, Math.max(target.x, state.x))
  const y = Math.min(maxY, Math.max(target.y, state.y))
  return { x, y, width, height, isMaximized: state.isMaximized }
}

/** Load persisted window state from `filePath` and clamp it to `displays`. Returns safe defaults on missing/corrupt file. */
export function loadWindowState(filePath: string, displays: readonly DisplayRect[]): WindowState {
  const fallback: WindowState = {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    isMaximized: false,
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    const raw = isRecord(parsed) && parsed.version === 1 ? parsed.state : parsed
    const coerced = coerceWindowState(raw)
    if (!coerced) return clampWindowStateToDisplays(fallback, displays)
    return clampWindowStateToDisplays(coerced, displays)
  } catch {
    return clampWindowStateToDisplays(fallback, displays)
  }
}

/** Atomically write WindowState via temp file + rename (0600 permissions) so crashes never corrupt bounds. */
export function saveWindowStateSync(filePath: string, state: WindowState): void {
  const coerced = coerceWindowState(state)
  if (!coerced) return
  const dir = path.dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const doc: PersistedDoc = { version: 1, state: coerced }
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, filePath)
}
