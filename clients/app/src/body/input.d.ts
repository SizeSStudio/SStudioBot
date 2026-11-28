// Metro picks input.native.ts or input.web.ts; this is what tsc sees.
import type { UploadSource } from '../w5/upload.ts'
import type { HealthReader } from '../w5/healthSync.ts'
/** a PDF, photo or screenshot from the system picker; null = cancelled */
export declare function pickReport(): Promise<UploadSource | null>
/** Health Connect (Android only; elsewhere `available` is false) */
export declare const healthReader: HealthReader
/** whether this platform can take a photo here (Android camera) */
export declare const canPhoto: boolean
