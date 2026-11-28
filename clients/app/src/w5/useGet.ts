// A W5 read for a screen: GET once connected, again on reload() or when the key changes; the last good answer stays
// on screen while a new one is out. Memory only, like the store.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import { conn, useConn } from '../conn/client.ts'
import { getParsed } from './fetch.ts'

export type Get<T> = { data: T | null; error: string | null; loading: boolean; reload: () => void }

export function useGet<S extends z.ZodType>(
  path: string | null, schema: S, query?: Record<string, string | number | undefined | null>,
  onData?: (d: z.infer<S>) => void,
): Get<z.infer<S>> {
  const live = useConn().s === 'live'
  const [data, setData] = useState<z.infer<S> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [n, setN] = useState(0)
  const cb = useRef(onData)
  cb.current = onData
  const key = `${path ?? ''}?${JSON.stringify(query ?? {})}`
  useEffect(() => {
    if (!path || !live) return
    let gone = false
    setLoading(true)
    void getParsed(conn, path, schema, query).then((r) => {
      if (gone) return
      setLoading(false)
      if (r.ok) { setData(r.data); setError(null); cb.current?.(r.data) } else setError(r.error)
    })
    return () => { gone = true }
    // schema and query are part of `key`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, live, n])
  const reload = useCallback(() => setN((x) => x + 1), [])
  return { data, error: path && !live && !data ? '连上主之后显示' : error, loading, reload }
}
