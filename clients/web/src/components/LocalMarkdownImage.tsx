// Controlled inline renderer for verified local absolute-path Markdown images (Issue #143).
// Renders only same-origin memory blob: URLs obtained over the paired Noise NK connection; zero remote fetches or HTML injection.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../lib/icons.tsx'
import { localImageCache, type LocalImageRelease } from '../lib/local-image.ts'
import { conn, useConn } from '../lib/runtime.tsx'

export interface LocalMarkdownImageProps {
  localPath: string
  alt: string
  streaming?: boolean
  unsupported?: boolean
}

function fileLabelOf(localPath: string): string {
  const idx = Math.max(localPath.lastIndexOf('/'), localPath.lastIndexOf('\\'))
  return idx >= 0 && idx < localPath.length - 1 ? localPath.slice(idx + 1) : localPath
}

type ViewState =
  | { status: 'loading' }
  | { status: 'ready'; blobUrl: string }
  | { status: 'error'; error: string }

export function LocalMarkdownImage({
  localPath,
  alt,
  streaming = false,
  unsupported = false,
}: LocalMarkdownImageProps) {
  const connState = useConn()
  const [attempt, setAttempt] = useState(0)
  const [renderErr, setRenderErr] = useState<string | null>(null)
  const [state, setState] = useState<ViewState>(() =>
    unsupported
      ? { status: 'error', error: '不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF / SVG）' }
      : { status: 'loading' },
  )
  const prevConnRef = useRef(connState.s)
  const releaseRef = useRef<LocalImageRelease | null>(null)

  // Auto-retry once when connection recovers to live after an error state
  useEffect(() => {
    const prev = prevConnRef.current
    prevConnRef.current = connState.s
    if (!unsupported && !streaming && prev !== 'live' && connState.s === 'live' && state.status === 'error') {
      localImageCache.invalidate(localPath)
      setRenderErr(null)
      setAttempt((n) => n + 1)
    }
  }, [connState.s, localPath, state.status, streaming, unsupported])

  useEffect(() => {
    setRenderErr(null)
    if (unsupported) {
      setState({ status: 'error', error: '不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF / SVG）' })
      return
    }
    if (streaming) {
      setState({ status: 'loading' })
      return
    }

    const controller = new AbortController()
    let alive = true
    setState({ status: 'loading' })

    void localImageCache.acquire(localPath, conn, controller.signal).then((res) => {
      if (!alive) {
        if (res.ok) res.release()
        return
      }
      if (!res.ok) {
        if (!res.aborted) {
          setState({ status: 'error', error: res.error })
        }
        return
      }
      if (!res.objectUrl.startsWith('blob:')) {
        res.release()
        setState({ status: 'error', error: '图片地址校验失败' })
        return
      }
      releaseRef.current?.()
      releaseRef.current = res.release
      setState({ status: 'ready', blobUrl: res.objectUrl })
    })

    return () => {
      alive = false
      controller.abort()
      releaseRef.current?.()
      releaseRef.current = null
    }
  }, [localPath, streaming, unsupported, attempt])

  const retry = () => {
    if (unsupported) return
    localImageCache.invalidate(localPath)
    setRenderErr(null)
    setAttempt((n) => n + 1)
  }

  const label = alt.trim() || fileLabelOf(localPath)

  if (streaming || state.status === 'loading') {
    return (
      <span
        data-testid="local-image-loading"
        className="my-1.5 inline-flex max-w-full items-center gap-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 px-3 py-2 text-xs text-[var(--ink-secondary)]"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]/60 animate-pulse" />
        <span className="shrink-0">{streaming ? '等待图片路径完整…' : '正在读取本地图片…'}</span>
        <span className="truncate font-mono text-[11px] text-[var(--ink-tertiary)]">{fileLabelOf(localPath)}</span>
      </span>
    )
  }

  if (state.status === 'ready' && !renderErr && state.blobUrl.startsWith('blob:')) {
    return (
      <span data-testid="local-image-ready" className="my-1.5 block max-w-full">
        <img
          src={state.blobUrl}
          alt={alt || localPath}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setRenderErr('图片解码失败')}
          className="block max-w-full max-h-[420px] w-auto h-auto rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 object-contain"
        />
        {label ? (
          <span className="mt-1 block truncate text-[11px] text-[var(--ink-tertiary)]">{label}</span>
        ) : null}
      </span>
    )
  }

  const errorText = renderErr ?? (state.status === 'error' ? state.error : '本地图片加载失败')

  return (
    <span
      data-testid="local-image-fallback"
      className="my-1.5 block max-w-full rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 px-3 py-2 text-xs text-[var(--ink-secondary)]"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon name="image" size={14} className="shrink-0 text-[var(--ink-tertiary)]" />
          <span className="font-medium text-[var(--ink-primary)] shrink-0">本地图片无法显示</span>
          <span className="truncate text-[var(--ink-secondary)]">· {errorText}</span>
        </span>
        {!unsupported ? (
          <button
            type="button"
            onClick={retry}
            className="inline-flex shrink-0 items-center gap-1 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <Icon name="refresh" size={11} />
            <span>重试</span>
          </button>
        ) : null}
      </span>
      <code className="mt-1 block font-mono text-[11px] break-all text-[var(--ink-tertiary)]">{localPath}</code>
    </span>
  )
}
