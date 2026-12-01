// Native Android fallback glyphs (avoids adding react-native-svg to Android build).
import { Text } from 'react-native'
import type { IconName } from './Icon.d.ts'

const GLYPHS: Record<IconName, string> = {
  chat: '◉',
  bell: '◈',
  tasks: '☑',
  ban: '▪',
  du: '◫',
  can: '⇄',
  jue: '☀',
  gai: '↻',
  self: '⚙',
  plus: '+',
  send: '↑',
  stop: '■',
  server: '▣',
  key: '⚷',
  chevron: '›',
  back: '‹',
  refresh: '↻',
  sun: '☀',
  sparkle: '✦',
  check: '✓',
  alert: '!',
  download: '↓',
  thread: '≡',
  shield: '❖',
  search: '⌕',
}

export function Icon({ name, size = 16, color }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Text style={{ fontSize: size * 0.9, lineHeight: size * 1.1, color }} className={color ? undefined : 'text-foreground'}>
      {GLYPHS[name] ?? '•'}
    </Text>
  )
}
