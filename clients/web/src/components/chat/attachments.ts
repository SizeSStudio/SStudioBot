import type { MessageAttachmentReq } from '../../../../../protocol/api/write.ts'

export type DraftAttachment = MessageAttachmentReq & {
  id: string
  size: number
  /** Validated `data:image/...` preview URL only for local user-picked images. */
  previewDataUrl?: string
}

export const MAX_ATTACHMENTS = 4
export const MAX_TOTAL_ATTACHMENT_BYTES = 512 * 1024
const IMAGE_COMPRESS_THRESHOLD = 340 * 1024

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.py': 'text/plain',
  '.sh': 'text/plain',
  '.pdf': 'application/pdf',
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function inferAttachmentMime(file: File): string | null {
  const raw = (file.type || '').toLowerCase().split(';')[0]!.trim()
  if (raw && (IMAGE_MIMES.has(raw) || raw.startsWith('text/') || raw === 'application/json' || raw === 'application/pdf' || raw === 'application/xml' || raw.includes('yaml'))) {
    return raw
  }
  const dot = file.name.lastIndexOf('.')
  if (dot >= 0) {
    const ext = file.name.slice(dot).toLowerCase()
    if (EXT_MIME[ext]) return EXT_MIME[ext]!
  }
  return null
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('无法读取本地文件'))
    reader.readAsDataURL(blob)
  })
}

function dataUrlToBase64(url: string): { b64: string; bytes: number } {
  const idx = url.indexOf(',')
  const b64 = idx >= 0 ? url.slice(idx + 1) : ''
  const bytes = Math.floor((b64.replace(/=+$/, '').length * 3) / 4)
  return { b64, bytes }
}

/** Downscale large Retina screenshots via offscreen canvas so they fit comfortably in the 512 KB encrypted frame cap. */
async function compressImageDataUrl(dataUrl: string): Promise<{ mime: string; dataUrl: string; b64: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const maxDim = 1600
      let w = img.naturalWidth || img.width
      let h = img.naturalHeight || img.height
      if (w > maxDim || h > maxDim) {
        const scale = maxDim / Math.max(w, h)
        w = Math.max(1, Math.round(w * scale))
        h = Math.max(1, Math.round(h * scale))
      }
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('无法压缩图片'))
        return
      }
      ctx.drawImage(img, 0, 0, w, h)
      for (const quality of [0.84, 0.72, 0.58]) {
        const outUrl = canvas.toDataURL('image/jpeg', quality)
        const { b64, bytes } = dataUrlToBase64(outUrl)
        if (bytes <= IMAGE_COMPRESS_THRESHOLD || quality === 0.58) {
          resolve({ mime: 'image/jpeg', dataUrl: outUrl, b64, bytes })
          return
        }
      }
    }
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = dataUrl
  })
}

export async function prepareDraftAttachments(
  files: File[],
  existing: readonly DraftAttachment[],
): Promise<{ added: DraftAttachment[]; error: string | null }> {
  const added: DraftAttachment[] = []
  let totalBytes = existing.reduce((sum, a) => sum + a.size, 0)
  let count = existing.length

  for (const file of files) {
    if (count >= MAX_ATTACHMENTS) {
      return { added, error: `单条消息最多附加 ${MAX_ATTACHMENTS} 个文件` }
    }
    const mime = inferAttachmentMime(file)
    if (!mime) {
      return { added, error: `暂不支持「${file.name}」（支持常见图片、Markdown、文本、代码、JSON、CSV 与 PDF）` }
    }
    let dataUrl = await readAsDataUrl(file)
    let { b64, bytes } = dataUrlToBase64(dataUrl)
    let finalMime = mime
    let finalName = file.name || `paste-${Date.now().toString(36)}.png`

    if (IMAGE_MIMES.has(mime) && bytes > IMAGE_COMPRESS_THRESHOLD && mime !== 'image/gif') {
      try {
        const compressed = await compressImageDataUrl(dataUrl)
        if (compressed.bytes < bytes) {
          finalMime = compressed.mime
          dataUrl = compressed.dataUrl
          b64 = compressed.b64
          bytes = compressed.bytes
          finalName = finalName.replace(/\.(png|webp)$/i, '.jpg')
        }
      } catch { /* fall back to original if canvas unavailable */ }
    }

    if (bytes === 0) {
      return { added, error: `文件「${finalName}」内容为空` }
    }
    if (totalBytes + bytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      return {
        added,
        error: `附件总大小超过 ${Math.round(MAX_TOTAL_ATTACHMENT_BYTES / 1024)} KB 上限（当前已选 ${fmtBytes(totalBytes)}）`,
      }
    }
    totalBytes += bytes
    count++
    added.push({
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: finalName,
      mime: finalMime,
      data_b64: b64,
      size: bytes,
      ...(IMAGE_MIMES.has(finalMime) && /^data:image\/(?:png|jpeg|webp|gif);base64,/.test(dataUrl)
        ? { previewDataUrl: dataUrl }
        : {}),
    })
  }

  return { added, error: null }
}
