import { useCallback, useEffect, useRef, useState } from 'react'
import { conn, useConn } from '../conn/client.ts'

export type NavTab = 'chat' | 'work' | 'reflect' | 'self' | 'settings'
export type SettingsPane =
  | 'profile'
  | 'appearance'
  | 'shortcuts'
  | 'connectors'
  | 'models'
  | 'jobs'
  | 'memory'
  | 'secrets'
  | 'devices'
  | 'status'
  | 'config'

export type OpenSettingsOpts = { configFile?: string }
export type OpenSettingsHandler = (pane: SettingsPane, opts?: OpenSettingsOpts) => void

export type ArtifactContentKind = 'markdown' | 'code' | 'text' | 'diff' | 'image' | 'html'

export type InspectorEntitySelection =
  | { kind: 'approval'; id: string }
  | { kind: 'matter'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'event'; id: string }
  | { kind: 'crosscheck'; id: string }
  | { kind: 'reading'; id: string }
  | { kind: 'outlook'; id: string }
  | { kind: 'review'; id: string }
  | { kind: 'self_item'; id: string }
  | { kind: 'proposal'; id: string }
  | { kind: 'trace'; id: string }

export type ArtifactSelection = {
  kind: 'artifact'
  id: string
  name: string
  mime: string
  size?: number
  blobRef?: string
  contentKind?: ArtifactContentKind
  inlineText?: string
  backTo?: InspectorEntitySelection
}

export type InspectorSelection = InspectorEntitySelection | ArtifactSelection | null

/** Read a persisted number from localStorage, clamped to [min, max]. */
export function usePersistedWidth(key: string, initial: number, min: number, max: number) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(key)
      const n = raw ? Number(raw) : NaN
      if (Number.isFinite(n)) return Math.min(max, Math.max(min, n))
    } catch { /* ignore */ }
    return initial
  })

  const setClamped = useCallback(
    (next: number) => {
      const clamped = Math.min(max, Math.max(min, Math.round(next)))
      setWidth(clamped)
      try { localStorage.setItem(key, String(clamped)) } catch { /* ignore */ }
    },
    [key, min, max],
  )

  return [width, setClamped, () => setClamped(initial)] as const
}

export function usePersistedBool(key: string, initial: boolean) {
  const [val, setVal] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw === '1') return true
      if (raw === '0') return false
    } catch { /* ignore */ }
    return initial
  })

  const set = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setVal((prev) => {
        const v = typeof next === 'function' ? next(prev) : next
        try { localStorage.setItem(key, v ? '1' : '0') } catch { /* ignore */ }
        return v
      })
    },
    [key],
  )

  return [val, set] as const
}

/** Clean typed GET helper over Noise NK `conn.request`. Re-fetches when connection becomes live or key changes. */
export function useHubGet<T>(
  path: string | null,
  query?: Record<string, string>,
  parse?: (body: unknown) => T,
): { data: T | null; loading: boolean; error: string | null; reload: () => void } {
  const c = useConn()
  // Results are tagged with the resource they came from: after path/query changes, the previous
  // resource's data must not be shown (or saved/acted on) as if it belonged to the new one.
  // Reloads and reconnects keep the same key, so they still refresh in place without a flash.
  const qKey = query ? JSON.stringify(query) : ''
  const resKey = path ? `${path}?${qKey}` : null
  const [result, setResult] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null })
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)
  const parseRef = useRef(parse)
  parseRef.current = parse

  const reload = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    if (!path || c.s !== 'live') {
      setLoading(false)
      return
    }
    const key = resKey
    let active = true
    setLoading(true)
    setResult((r) => (r.key === key ? { ...r, error: null } : { key, data: null, error: null }))
    void conn
      .request('GET', path, query ? { query } : undefined)
      .then((res) => {
        if (!active) return
        if (res.status >= 200 && res.status < 300) {
          try {
            const parsed = parseRef.current ? parseRef.current(res.body) : (res.body as T)
            setResult({ key, data: parsed, error: null })
          } catch (e) {
            setResult((r) => ({ ...r, key, error: e instanceof Error ? e.message : '数据解析失败' }))
          }
        } else {
          const msg = (res.body as { error?: string } | null)?.error
          setResult((r) => ({ ...r, key, error: msg ? `${res.status}: ${msg}` : `请求失败（${res.status}）` }))
        }
      })
      .catch((e) => {
        if (!active) return
        setResult((r) => ({ ...r, key, error: e instanceof Error ? e.message : '连接中断' }))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, qKey, c.s, tick])

  const fresh = result.key !== null && result.key === resKey
  return { data: fresh ? result.data : null, loading, error: fresh ? result.error : null, reload }
}

/** Local YYYY-MM-DD date string shifted by offsetDays (0 = today, -6 = 6 days ago). */
export function localDateStr(offsetDays = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
