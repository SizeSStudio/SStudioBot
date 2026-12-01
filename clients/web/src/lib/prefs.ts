import { useSyncExternalStore } from 'react'

export type FontSizePref = 'compact' | 'default' | 'comfortable'
export type DensityPref = 'compact' | 'comfortable'
export type SendKeyPref = 'enter' | 'mod-enter'

export type UserPrefs = {
  fontSize: FontSizePref
  density: DensityPref
  sendKey: SendKeyPref
}

const KEY = 'ut.prefs.v1'
const DEFAULT_PREFS: UserPrefs = {
  fontSize: 'default',
  density: 'comfortable',
  sendKey: 'enter',
}

function readPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULT_PREFS
    const p = JSON.parse(raw) as Partial<UserPrefs>
    return {
      fontSize: p.fontSize === 'compact' || p.fontSize === 'comfortable' ? p.fontSize : 'default',
      density: p.density === 'compact' ? 'compact' : 'comfortable',
      sendKey: p.sendKey === 'mod-enter' ? 'mod-enter' : 'enter',
    }
  } catch {
    return DEFAULT_PREFS
  }
}

let current: UserPrefs = typeof window !== 'undefined' ? readPrefs() : DEFAULT_PREFS
const subs = new Set<() => void>()

function applyToDom(p: UserPrefs) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.fontSize = p.fontSize
  root.dataset.density = p.density
}

applyToDom(current)

export function setPrefs(patch: Partial<UserPrefs>) {
  current = { ...current, ...patch }
  applyToDom(current)
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch { /* ignore */ }
  for (const f of subs) f()
}

export function usePrefs(): UserPrefs {
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => subs.delete(f) },
    () => current,
    () => DEFAULT_PREFS,
  )
}
