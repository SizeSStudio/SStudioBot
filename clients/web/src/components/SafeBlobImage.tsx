// Controlled same-origin memory `blob:` image renderer for right-pane ArtifactInspector (#206).
// Only accepts validated `blob:` URLs (never remote http(s): or arbitrary data: URLs); zero raw HTML sinks.
import { useEffect, useState } from 'react'

export function SafeBlobImage({
  src,
  alt,
  className = 'block max-w-full max-h-[62vh] w-auto h-auto rounded-[var(--r-inset)] object-contain',
}: {
  src: string
  alt: string
  className?: string
}) {
  const [decodeErr, setDecodeErr] = useState<string | null>(null)

  useEffect(() => {
    setDecodeErr(null)
  }, [src])

  if (!src.startsWith('blob:')) {
    return (
      <div
        data-testid="safe-blob-image-rejected"
        className="p-3 rounded-[var(--r-inset)] border border-[var(--status-danger)]/25 bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]"
      >
        图片预览地址未通过同源校验
      </div>
    )
  }

  if (decodeErr) {
    return (
      <div
        data-testid="safe-blob-image-error"
        className="p-3 rounded-[var(--r-inset)] border border-[var(--status-danger)]/25 bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]"
      >
        {decodeErr}
      </div>
    )
  }

  return (
    <div className="p-2 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 flex items-center justify-center overflow-hidden">
      <img
        src={src}
        alt={alt}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setDecodeErr('图片解码失败，可能文件已损坏')}
        className={className}
      />
    </div>
  )
}
