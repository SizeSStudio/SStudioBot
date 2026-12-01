import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  clampWindowStateToDisplays,
  coerceWindowState,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  saveWindowStateSync,
  type DisplayRect,
} from '../window-state.ts'

const PRIMARY: DisplayRect = { x: 0, y: 25, width: 1440, height: 875 }
const SECONDARY: DisplayRect = { x: 1440, y: 0, width: 2560, height: 1440 }

test('coerceWindowState enforces minimum dimensions and drops partial coordinates', () => {
  assert.equal(coerceWindowState(null), null)
  assert.equal(coerceWindowState({ width: 'bad', height: 800 }), null)

  const tiny = coerceWindowState({ x: 100, y: 50, width: 200, height: 100, isMaximized: true })
  assert.deepEqual(tiny, {
    x: 100,
    y: 50,
    width: MIN_WINDOW_WIDTH,
    height: MIN_WINDOW_HEIGHT,
    isMaximized: true,
  })

  const halfPos = coerceWindowState({ x: 100, width: 1100, height: 700 })
  assert.deepEqual(halfPos, { width: 1100, height: 700, isMaximized: false })
})

test('clampWindowStateToDisplays preserves reachable secondary display bounds and drops off-screen positions', () => {
  const onSecond = clampWindowStateToDisplays(
    { x: 1600, y: 120, width: 1280, height: 860, isMaximized: false },
    [PRIMARY, SECONDARY],
  )
  assert.deepEqual(onSecond, { x: 1600, y: 120, width: 1280, height: 860, isMaximized: false })

  // After unplugging the secondary monitor, saved x=1600 is off-screen -> drop x/y and clamp size to primary.
  const unplugged = clampWindowStateToDisplays(
    { x: 1600, y: 120, width: 1600, height: 1000, isMaximized: false },
    [PRIMARY],
  )
  assert.deepEqual(unplugged, { width: 1440, height: 875, isMaximized: false })
  assert.equal(unplugged.x, undefined)
  assert.equal(unplugged.y, undefined)
})

test('saveWindowStateSync + loadWindowState round-trip atomically and recover from corrupt JSON', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ut-winstate-'))
  try {
    const file = path.join(dir, 'window-state.json')

    // Missing file -> safe defaults
    assert.deepEqual(loadWindowState(file, [PRIMARY]), {
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
    })

    // Save & reload
    saveWindowStateSync(file, { x: 80, y: 60, width: 1120, height: 740, isMaximized: true })
    assert.deepEqual(loadWindowState(file, [PRIMARY]), {
      x: 80,
      y: 60,
      width: 1120,
      height: 740,
      isMaximized: true,
    })

    // Corrupt file -> safe defaults (never throws)
    writeFileSync(file, '{not-json', 'utf8')
    assert.deepEqual(loadWindowState(file, [PRIMARY]), {
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
