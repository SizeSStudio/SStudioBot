import { isComposingKey } from '../../../../shared/src/render/ime.ts'

export type SlashCommandLike = {
  name: string
  description: string
  group: string
}

export function filterSlashCommands<T extends SlashCommandLike>(commands: readonly T[], rawQuery: string): T[] {
  const q = rawQuery.replace(/^\/+/, '').trim().toLowerCase()
  if (!q) return [...commands]
  return commands.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.group.toLowerCase().includes(q),
  )
}

/**
 * Pure keyboard event helper for a composer textarea hosting SlashPopover.
 * Returns true if the key event was consumed (Up/Down/Enter/Tab/Escape); skips IME composition.
 */
export function handleSlashKeyDown(
  e: { key: string; preventDefault: () => void; nativeEvent?: KeyboardEvent },
  opts: {
    open: boolean
    filteredCount: number
    focusedIndex: number
    onFocusedIndexChange: (next: number) => void
    onConfirm: (index: number) => void
    onClose: () => void
  },
): boolean {
  if (!opts.open) return false
  if (e.nativeEvent && isComposingKey(e.nativeEvent)) return false
  if (e.key === 'Escape') {
    e.preventDefault()
    opts.onClose()
    return true
  }
  if (opts.filteredCount === 0) return false
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    opts.onFocusedIndexChange((opts.focusedIndex + 1) % opts.filteredCount)
    return true
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    opts.onFocusedIndexChange((opts.focusedIndex - 1 + opts.filteredCount) % opts.filteredCount)
    return true
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault()
    opts.onConfirm(opts.focusedIndex)
    return true
  }
  return false
}
