// Web and desktop: a plain file input; the File is sliced a chunk at a time. No Health Connect here.
import type { HealthReader } from '../w5/healthSync.ts'
import { toB64, UPLOAD_MIMES, type UploadSource } from '../w5/upload.ts'

export function pickReport(): Promise<UploadSource | null> {
  return new Promise((resolve) => {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = UPLOAD_MIMES.join(',')
    el.onchange = () => {
      const f = el.files?.[0]
      if (!f) return resolve(null)
      resolve({
        name: f.name, mime: f.type || 'application/octet-stream', size: f.size,
        readB64: async (offset, len) => toB64(new Uint8Array(await f.slice(offset, offset + len).arrayBuffer())),
      })
    }
    el.oncancel = () => resolve(null)
    el.click()
  })
}

export const healthReader: HealthReader = {
  available: false,
  permission: async () => false,
  readDays: async () => [],
}

export const canPhoto = false
