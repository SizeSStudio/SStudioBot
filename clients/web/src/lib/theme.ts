import { useSyncExternalStore } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const KEY = 'ut.theme'
const subs = new Set<() => void>()
const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {}
  return 'system'
}

let pref: ThemePref = readPref()

function resolve(p: ThemePref): ResolvedTheme {
  if (p === 'light' || p === 'dark') return p
  return mq?.matches ? 'dark' : 'light'
}

function apply(p: ThemePref) {
  if (typeof document === 'undefined') return
  const meta = document.querySelector('meta[name="color-scheme"]')
  if (p === 'system') {
    document.documentElement.removeAttribute('data-theme')
    if (meta) meta.setAttribute('content', 'light dark')
  } else {
    document.documentElement.setAttribute('data-theme', p)
    if (meta) meta.setAttribute('content', p)
  }
}

mq?.addEventListener('change', () => {
  if (pref === 'system') for (const f of subs) f()
})

export function setThemePref(next: ThemePref) {
  pref = next
  try {
    if (next === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, next)
  } catch {}
  apply(next)
  for (const f of subs) f()
}

export function toggleTheme() {
  const cur = resolve(pref)
  setThemePref(cur === 'dark' ? 'light' : 'dark')
}

export function useTheme(): { pref: ThemePref; resolved: ResolvedTheme; setPref: (p: ThemePref) => void; toggle: () => void } {
  const snap = useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb) } },
    () => `${pref}:${resolve(pref)}`,
    () => 'system:light',
  )
  const [p, r] = snap.split(':') as [ThemePref, ResolvedTheme]
  return { pref: p, resolved: r, setPref: setThemePref, toggle: toggleTheme }
}
