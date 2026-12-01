import { useMemo } from 'react'
import { encodeQrMatrix, qrMatrixToPath } from '../lib/qrMatrix.ts'

export type QrSvgProps = {
  /** URL or text payload to encode into the QR code. */
  value: string
  /** Rendered pixel width/height of the square SVG. Defaults to 180. */
  size?: number
  /** Quiet zone border in QR modules (ISO/IEC 18004 recommends 4). */
  quietZone?: number
  /** Accessible label describing what scanning this QR code does. */
  label?: string
  className?: string
}

/**
 * Pure-TS, zero-network React `<svg>` QR code renderer.
 * Always renders high-contrast dark-on-light modules so mobile scanners read reliably in both Light and Dark themes.
 */
export function QrSvg({
  value,
  size = 180,
  quietZone = 4,
  label = '扫描二维码',
  className = '',
}: QrSvgProps) {
  const encoded = useMemo(() => {
    if (!value) return null
    try {
      const matrix = encodeQrMatrix(value)
      return {
        viewSize: matrix.size + quietZone * 2,
        path: qrMatrixToPath(matrix, quietZone),
        error: null,
      }
    } catch (e) {
      return {
        viewSize: 0,
        path: '',
        error: e instanceof Error ? e.message : '无法生成二维码',
      }
    }
  }, [value, quietZone])

  if (!encoded || encoded.error) {
    return (
      <div
        role="alert"
        style={{ width: size, height: size }}
        className={`flex items-center justify-center rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-center text-xs text-[var(--status-danger)] ${className}`}
      >
        {encoded?.error ?? '无二维码内容'}
      </div>
    )
  }

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${encoded.viewSize} ${encoded.viewSize}`}
      shapeRendering="crispEdges"
      className={`block shrink-0 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-white ${className}`}
    >
      <rect width={encoded.viewSize} height={encoded.viewSize} fill="#ffffff" />
      <path d={encoded.path} fill="#111827" />
    </svg>
  )
}
