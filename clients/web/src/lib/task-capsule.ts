// Pure view-model helpers for Issue #126 (US-22: lightweight chat dispatch & task/Issue status capsules).
// Plain TypeScript so `node --test` runs it directly without DOM/React.
import type { Task } from '../../../../protocol/api/entities.ts'

export type CapsuleStage = 'queued' | 'running' | 'waiting_you' | 'done' | 'failed'

export type CapsuleStageInfo = {
  stage: CapsuleStage
  label: string
  detail: string | null
  pulse: boolean
}

export type TaskLinkKind = 'pr' | 'issue'
export type TaskLinkCi = 'green' | 'red' | 'pending'

export type TaskLink = {
  kind: TaskLinkKind
  url: string
  label: string
  number: number | null
  state: string | null
  ci: TaskLinkCi | null
}

export type TaskSlashParse = { matched: true; goal: string } | { matched: false }

const ENDED_STATUSES = new Set(['done', 'failed', 'cancelled'])

/**
 * Normalize a task into one of 5 intuitive capsule stages:
 * queued | running | waiting_you | done | failed.
 */
export function capsuleStage(
  task: Pick<Task, 'status' | 'needs_you' | 'waiting_approval' | 'quota_until' | 'node' | 'error'>,
  nodeName?: string,
): CapsuleStageInfo {
  if (task.waiting_approval) {
    return {
      stage: 'waiting_you',
      label: '等你点头',
      detail: '等待你确认审批卡或回答问题',
      pulse: false,
    }
  }
  if (task.needs_you || task.status === 'interrupted') {
    return {
      stage: 'waiting_you',
      label: '等你点头',
      detail:
        task.status === 'interrupted'
          ? '执行中断，发一句可在原会话接着来'
          : '较久没有新输出，点开看摘要确认状态',
      pulse: false,
    }
  }
  if (task.status === 'running' || task.status === 'waiting') {
    return {
      stage: 'running',
      label: '运行中',
      detail: null,
      pulse: true,
    }
  }
  if (task.status === 'waiting_node') {
    return {
      stage: 'queued',
      label: '等节点',
      detail: `「${nodeName ?? task.node ?? '节点'}」暂未在线，上线后自动开始`,
      pulse: false,
    }
  }
  if (task.status === 'queued') {
    if (task.quota_until != null) {
      return {
        stage: 'queued',
        label: '等额度',
        detail: '额度恢复后自动继续',
        pulse: false,
      }
    }
    return {
      stage: 'queued',
      label: '排队',
      detail: null,
      pulse: false,
    }
  }
  if (task.status === 'failed') {
    return {
      stage: 'failed',
      label: '失败',
      detail: task.error ?? null,
      pulse: false,
    }
  }
  if (task.status === 'cancelled') {
    return {
      stage: 'done',
      label: '已取消',
      detail: null,
      pulse: false,
    }
  }
  if (task.status === 'done') {
    return {
      stage: 'done',
      label: '已完成',
      detail: null,
      pulse: false,
    }
  }
  return {
    stage: 'queued',
    label: task.status || '排队',
    detail: null,
    pulse: false,
  }
}

/**
 * Format task elapsed duration as compact human text (`18s`, `2m 15s`, `1h 04m`).
 * Returns `null` when the task has not started yet (or ended without an end timestamp).
 */
export function formatTaskDuration(
  task: Pick<Task, 'status' | 'started' | 'ended' | 'ts'>,
  nowMs: number = Date.now(),
): string | null {
  if (task.started == null || !Number.isFinite(task.started)) return null
  const ended = ENDED_STATUSES.has(task.status)
  if (ended && (task.ended == null || !Number.isFinite(task.ended))) return null
  const endRef = ended ? (task.ended as number) : nowMs
  const elapsedMs = Math.max(0, endRef - task.started)
  const totalSec = Math.floor(elapsedMs / 1000)
  if (totalSec < 60) return `${totalSec}s`
  const totalMin = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (totalMin < 60) return `${totalMin}m ${String(sec).padStart(2, '0')}s`
  const hours = Math.floor(totalMin / 60)
  const remMin = totalMin % 60
  return `${hours}h ${String(remMin).padStart(2, '0')}m`
}

/** Validate and normalize an untrusted URL: strictly http: or https: only. */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    const proto = u.protocol.toLowerCase()
    if (proto !== 'https:' && proto !== 'http:') return null
    if (!u.hostname) return null
    return u.href
  } catch {
    return null
  }
}

function normalizeCi(raw: unknown): TaskLinkCi | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim().toLowerCase()
  if (v === 'green' || v === 'success' || v === 'passed') return 'green'
  if (v === 'red' || v === 'failure' || v === 'failed' || v === 'error') return 'red'
  if (v === 'pending' || v === 'running' || v === 'queued') return 'pending'
  return null
}

function parsePrOrIssueFromUrl(url: string): { kind: TaskLinkKind; number: number | null } | null {
  try {
    const u = new URL(url)
    const path = u.pathname
    const prMatch = /\/(?:pull|pulls|-\/merge_requests)\/(\d+)(?:\/|$)/i.exec(path)
    if (prMatch) return { kind: 'pr', number: Number(prMatch[1]) }
    const issueMatch = /\/(?:issues|-\/issues)\/(\d+)(?:\/|$)/i.exec(path)
    if (issueMatch) return { kind: 'issue', number: Number(issueMatch[1]) }
    return null
  } catch {
    return null
  }
}

function dedupeKey(url: string): string {
  try {
    const u = new URL(url)
    return `${u.origin.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return url
  }
}

const URL_IN_TEXT_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`)\]}）】，。；、]+/gi

function stripTrailingPunct(raw: string): string {
  return raw.replace(/[.,;:!?)'"\]}]+$/g, '')
}

function scanTextForTaskLinks(text: string, add: (link: TaskLink) => void) {
  if (!text) return
  for (const match of text.matchAll(URL_IN_TEXT_RE)) {
    const candidate = stripTrailingPunct(match[0] ?? '')
    const safe = safeHttpUrl(candidate)
    if (!safe) continue
    const parsed = parsePrOrIssueFromUrl(safe)
    if (!parsed) continue
    add({
      kind: parsed.kind,
      url: safe,
      number: parsed.number,
      label:
        parsed.kind === 'pr'
          ? parsed.number != null
            ? `PR #${parsed.number}`
            : 'PR'
          : parsed.number != null
            ? `Issue #${parsed.number}`
            : 'Issue',
      state: null,
      ci: null,
    })
  }
}

function collectFromResult(value: unknown, add: (link: TaskLink) => void, depth = 0) {
  if (depth > 3 || value == null) return
  if (typeof value === 'string') {
    scanTextForTaskLinks(value, add)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 12)) collectFromResult(item, add, depth + 1)
    return
  }
  if (typeof value !== 'object') return

  const obj = value as Record<string, unknown>
  const explicitPairs: ReadonlyArray<[string, TaskLinkKind | null]> = [
    ['pr_url', 'pr'],
    ['pull_url', 'pr'],
    ['issue_url', 'issue'],
    ['url', null],
  ]
  for (const [key, forcedKind] of explicitPairs) {
    const safe = safeHttpUrl(obj[key])
    if (!safe) continue
    const parsed = parsePrOrIssueFromUrl(safe)
    const kind = forcedKind ?? parsed?.kind ?? null
    if (!kind) continue
    const num = parsed?.number ?? (typeof obj.number === 'number' && Number.isFinite(obj.number) ? obj.number : null)
    add({
      kind,
      url: safe,
      number: num,
      label:
        kind === 'pr'
          ? num != null
            ? `PR #${num}`
            : 'PR'
          : num != null
            ? `Issue #${num}`
            : 'Issue',
      state: typeof obj.state === 'string' ? obj.state : null,
      ci: normalizeCi(obj.ci),
    })
  }

  for (const [k, v] of Object.entries(obj)) {
    if (k === 'pr_url' || k === 'pull_url' || k === 'issue_url' || k === 'url') continue
    if (typeof v === 'string' || Array.isArray(v) || (v && typeof v === 'object')) {
      collectFromResult(v, add, depth + 1)
    }
  }
}

/**
 * Safely extract deduplicated `http(s)://` PR and Issue links from `task.prs`, `task.result`, and `task.goal`.
 * Rejects `javascript:`, `data:`, `file:`, and any other non-HTTP(S) scheme.
 */
export function extractTaskLinks(task: Pick<Task, 'prs' | 'goal' | 'result'>, maxLinks = 6): TaskLink[] {
  const out: TaskLink[] = []
  const seen = new Set<string>()
  const add = (link: TaskLink) => {
    if (out.length >= maxLinks) return
    const key = dedupeKey(link.url)
    if (seen.has(key)) return
    seen.add(key)
    out.push(link)
  }

  // 1) Structured task.prs first so state & CI metadata win deduplication
  if (Array.isArray(task.prs)) {
    for (const pr of task.prs) {
      const safe = safeHttpUrl(pr?.url)
      if (!safe) continue
      const parsed = parsePrOrIssueFromUrl(safe)
      const num = pr.number ?? parsed?.number ?? null
      add({
        kind: 'pr',
        url: safe,
        number: num,
        label: num != null ? `PR #${num}` : 'PR',
        state: typeof pr.state === 'string' ? pr.state : null,
        ci: normalizeCi(pr.ci),
      })
    }
  }

  // 2) Structured or text links in task.result
  collectFromResult(task.result, add)

  // 3) Links mentioned in task.goal (e.g. GitHub Issue URLs)
  if (typeof task.goal === 'string') {
    scanTextForTaskLinks(task.goal, add)
  }

  return out
}

/** Format CI badge label and tone for compact PR chips. */
export function formatCiBadge(ci: TaskLinkCi | null): { text: string; tone: 'ok' | 'danger' | 'warn' } | null {
  if (ci === 'green') return { text: 'CI:绿', tone: 'ok' }
  if (ci === 'red') return { text: 'CI:红', tone: 'danger' }
  if (ci === 'pending') return { text: 'CI:跑', tone: 'warn' }
  return null
}

/** Render a compact repository display name without long absolute directory prefixes. */
export function shortRepoName(repo: string | null | undefined): string | null {
  if (!repo) return null
  const trimmed = repo.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return null
  if (!trimmed.includes('/') && !trimmed.includes('\\')) return trimmed
  const parts = trimmed.split(/[\\/]/).filter(Boolean)
  if (parts.length === 0) return trimmed
  // Preserve `owner/repo` shorthand when it isn't an absolute filesystem path
  if (!trimmed.startsWith('/') && !/^[a-zA-Z]:/.test(trimmed) && parts.length === 2) {
    return `${parts[0]}/${parts[1]}`
  }
  return parts[parts.length - 1] ?? trimmed
}

/**
 * Natural-language prompt prefix filled into the chat composer when the user triggers `/task`.
 * Keeps the user talking naturally to the main Agent (PD-04) instead of opening a separate dispatch form.
 */
export const TASK_SLASH_PROMPT_PREFIX = '帮我后台派一个任务：'

/**
 * Format `/task` (with optional goal) into a natural-language prompt for the main Agent.
 */
export function formatTaskSlashPrompt(goal: string): string {
  const trimmed = goal.trim()
  return trimmed ? `${TASK_SLASH_PROMPT_PREFIX}${trimmed}` : TASK_SLASH_PROMPT_PREFIX
}

/**
 * Returns true when the only currently online execution host is the local machine (`id === 'local'`).
 * Used to soften infrastructure jargon ("节点" -> "后台任务 / 本机执行器") in single-machine setups.
 */
export function isLocalOnlyNodes(nodes: readonly { id: string; status: string }[]): boolean {
  const online = nodes.filter((n) => n.status === 'online')
  return online.length === 1 && online[0]!.id === 'local'
}

/**
 * Format an execution host name for UI display.
 * Avoids exposing cold raw `local` / node jargon when running in single-local-machine mode.
 */
export function displayExecutorHost(
  nodeId: string | null | undefined,
  nodeName: string | null | undefined,
  localOnly: boolean,
): string | null {
  if (!nodeId && !nodeName) return null
  if (nodeId === 'local') {
    if (localOnly || !nodeName || nodeName.trim().toLowerCase() === 'local') {
      return '本机执行器'
    }
    return nodeName
  }
  return nodeName || nodeId || null
}

/**
 * Detect and parse `/task [optional goal text]` in the chat composer so raw `/task` never leaks to the LLM.
 * Does not match `/tasks` or unrelated commands.
 */
export function parseTaskSlashInput(raw: string): TaskSlashParse {
  const trimmed = raw.trim()
  const m = /^\/task(?:\s+([\s\S]*))?$/i.exec(trimmed)
  if (!m) return { matched: false }
  return { matched: true, goal: (m[1] ?? '').trim() }
}
