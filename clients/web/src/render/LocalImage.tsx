// markdown 里的本机图片（#143）。渲染层唯一的 img 元素：src 只会是 lib/local-image.ts 用主给的字节拼的 `data:`
// 地址，不是 markdown 里的原地址，所以不发网络请求（web/test/render.test.ts 查）。没连上、主不放行、读坏了，
// 都显示占位框和原路径。
import { useEffect, useState } from 'react'
import { conn, useConn } from '../../../app/src/conn/client.ts'
import { LocalImageCache, pullLocalImage, type LocalImageResult } from '../lib/local-image.ts'

const cache = new LocalImageCache()
const load = (path: string) =>
  cache.get(path, () => pullLocalImage(path, { request: (m, p, o) => conn.request(m, p, o) }))

type State = { s: 'loading' } | { s: 'ok'; url: string } | { s: 'error'; error: string }

export function LocalImage({ path, alt }: { path: string; alt: string }) {
  const live = useConn().s === 'live'
  const [state, setState] = useState<State>({ s: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!live) return
    let active = true
    setState({ s: 'loading' })
    void load(path).then((r: LocalImageResult) => {
      if (active) setState(r.ok ? { s: 'ok', url: r.url } : { s: 'error', error: r.error })
    })
    return () => { active = false }
  }, [path, live, attempt])

  if (state.s === 'ok') {
    return (
      <span className="block my-2">
        <img
          src={state.url}
          alt={alt}
          title={path}
          decoding="async"
          draggable={false}
          onError={() => { cache.drop(path); setState({ s: 'error', error: '图片数据坏了，显示不出来' }) }}
          className="max-w-full max-h-[420px] h-auto rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]"
        />
      </span>
    )
  }

  const msg = state.s === 'error' ? state.error : live ? '正在读取本机图片…' : '等连上主再读取本机图片…'
  return (
    <span
      data-testid="local-image-placeholder"
      className="inline-flex flex-col gap-0.5 max-w-full my-1 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-secondary)] align-middle"
    >
      <span className={state.s === 'error' ? 'text-[var(--status-danger)]' : ''}>
        [图片: {alt || '未命名'}] {msg}
        {state.s === 'error' ? (
          <button
            type="button"
            onClick={() => { cache.drop(path); setAttempt((n) => n + 1) }}
            className="ml-1.5 underline underline-offset-2 text-[var(--accent)]"
          >
            重试
          </button>
        ) : null}
      </span>
      <span className="font-mono break-all opacity-80">{path}</span>
    </span>
  )
}
