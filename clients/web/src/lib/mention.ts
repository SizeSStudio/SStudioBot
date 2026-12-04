// Pure helpers for Issue #206: lightweight `@` mentions in ChatComposer (specialists & active matters).
// Zero React/DOM/editor runtime (no lexical), IME-safe keyboard handling, directly testable via `node --test`.
import type { Matter } from '../../../../protocol/api/entities.ts'
import { isComposingKey } from '../../../shared/src/render/ime.ts'
import type { SpecialistProfile } from './sidebar-topology.ts'

export type MentionTrigger = {
  /** Index of the `@` character in the draft text. */
  start: number
  /** Caret offset (exclusive end of the active `@query` token). */
  end: number
  /** Query text immediately after `@` (guaranteed whitespace-free). */
  query: string
}

export type MentionGroup = 'specialist' | 'matter'

export type MentionTag = {
  text: string
  tone: 'accent' | 'warn' | 'neutral'
}

export type MentionCandidate = {
  id: string
  group: MentionGroup
  groupLabel: '专项幕僚' | '在办主线'
  /** Display name and inserted `@<label> ` text. */
  label: string
  /** Concise single-line secondary description (may be empty). */
  description: string
  /** Compact metadata badges (e.g. `work`, `readonly`, matter posture/status). */
  tags: readonly MentionTag[]
  /** Original specialist id or matter id. */
  refId: string
  readonly?: boolean
  domain?: 'work' | 'personal'
}

const MAX_MENTION_QUERY_LEN = 64
const INACTIVE_MATTER_STATUSES = new Set(['done', 'reviewed', 'dropped', 'merged', 'archived', 'closed'])

const MATTER_STATUS_LABELS: Record<string, string> = {
  open: '刚起',
  active: '进行中',
  closing: '收尾中',
  paused: '先搁着',
}

/**
 * Detect whether the caret sits inside an active `@query` mention token.
 * Rules:
 * - Only activates for collapsed carets (`selectionStart === selectionEnd` when both are provided).
 * - `@` must sit at index 0 or immediately after whitespace (prevents matching embedded email addresses).
 * - Query between `@` and caret cannot contain any whitespace or newline.
 */
export function detectMentionTrigger(
  text: string,
  selectionStart: number,
  selectionEnd?: number,
): MentionTrigger | null {
  if (!Number.isFinite(selectionStart)) return null
  if (selectionEnd !== undefined && selectionEnd !== selectionStart) return null
  const cursor = Math.max(0, Math.min(text.length, Math.floor(selectionStart)))
  if (cursor === 0) return null

  for (let i = cursor - 1; i >= 0; i--) {
    const ch = text[i]!
    if (/\s/.test(ch)) return null
    if (ch === '@') {
      const prev = i > 0 ? text[i - 1]! : ''
      if (i === 0 || /\s/.test(prev)) {
        const query = text.slice(i + 1, cursor)
        if (query.length > MAX_MENTION_QUERY_LEN) return null
        return { start: i, end: cursor, query }
      }
      return null
    }
    if (cursor - i > MAX_MENTION_QUERY_LEN + 1) return null
  }
  return null
}

/** Whether a matter is still active / in-flight (excludes settled, archived, dropped, merged matters). */
export function isActiveMatter(m: Pick<Matter, 'status' | 'merged_into'>): boolean {
  if (m.merged_into != null) return false
  return !INACTIVE_MATTER_STATUSES.has(m.status)
}

function matterRank(m: Matter): number {
  const pausedPenalty = m.status === 'paused' ? 2 : 0
  const childPenalty = m.parent_id != null ? 1 : 0
  return pausedPenalty + childPenalty
}

function buildMatterTags(m: Matter): MentionTag[] {
  const tags: MentionTag[] = []
  if (m.waiting_on === 'me' || m.waiting_on === 'both') {
    tags.push({ text: '等你处理', tone: 'accent' })
  } else {
    const statusLabel = MATTER_STATUS_LABELS[m.status]
    if (statusLabel) {
      tags.push({ text: statusLabel, tone: m.status === 'paused' ? 'warn' : 'neutral' })
    }
  }
  if (m.parent_id != null) {
    tags.push({ text: '子事', tone: 'neutral' })
  }
  return tags
}

/**
 * Aggregate and filter mention candidates across enabled specialists and active matters.
 * Specialists match by Chinese name, id, description, domain, or mode; matters match by title, keys, id, or wait_summary.
 */
export function buildMentionCandidates(opts: {
  specialists: readonly SpecialistProfile[]
  matters: readonly Matter[]
  query: string
  maxPerGroup?: number
}): MentionCandidate[] {
  const q = opts.query.trim().toLowerCase()
  const limit = opts.maxPerGroup ?? (q ? 12 : 8)
  const out: MentionCandidate[] = []

  // 1. Enabled specialists (deduplicated by lowercase id)
  const seenSpec = new Set<string>()
  let specCount = 0
  for (const sp of opts.specialists) {
    if (!sp.enabled) continue
    const idKey = sp.id.trim().toLowerCase()
    const name = sp.name.trim()
    if (!idKey || !name || seenSpec.has(idKey)) continue
    seenSpec.add(idKey)

    const domainTag = sp.domain === 'personal' ? 'personal' : 'work'
    const modeTag = sp.readonly ? 'readonly' : 'writable'
    const haystack = [
      name,
      sp.id,
      sp.description,
      domainTag,
      modeTag,
      sp.readonly ? '只读' : '可写',
      sp.domain === 'personal' ? '私人' : '工作',
    ]
      .join(' ')
      .toLowerCase()

    if (q && !haystack.includes(q)) continue
    out.push({
      id: `specialist:${sp.id}`,
      group: 'specialist',
      groupLabel: '专项幕僚',
      label: name,
      description: sp.description.trim(),
      tags: [
        { text: domainTag, tone: 'neutral' },
        { text: modeTag, tone: sp.readonly ? 'neutral' : 'warn' },
      ],
      refId: sp.id,
      readonly: sp.readonly,
      domain: sp.domain,
    })
    specCount += 1
    if (specCount >= limit) break
  }

  // 2. Active matters (mainlines prioritized, then most recently active)
  const activeMatters = opts.matters
    .filter((m) => isActiveMatter(m))
    .sort((a, b) => {
      const ra = matterRank(a)
      const rb = matterRank(b)
      if (ra !== rb) return ra - rb
      const ta = a.last_activity_at ?? a.opened_at ?? 0
      const tb = b.last_activity_at ?? b.opened_at ?? 0
      if (tb !== ta) return tb - ta
      return a.id.localeCompare(b.id)
    })

  let matterCount = 0
  for (const m of activeMatters) {
    const title = m.title?.trim() || `事项 #${m.id}`
    const keysPreview = m.keys.filter((k) => k.trim()).slice(0, 3).join(' · ')
    const desc = m.wait_summary?.trim() || keysPreview || m.close_condition?.trim() || ''
    const haystack = [title, m.id, ...m.keys, m.wait_summary ?? '', m.close_condition ?? ''].join(' ').toLowerCase()

    if (q && !haystack.includes(q)) continue
    out.push({
      id: `matter:${m.id}`,
      group: 'matter',
      groupLabel: '在办主线',
      label: title,
      description: desc,
      tags: buildMatterTags(m),
      refId: m.id,
      domain: m.domain === 'personal' ? 'personal' : 'work',
    })
    matterCount += 1
    if (matterCount >= limit) break
  }

  return out
}

/**
 * Replace the active `@query` span with `@<label> ` and return the updated draft + caret offset.
 * Avoids doubling whitespace if a space already follows `trigger.end`.
 */
export function applyMentionSelection(
  text: string,
  trigger: MentionTrigger,
  candidate: Pick<MentionCandidate, 'label'>,
): { text: string; cursor: number } {
  const cleanLabel = candidate.label.replace(/\s+/g, ' ').trim()
  const before = text.slice(0, trigger.start)
  const after = text.slice(trigger.end)
  const hasFollowingSpace = after.length > 0 && after[0] === ' '
  const insertion = `@${cleanLabel}${hasFollowingSpace ? '' : ' '}`
  const nextText = `${before}${insertion}${after}`
  const cursor = before.length + `@${cleanLabel} `.length
  return { text: nextText, cursor }
}

/**
 * Pure keyboard navigation helper for the `@` mention popover.
 * Strictly skips events while Chinese/CJK IME composition is active (both explicit `isComposing` state
 * from compositionstart/end and `isComposingKey(nativeEvent)`).
 */
export function handleMentionKeyDown(
  e: { key: string; preventDefault: () => void; nativeEvent?: KeyboardEvent },
  opts: {
    open: boolean
    isComposing?: boolean
    filteredCount: number
    focusedIndex: number
    onFocusedIndexChange: (next: number) => void
    onConfirm: (index: number) => void
    onClose: () => void
  },
): boolean {
  if (!opts.open) return false
  if (opts.isComposing) return false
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
