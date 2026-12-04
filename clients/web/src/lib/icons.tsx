import { useTheme } from './theme.ts'

export type IconName =
  | 'chat' | 'work' | 'reflect' | 'self' | 'settings'
  | 'sidebar' | 'inspector' | 'search' | 'plus' | 'send' | 'stop'
  | 'copy' | 'check' | 'chevron' | 'chevronDown' | 'close'
  | 'sun' | 'moon' | 'bell' | 'tasks' | 'thread' | 'shield'
  | 'key' | 'server' | 'refresh' | 'external' | 'alert' | 'sparkle'
  | 'arrowDown' | 'sliders' | 'pin' | 'edit' | 'trash'
  | 'plug' | 'cpu' | 'clock' | 'book' | 'play' | 'globe' | 'mail' | 'git' | 'terminal' | 'keyboard' | 'heart'
  | 'paperclip' | 'file' | 'image' | 'feishu'

const PATHS: Record<IconName, string[]> = {
  chat: ['M21 12a8.5 8.5 0 0 1-12.5 7.5L3 21l1.5-5.2A8.5 8.5 0 1 1 21 12Z'],
  work: ['M3 7h18v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z', 'M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
  reflect: ['M12 21a9 9 0 1 0-9-9 9 9 0 0 0 9 9Z', 'M12 7.5V12l3 2'],
  self: ['M12 3a9 9 0 1 0 9 9', 'M8 15.5c2.5-.6 4.2-2.8 5.4-5.2 1.2-2.4 2.9-4 5.1-4.5'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z'],
  sidebar: ['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Z', 'M9 3v18'],
  inspector: ['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Z', 'M15 3v18'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'M20 20l-4.2-4.2'],
  plus: ['M12 5v14', 'M5 12h14'],
  send: ['M12 19V5', 'M6 11l6-6 6 6'],
  stop: ['M7 7h10v10H7z'],
  copy: ['M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z', 'M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1'],
  check: ['M5 13l4 4L19 7'],
  chevron: ['M9 6l6 6-6 6'],
  chevronDown: ['M6 9l6 6 6-6'],
  close: ['M6 6l12 12', 'M18 6l-12 12'],
  sun: ['M12 3v2M12 19v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M3 12h2M19 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z'],
  moon: ['M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z'],
  bell: ['M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9', 'M13.73 21a2 2 0 0 1-3.46 0'],
  tasks: ['M9 11l3 3L22 4', 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'],
  thread: ['M4 6h16', 'M4 12h12', 'M4 18h8'],
  shield: ['M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3Z'],
  key: ['M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8Zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4'],
  server: ['M4 5h16v5H4z', 'M4 14h16v5H4z', 'M8 7.5h.01', 'M8 16.5h.01'],
  refresh: ['M20 11a8 8 0 1 0 2 5.3', 'M20 4v7h-7'],
  external: ['M14 5h5v5', 'M10 14L19 5', 'M19 14v5H5V5h5'],
  alert: ['M12 9v4', 'M12 17h.01', 'M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z'],
  sparkle: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z'],
  arrowDown: ['M12 5v14', 'M6 13l6 6 6-6'],
  sliders: ['M4 7h16', 'M4 17h16', 'M9 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z', 'M19 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z'],
  pin: ['M12 17v5', 'M9 4h6l1 6 3 2v2H5v-2l3-2 1-6Z'],
  edit: ['M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z'],
  trash: ['M3 6h18', 'M8 6V4h8v2', 'M6 6l1 14h10l1-14'],
  plug: ['M12 22v-5', 'M9 8V2', 'M15 8V2', 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8h12Z'],
  cpu: ['M9 9h6v6H9z', 'M4 9h2M4 15h2M18 9h2M18 15h2M9 4v2M15 4v2M9 18v2M15 18v2', 'M6 6h12v12H6z'],
  clock: ['M12 21a9 9 0 1 0-9-9 9 9 0 0 0 9 9Z', 'M12 7v5l3 2'],
  book: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5v-13Z', 'M4 18.5A2.5 2.5 0 0 1 6.5 16H20'],
  play: ['M6 4l14 8-14 8V4Z'],
  globe: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M3.6 9h16.8M3.6 15h16.8', 'M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18'],
  mail: ['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'M22 8l-10 6L2 8'],
  git: ['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M18 9a9 9 0 0 1-9 9'],
  terminal: ['M4 17l6-5-6-5', 'M12 19h8'],
  keyboard: ['M3 6h18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'M7 10h.01M11 10h.01M15 10h.01M19 10h.01M7 14h10'],
  heart: ['M19.5 12.6 12 20l-7.5-7.4a5 5 0 0 1 7.5-6.6 5 5 0 0 1 7.5 6.6Z'],
  paperclip: ['M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48'],
  file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M8.5 8.5a1.5 1.5 0 1 0 0 .01', 'M21 15l-5-5L5 21'],
  feishu: ['M21 5L3.5 11.5l6 2.5L21 5Z', 'M9.5 14l2.5 5.5L21 5'],
}

export function Icon({ name, size = 16, strokeWidth = 1.7, className }: {
  name: IconName; size?: number; strokeWidth?: number; className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      {PATHS[name].map((d, i) => <path key={i} d={d} />)}
    </svg>
  )
}

const E3_TOP = 'M 59.40 161.52 C 62 96, 110 62, 169.51 62.95 C 172.8 62.6, 173.4 58.1, 170.15 57.22 C 102 44, 49 92, 53.63 162.13 C 54.4 165.4, 58.9 165.1, 59.40 161.52 Z'
const E3_BOT = 'M 93.04 230.39 C 148 266, 224 246, 244.78 172.15 C 245.2 168.7, 240.3 167.4, 239.11 170.94 C 216 238, 152 250, 96.45 225.70 C 93.2 224.2, 90.4 227.9, 93.04 230.39 Z'
const E3_RISE = 'M 80.14 209.00 C 122 208, 148 170, 170 130 C 192 92, 218 72, 247.42 60.48 C 252.2 58.4, 250.3 50.8, 244.58 51.52 C 206 62, 176 92, 151.68 129.33 C 130 168, 112 198, 79.86 203.00 C 76.2 203.7, 76.4 208.9, 80.14 209.00 Z'

export function BrandMark({ size = 26 }: { size?: number }) {
  const { resolved } = useTheme()
  const dark = resolved === 'dark'
  return (
    <svg width={size} height={size} viewBox="0 0 300 300" fill="none" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
      <rect x="2" y="2" width="296" height="296" rx="68" fill={dark ? '#121519' : '#F0F2F4'} stroke={dark ? '#26303B' : '#D8DEE3'} strokeWidth="6" />
      <path d={E3_TOP} fill={dark ? '#485968' : '#8E9AA4'} />
      <path d={E3_BOT} fill={dark ? '#485968' : '#8E9AA4'} />
      <path d={E3_RISE} fill={dark ? '#E4EBF1' : '#1B4B6B'} />
    </svg>
  )
}
