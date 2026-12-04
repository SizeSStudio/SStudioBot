// Pure security & classification helpers for Issue #206 right-pane ArtifactInspector.
// Zero React/DOM globals required so `node --test` directly tests MIME allowlists, SVG/HTML rejection,
// blob: ObjectURL revocation lifecycle, and task row artifact extraction.
import type { Input, Item, Task } from '../../../../../protocol/api/entities.ts'
import { htmlRefOf, type HtmlRef } from '../../../../shared/src/html/pull.ts'
import type { TimelineRow } from '../../../../shared/src/store/store.ts'
import { DIFF_MAX, shaOf } from '../../../../shared/src/task/diff.ts'
import type { ArtifactContentKind, ArtifactSelection } from '../../lib/workbench.ts'

export const ARTIFACT_TEXT_MAX = 2 * 1024 * 1024 // 2 MiB text / Markdown / code limit
export const ARTIFACT_IMAGE_MAX = 10 * 1024 * 1024 // 10 MiB safe bitmap image limit
export const ARTIFACT_DIFF_MAX = DIFF_MAX

export type SafeImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export const SAFE_IMAGE_MIMES: ReadonlySet<string> = new Set<SafeImageMime>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

const SAFE_IMAGE_EXT_TO_MIME: Record<string, SafeImageMime> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const CODE_EXT_TO_LANG: Record<string, string> = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.mts': 'ts',
  '.cts': 'ts',
  '.js': 'js',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.cjs': 'js',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.sql': 'sql',
  '.css': 'css',
  '.xml': 'xml',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.ini': 'ini',
  '.toml': 'ini',
  '.dockerfile': 'dockerfile',
}

const CODE_MIME_TO_LANG: Record<string, string> = {
  'application/json': 'json',
  'text/json': 'json',
  'text/yaml': 'yaml',
  'text/x-yaml': 'yaml',
  'application/yaml': 'yaml',
  'application/x-yaml': 'yaml',
  'text/typescript': 'ts',
  'application/typescript': 'ts',
  'text/javascript': 'js',
  'application/javascript': 'js',
  'text/x-python': 'python',
  'text/css': 'css',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/sql': 'sql',
  'text/x-sql': 'sql',
  'text/x-shellscript': 'bash',
}

export type ArtifactClassification =
  | { mode: 'blocked_svg'; reason: string }
  | { mode: 'html_external'; reason: string }
  | { mode: 'image'; safeMime: SafeImageMime }
  | { mode: 'diff' }
  | { mode: 'markdown' }
  | { mode: 'code'; lang: string }
  | { mode: 'text' }
  | { mode: 'unsupported'; reason: string }

export function normalizeMime(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.split(';')[0]!.trim().toLowerCase()
}

export function fileExtOf(name: string): string {
  const clean = name.trim()
  const base = clean.slice(Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\')) + 1)
  if (base.toLowerCase() === 'dockerfile') return '.dockerfile'
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot).toLowerCase() : ''
}

export function isSafeImageMime(rawMime: string | null | undefined): rawMime is SafeImageMime {
  return SAFE_IMAGE_MIMES.has(normalizeMime(rawMime))
}

export function isSvgArtifact(name: string, rawMime?: string | null): boolean {
  const mime = normalizeMime(rawMime)
  if (mime === 'image/svg+xml' || mime.includes('svg')) return true
  const ext = fileExtOf(name)
  return ext === '.svg' || ext === '.svgz'
}

export function isHtmlArtifact(name: string, rawMime?: string | null, contentKind?: ArtifactContentKind): boolean {
  if (contentKind === 'html') return true
  const mime = normalizeMime(rawMime)
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return true
  const ext = fileExtOf(name)
  return ext === '.html' || ext === '.htm' || ext === '.xhtml'
}

/**
 * Classify an artifact strictly into safe rendering modes.
 * HTML and SVG are rejected on BOTH MIME and file extension (never bypassed by spoofing one side).
 */
export function classifyArtifact(input: {
  name: string
  mime?: string | null
  contentKind?: ArtifactContentKind
}): ArtifactClassification {
  const mime = normalizeMime(input.mime)
  const ext = fileExtOf(input.name)

  // 1. HTML is NEVER rendered inside Electron (external browser only via pullAndOpenHtml).
  if (isHtmlArtifact(input.name, mime, input.contentKind)) {
    return {
      mode: 'html_external',
      reason: 'HTML 产物不会在应用内嵌渲染，请通过系统浏览器安全打开。',
    }
  }

  // 2. SVG is explicitly rejected as a potential script carrier.
  if (isSvgArtifact(input.name, mime)) {
    return {
      mode: 'blocked_svg',
      reason: '为防止 SVG 内嵌脚本风险，右栏预览仅支持 PNG / JPEG / WebP / GIF 位图。',
    }
  }

  // 3. Explicit non-image contentKind overrides (after HTML/SVG guardrails).
  if (input.contentKind === 'diff') return { mode: 'diff' }
  if (input.contentKind === 'markdown') return { mode: 'markdown' }
  if (input.contentKind === 'code') {
    const lang = CODE_EXT_TO_LANG[ext] ?? CODE_MIME_TO_LANG[mime] ?? ''
    return { mode: 'code', lang }
  }
  if (input.contentKind === 'text') return { mode: 'text' }

  // 4. Safe bitmap image allowlist (png / jpeg / webp / gif only).
  if (isSafeImageMime(mime)) {
    return { mode: 'image', safeMime: mime }
  }
  if ((!mime || mime === 'application/octet-stream') && SAFE_IMAGE_EXT_TO_MIME[ext]) {
    return { mode: 'image', safeMime: SAFE_IMAGE_EXT_TO_MIME[ext]! }
  }
  if (mime.startsWith('image/') || input.contentKind === 'image') {
    return {
      mode: 'unsupported',
      reason: `图片格式「${mime || ext || '未知'}」不在安全预览白名单内（仅支持 PNG / JPEG / WebP / GIF）。`,
    }
  }

  // 5. Unified diff.
  if (mime === 'text/x-diff' || mime === 'text/x-patch' || ext === '.diff' || ext === '.patch') {
    return { mode: 'diff' }
  }

  // 6. Markdown.
  if (mime === 'text/markdown' || mime === 'text/x-markdown' || ext === '.md' || ext === '.markdown' || ext === '.mdx') {
    return { mode: 'markdown' }
  }

  // 7. Code / structured config.
  const codeLang = CODE_EXT_TO_LANG[ext] ?? CODE_MIME_TO_LANG[mime]
  if (codeLang) {
    return { mode: 'code', lang: codeLang }
  }

  // 8. Plain text / logs / csv.
  if (mime.startsWith('text/') || ext === '.txt' || ext === '.log' || ext === '.csv' || ext === '.conf' || ext === '.env') {
    return { mode: 'text' }
  }

  return {
    mode: 'unsupported',
    reason: `暂不支持在右栏直接预览此格式（${mime || ext || '未知类型'}）。`,
  }
}

export function artifactMaxBytesFor(classification: ArtifactClassification): number {
  if (classification.mode === 'image') return ARTIFACT_IMAGE_MAX
  if (classification.mode === 'diff') return ARTIFACT_DIFF_MAX
  return ARTIFACT_TEXT_MAX
}

export function artifactModeLabel(classification: ArtifactClassification): string {
  switch (classification.mode) {
    case 'markdown':
      return 'Markdown'
    case 'code':
      return classification.lang ? classification.lang.toUpperCase() : '代码'
    case 'text':
      return '纯文本'
    case 'diff':
      return 'Diff'
    case 'image':
      return '图片'
    case 'blocked_svg':
      return '已拦截 SVG'
    case 'html_external':
      return 'HTML 外跳'
    case 'unsupported':
      return '二进制'
  }
}

export type ObjectUrlDeps = {
  createObjectURL: (blob: Blob) => string
  revokeObjectURL: (url: string) => void
}

export type ManagedBlobUrl = {
  url: string
  revoke: () => void
}

/**
 * Create a same-origin `blob:` URL strictly for allowlisted bitmap images, returning an idempotent `revoke()`.
 */
export function createSafeImageBlobUrl(
  bytes: Uint8Array,
  rawMime: string,
  deps: ObjectUrlDeps = {
    createObjectURL: (b) => URL.createObjectURL(b),
    revokeObjectURL: (u) => URL.revokeObjectURL(u),
  },
): { ok: true; handle: ManagedBlobUrl } | { ok: false; error: string } {
  const mime = normalizeMime(rawMime)
  if (!isSafeImageMime(mime)) {
    return { ok: false, error: '仅允许 PNG / JPEG / WebP / GIF 安全位图生成内存预览' }
  }
  if (bytes.byteLength === 0) {
    return { ok: false, error: '图片内容为空' }
  }
  // Copy into a fresh ArrayBuffer-backed Uint8Array so Blob creation is strictly typed and immutable.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy], { type: mime })
  const url = deps.createObjectURL(blob)
  if (!url.startsWith('blob:')) {
    deps.revokeObjectURL(url)
    return { ok: false, error: '生成的预览地址未通过同源校验' }
  }
  let revoked = false
  return {
    ok: true,
    handle: {
      url,
      revoke() {
        if (revoked) return
        revoked = true
        deps.revokeObjectURL(url)
      },
    },
  }
}

export type TaskArtifactEntry =
  | {
      kind: 'preview'
      artifact: ArtifactSelection
      sourceLabel: string
    }
  | {
      kind: 'html'
      id: string
      htmlRef: HtmlRef
      item: Item
    }

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function guessMimeFromName(name: string, fallback = 'text/plain'): string {
  const ext = fileExtOf(name)
  if (ext === '.svg' || ext === '.svgz') return 'image/svg+xml'
  if (ext === '.html' || ext === '.htm' || ext === '.xhtml') return 'text/html'
  if (SAFE_IMAGE_EXT_TO_MIME[ext]) return SAFE_IMAGE_EXT_TO_MIME[ext]!
  if (ext === '.md' || ext === '.markdown' || ext === '.mdx') return 'text/markdown'
  if (ext === '.diff' || ext === '.patch') return 'text/x-diff'
  if (ext === '.json') return 'application/json'
  if (ext === '.yaml' || ext === '.yml') return 'text/yaml'
  if (ext === '.ts' || ext === '.tsx') return 'text/typescript'
  if (ext === '.js' || ext === '.jsx' || ext === '.mjs') return 'text/javascript'
  if (ext === '.py') return 'text/x-python'
  if (ext === '.css') return 'text/css'
  if (ext === '.xml') return 'application/xml'
  if (ext === '.csv') return 'text/csv'
  return fallback
}

function looksLikeJsonPreview(preview: string | undefined): boolean {
  if (!preview) return false
  const t = preview.trimStart()
  return t.startsWith('{') || t.startsWith('[')
}

/**
 * Scan task timeline rows for blob-backed outputs (body refs, diff fragments, attachments, and >16KB `item.blob`).
 * HTML outputs are strictly separated into `{ kind: 'html' }` entries so callers render `HtmlArtifactBar` (external open).
 */
export function extractTaskArtifacts(
  task: Pick<Task, 'id' | 'diff_blob'>,
  rows: readonly TimelineRow[],
): TaskArtifactEntry[] {
  const out: TaskArtifactEntry[] = []
  const seenRefs = new Set<string>()
  const backTo = { kind: 'task' as const, id: task.id }

  const taskDiffSha = shaOf(task.diff_blob?.ref)
  if (taskDiffSha) seenRefs.add(`blob:${taskDiffSha}`)

  const registerBlobCandidate = (
    raw: Record<string, unknown>,
    fallbackId: string,
    fallbackName: string,
    sourceLabel: string,
    ownerItem?: Item,
  ) => {
    const rawRef = typeof raw.blob_ref === 'string' ? raw.blob_ref : typeof raw.ref === 'string' ? raw.ref : null
    const sha = shaOf(rawRef)
    if (!sha) return
    const canonicalRef = `blob:${sha}`
    if (seenRefs.has(canonicalRef)) return

    const name =
      (typeof raw.name === 'string' && raw.name.trim()) ||
      (typeof raw.filename === 'string' && raw.filename.trim()) ||
      (typeof raw.path === 'string' && raw.path.trim()) ||
      fallbackName
    const rawMime = typeof raw.mime === 'string' && raw.mime.trim() ? raw.mime.trim() : ''
    const mime = rawMime || guessMimeFromName(name)
    const size = typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : undefined

    if (isHtmlArtifact(name, mime)) {
      seenRefs.add(canonicalRef)
      const htmlRef: HtmlRef = { sha, name: name.slice(0, 200), size: size ?? 0 }
      const itemForBar: Item =
        ownerItem ??
        ({
          id: fallbackId,
          lane: `task:${task.id}`,
          run_id: '',
          kind: 'notice',
          status: 'done',
          ts: 0,
          ended: null,
          name: 'html',
          call_id: null,
          body: { ref: canonicalRef, name: htmlRef.name, size: htmlRef.size },
          blob: null,
          truncated: false,
          live_key: null,
        } satisfies Item)
      out.push({ kind: 'html', id: `html:${fallbackId}:${sha.slice(0, 8)}`, htmlRef, item: itemForBar })
      return
    }

    seenRefs.add(canonicalRef)
    out.push({
      kind: 'preview',
      sourceLabel,
      artifact: {
        kind: 'artifact',
        id: `${fallbackId}:${sha.slice(0, 8)}`,
        name: name.slice(0, 200),
        mime,
        size,
        blobRef: canonicalRef,
        backTo,
      },
    })
  }

  for (const row of rows) {
    if (row.entity === 'item') {
      const item = row.rec.data as Item
      const htmlRef = htmlRefOf(item.body)
      if (htmlRef) {
        const canonical = `blob:${htmlRef.sha}`
        if (!seenRefs.has(canonical)) {
          seenRefs.add(canonical)
          out.push({ kind: 'html', id: `html:${item.id}`, htmlRef, item })
        }
        continue
      }

      const body = asRecord(item.body)
      if (body) {
        // Per-step diff fragment emitted by hub/src/tasks/engine-events.ts (`body: { item, diff_ref, stat }`).
        const diffSha = shaOf(body.diff_ref)
        if (diffSha) {
          const canonical = `blob:${diffSha}`
          if (!seenRefs.has(canonical)) {
            seenRefs.add(canonical)
            const segName = typeof body.item === 'string' && body.item.trim() ? body.item.trim() : `改动片段 #${item.id}`
            out.push({
              kind: 'preview',
              sourceLabel: '阶段改动',
              artifact: {
                kind: 'artifact',
                id: `item-diff:${item.id}`,
                name: segName.endsWith('.diff') ? segName : `${segName}.diff`,
                mime: 'text/x-diff',
                blobRef: canonical,
                contentKind: 'diff',
                backTo,
              },
            })
          }
        }

        // Direct or nested single-object blob descriptors inside `item.body`.
        registerBlobCandidate(body, `item-body:${item.id}`, `${item.name || '任务产出'} #${item.id}.txt`, '任务产出', item)
        for (const key of ['artifact', 'file', 'image', 'output'] as const) {
          const nested = asRecord(body[key])
          if (nested) {
            registerBlobCandidate(
              nested,
              `item-${key}:${item.id}`,
              `${item.name || key} #${item.id}.txt`,
              '任务产出',
              item,
            )
          }
        }
        // Array of artifact/file/attachment descriptors.
        for (const arrKey of ['artifacts', 'files', 'attachments'] as const) {
          const arr = body[arrKey]
          if (!Array.isArray(arr)) continue
          arr.forEach((entry, idx) => {
            const rec = asRecord(entry)
            if (rec) {
              registerBlobCandidate(
                rec,
                `item-${arrKey}:${item.id}:${idx}`,
                `产出 ${idx + 1}.txt`,
                '任务产出',
                item,
              )
            }
          })
        }
      }

      // Overflow full-body blob (>16 KB) stored by Hub in `item.blob`.
      if (item.blob) {
        const blobSha = shaOf(item.blob.ref)
        if (blobSha) {
          const canonical = `blob:${blobSha}`
          if (!seenRefs.has(canonical)) {
            seenRefs.add(canonical)
            if (item.kind === 'assistant') {
              out.push({
                kind: 'preview',
                sourceLabel: '完整汇报',
                artifact: {
                  kind: 'artifact',
                  id: `item-blob:${item.id}`,
                  name: `完整汇报 #${item.id}.md`,
                  mime: 'text/markdown',
                  size: item.blob.size,
                  blobRef: canonical,
                  contentKind: 'markdown',
                  backTo,
                },
              })
            } else {
              const isJson = looksLikeJsonPreview(item.blob.preview)
              const baseLabel = item.name?.trim() || (item.kind === 'tool' ? '工具输出' : '执行输出')
              out.push({
                kind: 'preview',
                sourceLabel: item.kind === 'tool' ? '工具输出' : '输出记录',
                artifact: {
                  kind: 'artifact',
                  id: `item-blob:${item.id}`,
                  name: `${baseLabel} #${item.id}.${isJson ? 'json' : 'txt'}`,
                  mime: isJson ? 'application/json' : 'text/plain',
                  size: item.blob.size,
                  blobRef: canonical,
                  contentKind: isJson ? 'code' : 'text',
                  backTo,
                },
              })
            }
          }
        }
      }
    } else if (row.entity === 'input') {
      const inp = row.rec.data as Input
      for (let i = 0; i < (inp.attachments?.length ?? 0); i++) {
        const att = inp.attachments![i]!
        if (!att.blob_ref) continue
        registerBlobCandidate(
          { name: att.name, mime: att.mime, size: att.size, blob_ref: att.blob_ref },
          `input-att:${inp.id}:${i}`,
          att.name,
          '任务附件',
        )
      }
    }
  }

  return out
}
