// Metro picks Photo.native.tsx or Photo.web.tsx; this is what tsc sees.
import type { ReactElement } from 'react'
import type { UploadSource } from '../w5/upload.ts'
export declare function Photo(p: { onShot: (s: UploadSource) => void }): ReactElement | null
