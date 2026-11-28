// Android: the picker and Health Connect through modules/body-input. Bytes are read a chunk at a time from the content
// URI, so a large PDF never sits in memory whole. 待测（手机）。
import BodyInput from '../../modules/body-input/index.ts'
import type { HealthReader } from '../w5/healthSync.ts'
import type { UploadSource } from '../w5/upload.ts'

export async function pickReport(): Promise<UploadSource | null> {
  const p = await BodyInput.pickDocument()
  if (!p) return null
  return { name: p.name, mime: p.mime, size: p.size, readB64: (offset, len) => BodyInput.readChunk(p.uri, offset, len) }
}

let avail: boolean | null = null
export const healthReader: HealthReader = {
  // HealthSync checks `available` only after the hub said on; the module call itself is cheap and reads no data
  get available() { return avail !== false },
  async permission() {
    avail = await BodyInput.hcAvailable()
    if (!avail) return false
    return (await BodyInput.hcPermission()) || BodyInput.hcRequestPermission()
  },
  readDays: (from, to) => BodyInput.hcReadDays(from, to),
}

export const canPhoto = true
