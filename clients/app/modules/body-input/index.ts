// The Android body-input module (§读5.2, P6). Kotlin in android/; JS sees only these calls. Health Connect calls are
// made only after the hub's sync switch is on (src/w5/healthSync.ts).
import { requireNativeModule } from 'expo'

export type Picked = { uri: string; name: string; mime: string; size: number }

export interface BodyInputNative {
  /** the system document picker; null = cancelled */
  pickDocument(): Promise<Picked | null>
  /** base64 of bytes [offset, offset + len) of a picked URI (len ≤ 524286) */
  readChunk(uri: string, offset: number, len: number): Promise<string>
  hcAvailable(): Promise<boolean>
  /** already granted (no prompt) */
  hcPermission(): Promise<boolean>
  /** the Health Connect permission screen */
  hcRequestPermission(): Promise<boolean>
  /** daily aggregates, one per local date that has data */
  hcReadDays(from: string, to: string): Promise<{ date: string; metrics: Record<string, number> }[]>
}

export default requireNativeModule<BodyInputNative>('BodyInput')
