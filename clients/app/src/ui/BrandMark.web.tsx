// UnTread E3 brand mark (web/Electron inline SVG — zero external image/data URI, CSP-safe).
// Adapts automatically to Visual Spec v1.1 Light (P3 素瓷靛水) and Dark (深色 B 寒山银墨).
import { useUniwind } from 'uniwind'

const ARC_TOP = 'M 59.40 161.52 C 62 96, 110 62, 169.51 62.95 C 172.8 62.6, 173.4 58.1, 170.15 57.22 C 102 44, 49 92, 53.63 162.13 C 54.4 165.4, 58.9 165.1, 59.40 161.52 Z'
const ARC_BOT = 'M 93.04 230.39 C 148 266, 224 246, 244.78 172.15 C 245.2 168.7, 240.3 167.4, 239.11 170.94 C 216 238, 152 250, 96.45 225.70 C 93.2 224.2, 90.4 227.9, 93.04 230.39 Z'
const ARC_RISING = 'M 80.14 209.00 C 122 208, 148 170, 170 130 C 192 92, 218 72, 247.42 60.48 C 252.2 58.4, 250.3 50.8, 244.58 51.52 C 206 62, 176 92, 151.68 129.33 C 130 168, 112 198, 79.86 203.00 C 76.2 203.7, 76.4 208.9, 80.14 209.00 Z'

export function BrandMark({ size = 28 }: { size?: number }) {
  const { theme } = useUniwind()
  const dark = theme === 'dark'
  const bg = dark ? '#121519' : '#F0F2F4'
  const border = dark ? '#26303B' : '#D8DEE3'
  const ring = dark ? '#485968' : '#8E9AA4'
  const rising = dark ? '#E4EBF1' : '#1B4B6B'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 300 300"
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <rect x="2" y="2" width="296" height="296" rx="68" fill={bg} stroke={border} strokeWidth="6" />
      <path d={ARC_TOP} fill={ring} />
      <path d={ARC_BOT} fill={ring} />
      <path d={ARC_RISING} fill={rising} />
    </svg>
  )
}
