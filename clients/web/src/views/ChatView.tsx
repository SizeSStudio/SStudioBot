import { useEffect, useMemo, useRef, useState } from 'react'
import type { z } from 'zod'
import type { FormPayload } from '../../../../protocol/api/config-form.ts'
import type { Approval, Input, Item, Task, Thread } from '../../../../protocol/api/entities.ts'
import type { ModelsRes } from '../../../../protocol/api/itself.ts'
import type { MorningRes } from '../../../../protocol/api/ledgers.ts'
import { ThreadItemsRes } from '../../../../protocol/api/read.ts'
import {
  bridge,
  type LocalHubProgressStep,
  type LocalHubState,
  type SavedModelProfileSummary,
} from '../../../app/src/bridge.ts'
import { actions, conn, defaultName, pair, store, useConn, useHubMeta, usePairing } from '../../../app/src/conn/client.ts'
import { htmlRefOf, pullAndOpenHtml } from '../../../app/src/html/pull.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { parseMarkdown, StreamingMarkdown } from '../../../app/src/render/md.ts'
import { useEntity, useList, useTimeline } from '../../../app/src/store/hooks.ts'
import inkDark from '../assets/ink-hero-dark.jpg'
import inkLight from '../assets/ink-hero-light.jpg'
import { ApprovalCard } from '../components/ApprovalCard.tsx'
import { CompactDispatchBar } from '../components/CompactDispatchBar.tsx'
import { TaskStatusCapsule } from '../components/TaskStatusCapsule.tsx'
import { MorningNoticeCard } from '../components/chat/MorningNoticeCard.tsx'
import { SetupBanner, type SetupIssueKind } from '../components/chat/SetupBanner.tsx'
import {
  DEFAULT_SLASH_COMMANDS,
  filterSlashCommands,
  handleSlashKeyDown,
  SlashPopover,
  type SlashCommand,
} from '../components/chat/SlashPopover.tsx'
import {
  DEFAULT_TIER_META,
  TierSwitcher,
  type ChatTier,
  type TierOption,
} from '../components/chat/TierSwitcher.tsx'
import { ToolActionsGroup } from '../components/chat/ToolActionsGroup.tsx'
import { fmtBytes, prepareDraftAttachments, type DraftAttachment } from '../components/chat/attachments.ts'
import {
  compareActiveApprovals,
  isInFlightDelivery,
  isRetainedApproval,
  useDismissedDeliveries,
} from '../lib/approvals.ts'
import { BrandMark, Icon } from '../lib/icons.tsx'
import { usePrefs } from '../lib/prefs.ts'
import { fmtTime, RefusalBanner, useTarget, useViewing } from '../lib/runtime.tsx'
import { parseTaskSlashInput } from '../lib/task-capsule.ts'
import { useTheme } from '../lib/theme.ts'
import { useHubGet, type InspectorSelection, type SettingsPane } from '../lib/workbench.ts'
import { Markdown } from '../render/Markdown.tsx'

type ModelsData = z.infer<typeof ModelsRes>

/** Module-level per-thread draft store so switching threads never leaks or loses unsent input. */
const draftByThread = new Map<string, string>()

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1600)
        })
      }}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--r-micro)] text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
    >
      <Icon name={copied ? 'check' : 'copy'} size={12} className={copied ? 'text-[var(--status-ok)]' : ''} />
      <span className={copied ? 'text-[var(--status-ok)]' : ''}>{copied ? '已复制' : label}</span>
    </button>
  )
}

const LOCAL_HUB_STEPS: { id: LocalHubProgressStep; label: string }[] = [
  { id: 'init', label: '初始化本机数据' },
  { id: 'relay', label: '启动本地加密中继' },
  { id: 'hub', label: '启动本地主节点' },
  { id: 'pair', label: '生成一次性配对凭证' },
  { id: 'connecting', label: '建立 Noise NK 连接' },
]

function UnpairedWelcome({
  incomingLink,
  onOpenVpsSetup,
}: {
  incomingLink: string | null
  onOpenVpsSetup: () => void
}) {
  const { resolved } = useTheme()
  const c = useConn()
  const localHub = bridge?.localHub
  const [localStatus, setLocalStatus] = useState<LocalHubState | null>(null)
  const [localBusy, setLocalBusy] = useState(false)
  const [localStep, setLocalStep] = useState<LocalHubProgressStep | null>(null)
  const [localErr, setLocalErr] = useState<string | null>(null)

  const [secondaryTab, setSecondaryTab] = useState<'none' | 'pair' | 'vps'>(() =>
    incomingLink || !localHub ? 'pair' : 'none',
  )
  const [code, setCode] = useState(incomingLink ?? '')
  const [name, setName] = useState(() => defaultName())
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (incomingLink) {
      setCode(incomingLink)
      setSecondaryTab('pair')
    }
  }, [incomingLink])

  useEffect(() => {
    if (!localHub) return
    void localHub.status().then(setLocalStatus).catch(() => {})
    const offStatus = localHub.onStatus((st) => setLocalStatus(st))
    const offProgress = localHub.onProgress((step) => setLocalStep(step))
    return () => {
      offStatus()
      offProgress()
    }
  }, [localHub])

  const startLocal = async () => {
    if (!localHub || localBusy) return
    setLocalBusy(true)
    setLocalErr(null)
    setLocalStep('init')
    const r = await localHub.startAndPair()
    if (!r.ok) {
      setLocalBusy(false)
      setLocalErr(r.error)
      return
    }
    setLocalStep('connecting')
    window.setTimeout(() => setLocalBusy(false), 1800)
  }

  const submit = async () => {
    const trimmed = code.trim()
    if (!trimmed) return
    setSubmitting(true)
    setErr(null)
    const r = await pair(trimmed, name)
    setSubmitting(false)
    if (!r.ok) setErr(r.error)
  }

  const activeLocalIdx = localStep ? LOCAL_HUB_STEPS.findIndex((s) => s.id === localStep) : -1
  const showLocalError = localErr || (localStatus?.state === 'error' ? localStatus.error ?? '本机主节点启动异常' : null)

  return (
    <div className="h-full overflow-y-auto flex items-center justify-center p-6">
      <div className="w-full max-w-[560px] ut-card overflow-hidden">
        {/* Ink-wash Hero Strip */}
        <div className="relative h-[132px] overflow-hidden border-b border-[var(--border-subtle)] flex items-end p-5">
          <img
            src={resolved === 'dark' ? inkDark : inkLight}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover opacity-55 select-none pointer-events-none"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                resolved === 'dark'
                  ? 'linear-gradient(180deg, rgba(16,20,25,0.25) 0%, rgba(22,27,33,0.94) 100%)'
                  : 'linear-gradient(180deg, rgba(244,246,248,0.2) 0%, rgba(255,255,255,0.96) 100%)',
            }}
          />
          <div className="relative z-10 flex items-center gap-3.5">
            <BrandMark size={40} />
            <div>
              <h1 className="text-[19px] font-semibold tracking-tight text-[var(--ink-primary)]">UnTread 桌面工作台</h1>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                看见旧辙，走一条新路 · Noise NK 端到端加密直连你的主节点
              </p>
            </div>
          </div>
        </div>

        <div className="p-5 flex flex-col gap-4">
          {/* Primary Out-of-the-Box Local Hub Card (Desktop) */}
          {localHub ? (
            <div
              data-testid="welcome-local-card"
              className="rounded-[var(--r-card)] border border-[var(--accent)]/30 bg-[var(--accent-soft)]/35 p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">在本机直接开始</h2>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/25">
                      开箱即用 · 免服务器
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed mt-1.5">
                    直接在这台电脑上启动本地主节点与 SQLite，填 1 把模型 Key 就能开聊；以后需要 7×24 夜间整理、手机远程或接飞书时，再把全部对话与记忆一键迁到 VPS。
                  </p>
                </div>
              </div>

              {localBusy || localStep ? (
                <div
                  data-testid="local-hub-progress"
                  className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-medium text-[var(--ink-primary)]">
                      {activeLocalIdx >= 0 ? LOCAL_HUB_STEPS[activeLocalIdx]?.label : '正在准备本机环境…'}
                    </span>
                    <span className="ut-num text-[var(--ink-tertiary)]">
                      {Math.max(1, activeLocalIdx + 1)} / {LOCAL_HUB_STEPS.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5">
                    {LOCAL_HUB_STEPS.map((st, idx) => {
                      const done = activeLocalIdx >= 0 && idx < activeLocalIdx
                      const current = idx === activeLocalIdx
                      return (
                        <div
                          key={st.id}
                          className={[
                            'px-2 py-1 rounded-[var(--r-micro)] text-[10.5px] border truncate text-center transition-colors',
                            current
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)] font-medium'
                              : done
                                ? 'bg-[var(--status-ok-bg)] border-transparent text-[var(--status-ok)]'
                                : 'bg-[var(--bg-subtle)] border-transparent text-[var(--ink-tertiary)]',
                          ].join(' ')}
                          title={st.label}
                        >
                          {st.label}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {showLocalError ? (
                <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 flex items-center justify-between gap-2 text-xs text-[var(--status-danger)]">
                  <span className="break-words">{showLocalError}</span>
                  <button
                    type="button"
                    onClick={() => void startLocal()}
                    className="ut-btn-sec px-2.5 py-1 text-[11px] shrink-0"
                  >
                    重试
                  </button>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-3 pt-0.5">
                <span className="text-[11px] text-[var(--ink-tertiary)]">
                  {localStatus?.hasExistingData
                    ? '检测到本机已有 UnTread 数据，可直接恢复会话与记忆'
                    : '仅监听 127.0.0.1 回环，全程端到端 Noise NK 加密'}
                </span>
                <button
                  type="button"
                  data-testid="start-local-hub"
                  disabled={localBusy || localStatus?.state === 'starting'}
                  onClick={() => void startLocal()}
                  className="ut-btn-primary px-4 py-2 text-xs font-medium shrink-0 inline-flex items-center gap-1.5"
                >
                  <Icon name="play" size={12} />
                  <span>
                    {localBusy || localStatus?.state === 'starting'
                      ? '正在启动本机主节点…'
                      : localStatus?.hasExistingData
                        ? '继续使用本机主节点'
                        : '立即在本机开始'}
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {/* Secondary Entry: Existing Remote Hub / Pair Code / VPS Setup */}
          <div className={localHub ? 'pt-1 border-t border-[var(--border-subtle)] flex flex-col gap-3' : 'flex flex-col gap-3.5'}>
            {localHub ? (
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-[var(--ink-secondary)]">已有常驻主节点？</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="welcome-tab-pair"
                    onClick={() => setSecondaryTab((t) => (t === 'pair' ? 'none' : 'pair'))}
                    className={[
                      'px-2.5 py-1 rounded-[var(--r-inset)] text-xs transition-colors border',
                      secondaryTab === 'pair'
                        ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink-primary)] font-medium'
                        : 'bg-transparent border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]',
                    ].join(' ')}
                  >
                    粘贴配对码
                  </button>
                  <button
                    type="button"
                    data-testid="welcome-tab-vps"
                    onClick={() => setSecondaryTab((t) => (t === 'vps' ? 'none' : 'vps'))}
                    className={[
                      'px-2.5 py-1 rounded-[var(--r-inset)] text-xs transition-colors border',
                      secondaryTab === 'vps'
                        ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink-primary)] font-medium'
                        : 'bg-transparent border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]',
                    ].join(' ')}
                  >
                    连接或部署 VPS
                  </button>
                </div>
              </div>
            ) : null}

            {secondaryTab === 'pair' ? (
              <div className="flex flex-col gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1.5">
                    配对码或配对链接
                  </label>
                  <textarea
                    data-testid="pair-code-input"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    rows={3}
                    placeholder="粘贴 untread://pair#v1.… 或 v1.… 配对码"
                    className="w-full px-3 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 font-mono text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none focus:border-[var(--accent)] resize-none"
                  />
                </div>

                <div className="flex items-end gap-2.5">
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-[var(--ink-secondary)] mb-1">这台设备的名字</label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) void submit()
                      }}
                      className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="pair-submit"
                    disabled={submitting || !code.trim()}
                    onClick={() => void submit()}
                    className="ut-btn-primary px-4 py-2 text-xs font-medium shrink-0"
                  >
                    {submitting || c.s === 'handshake' ? '正在配对…' : '立即配对'}
                  </button>
                </div>

                {err || c.s === 'pair_failed' ? (
                  <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger)]/8 border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
                    {err || (c.s === 'pair_failed' ? c.why : '')}
                  </div>
                ) : null}

                {!localHub && bridge?.bootstrap ? (
                  <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                    <div className="text-xs text-[var(--ink-secondary)]">
                      还没有主节点？可以用 SSH 向导一键在云服务器上部署或接管
                    </div>
                    <button type="button" onClick={onOpenVpsSetup} className="ut-btn-ghost px-3 py-1.5 text-xs shrink-0">
                      VPS SSH 向导
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {secondaryTab === 'vps' ? (
              <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--ink-primary)]">连接已有 Linux VPS 或从零部署常驻主节点</div>
                  <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
                    通过本机 SSH 别名自动预检环境、拉起回环隧道并接管服务器，也可稍后将本机数据一键迁上云端。
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="welcome-open-vps-setup"
                  onClick={onOpenVpsSetup}
                  className="ut-btn-sec px-3 py-1.5 text-xs shrink-0"
                >
                  打开主节点设置
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

function HtmlArtifactBar({ item }: { item: Item }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const htmlRef = useMemo(() => htmlRefOf(item.body), [item.body])
  if (!htmlRef) return null

  const openHtml = async () => {
    setBusy(true)
    setErr(null)
    const r = await pullAndOpenHtml(htmlRef, {
      request: (m, p, o) => conn.request(m, p, o),
      open: bridge?.html?.open,
    })
    setBusy(false)
    if (!r.ok) setErr(r.error)
  }

  return (
    <div className="my-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--accent-soft)]/50 overflow-hidden">
      <div className="px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <Icon name="external" size={13} className="text-[var(--accent)]" />
          <span className="truncate font-medium text-[var(--ink-primary)]">{htmlRef.name}</span>
        </div>
        <button type="button" disabled={busy} onClick={() => void openHtml()} className="ut-btn-primary px-2.5 py-1 text-[11px] shrink-0">
          {busy ? '校验中…' : '在浏览器打开'}
        </button>
      </div>
      {err ? <div className="px-3 pb-1.5 text-[11px] text-[var(--status-danger)]">{err}</div> : null}
    </div>
  )
}

function AssistantMessage({ item }: { item: Item }) {
  const rawText = useMemo(() => {
    const b = item.body as { text?: unknown; preview?: unknown } | null
    if (typeof b?.text === 'string') return b.text
    if (typeof b?.preview === 'string') return b.preview
    return ''
  }, [item.body])
  const tree = useMemo(() => parseMarkdown(rawText), [rawText])

  return (
    <article data-testid={`msg-assistant-${item.id}`} className="group py-2.5">
      <div className="min-w-0 leading-[1.7]">
        <Markdown tree={tree} />
      </div>
      <div className="mt-1.5 flex items-center gap-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        <CopyButton text={rawText} />
        <span className="text-[11px] text-[var(--ink-tertiary)] ut-num">{fmtTime(item.ts)}</span>
      </div>
    </article>
  )
}

function LiveStreamBubble({ text }: { text: string }) {
  const parserRef = useRef<StreamingMarkdown | null>(null)
  if (!parserRef.current) parserRef.current = new StreamingMarkdown()
  const tree = useMemo(() => parserRef.current!.update(text), [text])

  return (
    <article data-testid="live-stream" className="py-2.5">
      <div className="min-w-0 leading-[1.7]">
        <Markdown tree={tree} />
      </div>
      <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)]">
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
        <span>生成中…</span>
      </div>
    </article>
  )
}

function UserMessage({ input }: { input: Input }) {
  const text = input.text ?? ''
  const attachments = input.attachments ?? []
  const isOptimistic = input.id.startsWith('op:')
  const canWithdraw = !isOptimistic && input.status === 'received'

  return (
    <div data-testid={`msg-user-${input.id}`} className="group flex flex-col items-end my-2.5">
      {attachments.length > 0 ? (
        <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 max-w-[78%]">
          {attachments.map((att, idx) => (
            <span
              key={`${att.name}-${idx}`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11.5px] text-[var(--ink-secondary)] shadow-[var(--shadow-sm)]"
            >
              <Icon name={att.mime.startsWith('image/') ? 'image' : 'file'} size={12} className="text-[var(--accent)]" />
              <span className="truncate max-w-[180px] text-[var(--ink-primary)]">{att.name}</span>
              <span className="text-[10.5px] text-[var(--ink-tertiary)] ut-num">{fmtBytes(att.size)}</span>
            </span>
          ))}
        </div>
      ) : null}
      <div
        style={{
          background: 'var(--user-bubble-bg)',
          color: 'var(--user-bubble-ink)',
          borderColor: 'var(--user-bubble-border)',
        }}
        className="max-w-[78%] px-4 py-2.5 rounded-[var(--r-card)] border text-[14.5px] leading-[1.6] whitespace-pre-wrap break-words select-text shadow-[var(--shadow-sm)]"
      >
        {text}
      </div>
      <div className="mt-1 flex items-center gap-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        {canWithdraw ? (
          <button
            type="button"
            onClick={() => void actions.withdrawInput(input.id)}
            className="text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--status-danger)]"
          >
            撤回排队
          </button>
        ) : null}
        <CopyButton text={text} />
        <span className="text-[11px] text-[var(--ink-tertiary)] ut-num">
          {isOptimistic ? '发送中…' : fmtTime(input.ts)}
        </span>
      </div>
    </div>
  )
}

const STARTERS = [
  '帮我整理今天最要紧的待办和等你点头的事项',
  '把这周我关心的几件事串成一条主线看看',
  '看看最近我身上反复出现的习气或耗神点',
]

export function ChatView({
  threadId,
  incomingPairLink,
  onSelect,
  onOpenSettings,
}: {
  threadId: string | null
  incomingPairLink: string | null
  onSelect: (sel: InspectorSelection) => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  const pairing = usePairing()
  const connState = useConn()
  const hubMeta = useHubMeta()
  const prefs = usePrefs()
  const thread = useEntity(store, 'thread', threadId ?? undefined)?.data
  const ease = useEntity(store, 'ease', 'ease')?.data
  const easeOn = ease?.on === true
  const { rows, live } = useTimeline(store, thread?.lane)
  const laneRuns = useList(store, 'run', (r) => r.data.lane === thread?.lane)
  const nodes = useList(store, 'node')
  const matters = useList(store, 'matter')
  const allApprovals = useList(store, 'approval')
  const { dismissed: dismissedDeliveries, dismiss: dismissDelivery } = useDismissedDeliveries()
  const [approvalDockOpen, setApprovalDockOpen] = useState(false)
  const crossLanePendingApprovals = useMemo(() => {
    const inTimeline = new Set(
      rows
        .filter((r) => r.entity === 'approval')
        .map((r) => (r.rec.data as Approval).id),
    )
    return allApprovals
      .map((r) => r.data)
      .filter((a) => isRetainedApproval(a, dismissedDeliveries) && !inTimeline.has(a.id))
      .sort(compareActiveApprovals)
  }, [allApprovals, dismissedDeliveries, rows])
  useEffect(() => {
    if (crossLanePendingApprovals.length === 0 && approvalDockOpen) setApprovalDockOpen(false)
  }, [crossLanePendingApprovals.length, approvalDockOpen])
  const activeRun = useMemo(
    () => laneRuns.find((r) => r.data.status === 'running')?.data,
    [laneRuns],
  )
  const latestFailedRun = useMemo(() => {
    if (activeRun) return undefined
    const sorted = [...laneRuns].sort((a, b) => (b.data.started ?? 0) - (a.data.started ?? 0))
    const top = sorted[0]?.data
    if (!top || top.status !== 'failed') return undefined
    const hasNotice = rows.some(
      (r) => r.entity === 'item' && (r.rec.data as Item).run_id === top.id && (r.rec.data as Item).kind === 'notice',
    )
    return hasNotice ? undefined : top
  }, [laneRuns, activeRun, rows])
  const { refusal } = useTarget(thread ? `lane:${thread.lane}` : null)
  const { busy: easeBusy } = useTarget('ease')

  useViewing(thread ? `thread:${thread.id}` : null)

  // Live Hub data for TierSwitcher, SetupBanner & MorningNoticeCard
  const { data: modelsData, reload: reloadModels } = useHubGet<ModelsData>(pairing ? '/api/v1/models' : null)
  const { data: peopleForm } = useHubGet<FormPayload>(pairing ? '/api/v1/config/people.yaml/form' : null)
  const { error: feishuStatusErr } = useHubGet<unknown>(pairing ? '/api/v1/connectors/feishu/status' : null)
  const { data: morningData } = useHubGet<MorningRes>(pairing ? '/api/v1/morning' : null)

  // Hydrate today's morning entities into store so InspectorPane can open outlook/reading details directly.
  useEffect(() => {
    if (!morningData) return
    for (const r of morningData.readings ?? []) store.current('reading', r, morningData.seq)
    for (const o of morningData.outlooks ?? []) store.current('outlook', o, morningData.seq)
    for (const t of morningData.timers ?? []) store.current('timer', t, morningData.seq)
  }, [morningData])

  // Local Keychain Model Vault summary for one-click restore in SetupBanner (never holds secrets in React state)
  const [savedModelProfile, setSavedModelProfile] = useState<SavedModelProfileSummary | null>(null)
  const [restoringModels, setRestoringModels] = useState(false)
  const [restoreModelsErr, setRestoreModelsErr] = useState<string | null>(null)

  const draftKey = threadId ?? '__default__'
  const [draft, setDraftState] = useState(() => draftByThread.get(draftKey) ?? '')
  const [selectedTier, setSelectedTier] = useState<ChatTier>('chat')
  const [thinking, setThinking] = useState(false)
  const [slashIdx, setSlashIdx] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [dismissedBanners, setDismissedBanners] = useState<Set<SetupIssueKind>>(() => new Set())
  const [attachments, setAttachments] = useState<DraftAttachment[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [sendErr, setSendErr] = useState<string | null>(null)
  const [sticky, setSticky] = useState(true)
  const [paging, setPaging] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [dispatchBarOpen, setDispatchBarOpen] = useState(false)
  const [dispatchInitialGoal, setDispatchInitialGoal] = useState('')
  const [dispatchFromDraft, setDispatchFromDraft] = useState(false)
  const [dispatchNonce, setDispatchNonce] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const addAttachmentFiles = async (fileList: File[]) => {
    if (fileList.length === 0) return
    setSendErr(null)
    const { added, error } = await prepareDraftAttachments(fileList, attachments)
    if (added.length > 0) setAttachments((prev) => [...prev, ...added])
    if (error) setSendErr(error)
  }

  const setDraft = (next: string) => {
    draftByThread.set(draftKey, next)
    setDraftState(next)
    setSlashDismissed(false)
  }

  // Restore saved per-thread draft whenever user switches threads. Pending attachments and an open
  // title editor belong to the thread they were started in: drop them so they can't be sent to /
  // saved on the newly selected thread.
  useEffect(() => {
    setDraftState(draftByThread.get(draftKey) ?? '')
    setSlashDismissed(false)
    setSlashIdx(0)
    setAttachments([])
    setEditingTitle(false)
    setDispatchBarOpen(false)
    setDispatchInitialGoal('')
    setDispatchFromDraft(false)
  }, [draftKey])

  const threadMatterTitle = useMemo(() => {
    if (thread?.matter_id == null) return null
    const found = matters.find((m) => m.data.id === String(thread.matter_id))
    return found?.data.title ?? null
  }, [matters, thread?.matter_id])

  const openDispatchBar = (prefill = '', fromDraft = false) => {
    setDispatchInitialGoal(prefill)
    setDispatchFromDraft(fromDraft)
    setDispatchNonce((n) => n + 1)
    setDispatchBarOpen(true)
    setSlashDismissed(true)
  }

  const ensureOriginLane = async (): Promise<string | null> => {
    if (thread?.lane) return thread.lane
    const created = await actions.createThread({ domain: 'work' })
    if (!created.ok) {
      setSendErr(created.error || '新建对话失败，请检查与主节点的连接状态')
      return null
    }
    const createdThread = (created.body as { thread?: Thread } | null)?.thread
    return createdThread?.lane ?? null
  }

  const nextBefore = thread ? store.nextBefore(thread.id) : null

  // Compute TierSwitcher options from `/api/v1/models` (supports both Antigravity subscription and Pi API tiers)
  const isAgyHarness = modelsData?.harness?.kind === 'agy-acp'
  const tierOptions = useMemo<TierOption[]>(() => {
    const h = modelsData?.harness
    if (h?.kind === 'agy-acp') {
      const defaults: Record<ChatTier, string> = {
        chat: h.tier_models?.chat || h.model || 'gemini-4-neon',
        work: h.tier_models?.work || 'gemini-4-carbon',
        light: h.tier_models?.light || h.triage_model || 'gemini-4-hydrogen-low',
        expert: h.tier_models?.expert || h.model || 'gemini-4-neon',
      }
      return (['chat', 'work', 'light', 'expert'] as const).map((tier) => {
        const meta = DEFAULT_TIER_META[tier]
        return {
          tier,
          label: meta.label,
          hint: meta.hint,
          model: defaults[tier],
          endpoint: 'agy 订阅',
          configured: Boolean(h.agy_available),
        }
      })
    }
    const byName = new Map((modelsData?.tiers ?? []).map((t) => [t.name, t]))
    return (['chat', 'work', 'light', 'expert'] as const).map((tier) => {
      const found = byName.get(tier)
      const meta = DEFAULT_TIER_META[tier]
      return {
        tier,
        label: meta.label,
        hint: meta.hint,
        model: found?.model ?? null,
        endpoint: found?.endpoint ?? null,
        configured: Boolean(found?.endpoint && found?.model),
      }
    })
  }, [modelsData])

  // Proactive SetupBanner readiness checks
  const missingModels = useMemo(() => {
    if (!modelsData) return false
    if (modelsData.harness?.kind === 'agy-acp') return !modelsData.harness.agy_available
    const chat = modelsData.tiers.find((t) => t.name === 'chat')
    return modelsData.endpoints.length === 0 || !chat?.endpoint || !chat?.model
  }, [modelsData])

  // Check local Keychain Model Vault when current Hub has no model configured
  useEffect(() => {
    const vault = bridge?.modelVault
    if (!vault || !pairing || !missingModels) {
      setSavedModelProfile(null)
      return
    }
    let alive = true
    void vault.list().then((items) => {
      if (!alive) return
      setSavedModelProfile(items.find((p) => p.endpoints.length > 0) ?? null)
    }).catch(() => {})
    return () => { alive = false }
  }, [pairing, missingModels])

  const savedModelLabel = useMemo(() => {
    if (!savedModelProfile) return null
    const firstEp = savedModelProfile.endpoints[0]?.name || savedModelProfile.label
    const tierCount = Object.keys(savedModelProfile.tiers).length
    return tierCount > 0 ? `${firstEp} · ${tierCount} 档` : firstEp
  }, [savedModelProfile])

  const restoreModelsFromVault = async () => {
    const vault = bridge?.modelVault
    if (!vault || !savedModelProfile || restoringModels) return
    setRestoringModels(true)
    setRestoreModelsErr(null)
    try {
      // Main process decrypts & writes directly to local-hub (zero plaintext keys cross IPC!)
      const res = await vault.restoreToLocalHub(savedModelProfile.id)
      if (!res.ok) {
        setRestoreModelsErr(res.error || '恢复本机模型配置失败')
        return
      }
      reloadModels()
      window.setTimeout(() => reloadModels(), 900)
    } catch (e) {
      setRestoreModelsErr(e instanceof Error ? e.message : '恢复模型配置失败')
    } finally {
      setRestoringModels(false)
    }
  }

  const missingProfile = useMemo(() => {
    if (!peopleForm) return false
    const v = peopleForm.values as { owner?: { name?: string } } | undefined
    return !v?.owner?.name?.trim()
  }, [peopleForm])

  const hubDrift = useMemo(() => {
    if (connState.s !== 'live' || !hubMeta?.hub_sha) return null
    if (feishuStatusErr && /^(404|405):/.test(feishuStatusErr)) {
      return { currentSha: hubMeta.hub_sha }
    }
    return null
  }, [connState.s, hubMeta, feishuStatusErr])

  // Queued inputs waiting behind an active run
  const queuedCount = useMemo(() => {
    if (!activeRun) return 0
    return rows.filter(
      (r) =>
        r.entity === 'input' &&
        (r.rec.data as Input).status === 'received' &&
        !(r.rec.data as Input).id.startsWith('op:'),
    ).length
  }, [rows, activeRun])

  // Last owner message text for Retry button on failed runs
  const lastOwnerText = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i]!
      if (r.entity === 'input') {
        const inp = r.rec.data as Input
        if (inp.owner && inp.kind === 'user' && inp.text?.trim()) return inp.text.trim()
      }
    }
    return null
  }, [rows])

  // Group consecutive tool items in timeline into Cindy-style ToolActionsGroup blocks
  type Segment =
    | { kind: 'row'; row: (typeof rows)[number] }
    | { kind: 'tools'; key: string; items: Item[] }

  const segments = useMemo<Segment[]>(() => {
    const out: Segment[] = []
    let toolBuf: Item[] = []
    const flushTools = () => {
      if (toolBuf.length > 0) {
        out.push({ kind: 'tools', key: `tools-${toolBuf[0]!.id}`, items: toolBuf })
        toolBuf = []
      }
    }
    for (const row of rows) {
      if (row.entity === 'item' && (row.rec.data as Item).kind === 'tool') {
        toolBuf.push(row.rec.data as Item)
      } else {
        flushTools()
        out.push({ kind: 'row', row })
      }
    }
    flushTools()
    return out
  }, [rows])

  // Slash popover matching
  const slashMatch = useMemo(() => {
    if (slashDismissed) return null
    const m = /^\/([^\s]*)$/.exec(draft)
    return m ? m[1]! : null
  }, [draft, slashDismissed])

  const filteredSlash = useMemo(
    () => (slashMatch !== null ? filterSlashCommands(DEFAULT_SLASH_COMMANDS, slashMatch) : []),
    [slashMatch],
  )

  // Mark thread read as new items arrive
  useEffect(() => {
    if (!thread || rows.length === 0) return
    const newest = rows[rows.length - 1]!.ts
    void actions.markRead('thread', thread.id, newest)
  }, [thread, rows])

  // Sticky auto-scroll
  const scrollToBottom = (smooth = true) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    setSticky(true)
  }

  useEffect(() => {
    if (sticky) scrollToBottom(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length, live.map((l) => l.text.length).join(','), thread?.id])

  // Auto-grow textarea
  useEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(180, Math.max(40, ta.scrollHeight))}px`
  }, [draft])

  const loadOlder = async () => {
    if (!thread || !nextBefore || paging) return
    setPaging(true)
    const res = await conn.request('GET', `/api/v1/threads/${encodeURIComponent(thread.id)}/items`, {
      query: { before: nextBefore },
    })
    setPaging(false)
    if (res.status === 200) {
      const parsed = ThreadItemsRes.safeParse(res.body)
      if (parsed.success) store.page(thread.id, parsed.data)
    }
  }

  const send = async (overrideText?: string, overrideTier?: ChatTier) => {
    const pendingAtt = overrideText ? [] : attachments
    const rawText = (overrideText ?? draft).trim()
    const taskSlash = parseTaskSlashInput(rawText)
    if (taskSlash.matched) {
      if (!overrideText) setDraft('')
      openDispatchBar(taskSlash.goal, false)
      return
    }
    const text = rawText || (pendingAtt.length > 0 ? '请看附件' : '')
    if (!text) return
    setSendErr(null)
    let targetThread: Thread | undefined = thread
    if (!targetThread) {
      const created = await actions.createThread({ domain: 'work' })
      if (!created.ok) {
        setSendErr(created.error || '新建对话失败，请检查与主节点的连接状态')
        return
      }
      const tid = (created.body as { thread?: Thread } | null)?.thread?.id
      if (tid) targetThread = store.get('thread', tid)?.data
    }
    if (!targetThread) {
      setSendErr('尚未就绪，请等待主节点同步对话列表后重试')
      return
    }
    if (!overrideText) {
      setDraft('')
      if (pendingAtt.length > 0) setAttachments([])
    }
    setSticky(true)
    const useTier = overrideTier ?? selectedTier
    await actions.sendMessage(targetThread, text, {
      tier: useTier,
      thinking,
      ...(pendingAtt.length > 0
        ? {
            attachments: pendingAtt.map((a) => ({
              name: a.name,
              mime: a.mime,
              data_b64: a.data_b64,
            })),
          }
        : {}),
    })
  }

  const executeSlash = (cmd: SlashCommand) => {
    setDraft('')
    setSlashDismissed(true)
    switch (cmd.name) {
      case 'new':
        void send('/new')
        break
      case 'task':
        openDispatchBar('', false)
        break
      case 'stop':
        if (activeRun) void actions.stopRun(activeRun.id)
        else void send('/stop')
        break
      case 'cancel':
        if (activeRun) void actions.stopRun(activeRun.id)
        else void send('/cancel')
        break
      case 'ease':
        void actions.setEase(!easeOn)
        break
      case 'work':
      case 'expert':
      case 'light':
        setSelectedTier(cmd.name)
        taRef.current?.focus()
        break
      case 'models':
        onOpenSettings('models')
        break
      case 'connectors':
        onOpenSettings('connectors')
        break
    }
  }

  if (!pairing) {
    return (
      <UnpairedWelcome
        incomingLink={incomingPairLink}
        onOpenVpsSetup={() => onOpenSettings('devices')}
      />
    )
  }

  return (
    <div className="h-full flex flex-col relative overflow-hidden">
      {/* Subtle Thread Context Header (inline rename for custom threads) */}
      {thread && thread.lane !== 'console:main' ? (
        <div className="shrink-0 px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 flex items-center justify-between gap-3 text-xs">
          {editingTitle ? (
            <div className="flex items-center gap-1.5 flex-1 max-w-md">
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) {
                    const t = titleDraft.trim()
                    if (t) void actions.patchThread(thread.id, { title: t })
                    setEditingTitle(false)
                  } else if (e.key === 'Escape') {
                    e.preventDefault() // consumed: keep the global Escape from clearing the inspector
                    setEditingTitle(false)
                  }
                }}
                className="flex-1 px-2 py-0.5 rounded-[var(--r-micro)] border border-[var(--accent)] bg-[var(--bg-surface)] text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const t = titleDraft.trim()
                  if (t) void actions.patchThread(thread.id, { title: t })
                  setEditingTitle(false)
                }}
                className="ut-btn-primary px-2 py-0.5 text-[11px]"
              >
                保存
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => { setTitleDraft(thread.title || ''); setEditingTitle(true) }}
              className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors truncate"
              title="点击重命名对话"
            >
              <span className="font-medium truncate">{thread.title || `对话 ${thread.id.slice(0, 6)}`}</span>
              <Icon name="edit" size={11} className="text-[var(--ink-tertiary)]" />
            </button>
          )}
          <span className="text-[11px] text-[var(--ink-tertiary)] shrink-0">
            {thread.domain === 'personal' ? '私人域' : '工作域'}
          </span>
        </div>
      ) : null}

      {/* Keep top-of-chat uncluttered: surface only real blocking readiness issues (missingModels / hubDrift) */}
      <SetupBanner
        missingModels={missingModels && !dismissedBanners.has('missing_models')}
        savedModelLabel={savedModelLabel}
        restoringModels={restoringModels}
        restoreError={restoreModelsErr}
        missingProfile={false}
        hubDrift={hubDrift && !dismissedBanners.has('hub_drift') ? hubDrift : null}
        onRestoreModels={savedModelProfile ? () => void restoreModelsFromVault() : undefined}
        onConfigureModels={() => onOpenSettings('models')}
        onConfigureProfile={() => onOpenSettings('profile')}
        onUpgradeHub={() => onOpenSettings('devices')}
        onDismiss={(kind) => setDismissedBanners((prev) => new Set(prev).add(kind))}
      />

      {/* Zero-Jump Pending Approval Dock (handle Feishu/node/background approvals without leaving ChatView) */}
      {crossLanePendingApprovals.length > 0 ? (() => {
        const hasFail = crossLanePendingApprovals.some(
          (a) => a.status === 'approved' && a.kind === 'send' && (a.delivery?.status === 'failed' || a.delivery?.status === 'unrouted'),
        )
        const hasUnknown = crossLanePendingApprovals.some(
          (a) => a.status === 'approved' && a.kind === 'send' && a.delivery?.status === 'unknown',
        )
        const hasPending = crossLanePendingApprovals.some((a) => a.status === 'pending')
        const onlyInFlight = crossLanePendingApprovals.every((a) => isInFlightDelivery(a))
        const n = crossLanePendingApprovals.length
        const dockTitle = hasFail
          ? (hasPending ? `等你点头 · 含外发异常（${n}）` : `外发失败待处理（${n}）`)
          : hasUnknown
            ? (hasPending ? `等你点头 · 含外发异常（${n}）` : `外发回执待核实（${n}）`)
            : onlyInFlight
              ? `正在对外发送（${n}）`
              : `等你点头（${n}）`
        const dockTone = hasFail
          ? {
              box: 'border-[var(--status-danger)]/35 bg-[var(--status-danger-bg)]/85',
              dot: 'bg-[var(--status-danger)]',
              sep: 'border-[var(--status-danger)]/20',
              btn: approvalDockOpen ? '收起' : '立即处理',
            }
          : onlyInFlight
            ? {
                box: 'border-[var(--accent)]/30 bg-[var(--accent-soft)]/70',
                dot: 'bg-[var(--accent)] animate-pulse',
                sep: 'border-[var(--accent)]/20',
                btn: approvalDockOpen ? '收起' : '查看进度',
              }
            : {
                box: 'border-[var(--status-warn)]/30 bg-[var(--status-pending-bg)]/75',
                dot: 'bg-[var(--status-warn)]',
                sep: 'border-[var(--status-warn)]/20',
                btn: approvalDockOpen ? '收起' : '就地处理',
              }
        return (
          <div
            data-testid="chat-pending-approval-dock"
            className={`mx-5 mt-2.5 shrink-0 rounded-[var(--r-card)] border overflow-hidden ${dockTone.box}`}
          >
            <div className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`w-2 h-2 rounded-full shrink-0 ${dockTone.dot}`} />
                <span className="font-medium text-[var(--ink-primary)] shrink-0">{dockTitle}</span>
                <span className="text-[var(--ink-secondary)] truncate">
                  {crossLanePendingApprovals[0]!.title || '待确认事项'}
                </span>
              </div>
              <button
                type="button"
                data-testid="toggle-approval-dock"
                onClick={() => setApprovalDockOpen((v) => !v)}
                className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium shrink-0"
              >
                {dockTone.btn}
              </button>
            </div>
            {approvalDockOpen ? (
              <div className={`px-3 pb-3 pt-1 max-h-[340px] overflow-y-auto flex flex-col gap-2 border-t ${dockTone.sep} bg-[var(--bg-canvas)]/95`}>
                {crossLanePendingApprovals.slice(0, 3).map((a) => (
                  <ApprovalCard
                    key={a.id}
                    approval={a}
                    compact
                    onInspect={() => onSelect({ kind: 'approval', id: a.id })}
                    onDismissDelivery={() => dismissDelivery(a)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        )
      })() : null}

      {/* Quiet Collapsible Morning Notice (US-03 · zero placeholder when no facts) */}
      <MorningNoticeCard data={morningData} onSelect={onSelect} />

      {/* Scrollable Timeline */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget
          setSticky(el.scrollHeight - el.scrollTop - el.clientHeight < 90)
        }}
        className="flex-1 overflow-y-auto px-5 pt-5 pb-40"
      >
        <div className="mx-auto w-full max-w-[780px] flex flex-col">
          {nextBefore ? (
            <div className="flex justify-center mb-4">
              <button
                type="button"
                disabled={paging}
                onClick={() => void loadOlder()}
                className="ut-btn-ghost px-3 py-1 text-xs"
              >
                {paging ? '加载中…' : '加载更早消息'}
              </button>
            </div>
          ) : null}

          {rows.length === 0 && live.length === 0 ? (
            <div className="py-16 flex flex-col items-center text-center">
              <BrandMark size={38} />
              <h2 className="mt-4 text-[18px] font-semibold tracking-tight text-[var(--ink-primary)]">
                {thread?.title || '开始一段清净的对话'}
              </h2>
              <p className="mt-1.5 text-xs text-[var(--ink-secondary)] max-w-[420px] leading-relaxed">
                直接聊当下要办的事、让它派活给节点、或者回看这一段日子的脉络。输入 <code className="font-mono">/</code> 可呼出斜杠命令。
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2 max-w-[620px]">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="ut-card ut-card-hover px-3.5 py-2 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] text-left"
                  >
                    {s}
                  </button>
                ))}
              </div>
              {missingModels || missingProfile ? (
                <button
                  type="button"
                  data-testid="empty-init-shortcut"
                  onClick={() => onOpenSettings(missingModels ? 'models' : 'profile')}
                  className="mt-5 text-xs text-[var(--accent)] hover:underline underline-offset-4 inline-flex items-center gap-1"
                >
                  <span>{missingModels ? '先完成对话引擎与模型配置' : '补全个人资料与称呼'}</span>
                  <Icon name="chevron" size={12} />
                </button>
              ) : null}
            </div>
          ) : (
            segments.map((seg) => {
              if (seg.kind === 'tools') {
                return (
                  <div key={seg.key}>
                    <ToolActionsGroup
                      items={seg.items}
                      onExpandItem={(it, open) => {
                        if (open) void conn.expand(it.id)
                        else void conn.collapse(it.id)
                      }}
                    />
                    {seg.items.map((it) => (
                      <HtmlArtifactBar key={`html-${it.id}`} item={it} />
                    ))}
                  </div>
                )
              }
              const row = seg.row
              if (row.entity === 'input') {
                return <UserMessage key={`in-${row.id}`} input={row.rec.data as Input} />
              }
              if (row.entity === 'item') {
                const it = row.rec.data as Item
                if (it.kind === 'notice') {
                  const body = (it.body as { text?: string; approved_text?: string } | null) ?? null
                  const txt = body?.text ?? ''
                  const approvedText = typeof body?.approved_text === 'string' ? body.approved_text : ''
                  const isDeliveryFail = it.name === 'approval_delivery_failed'
                  const isRunErr = !isDeliveryFail && (it.status === 'error' || it.name === 'run_error')
                  const isErr = isDeliveryFail || isRunErr
                  return (
                    <div
                      key={`it-${row.id}`}
                      data-testid={isDeliveryFail ? 'delivery-failed-notice' : isRunErr ? 'run-error-notice' : undefined}
                      className={`my-2 px-3.5 py-2.5 rounded-[var(--r-inset)] text-xs leading-relaxed flex items-start justify-between gap-3 ${
                        isErr
                          ? 'bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-[var(--status-danger)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      <span className={`min-w-0 flex-1 break-words ${isDeliveryFail ? 'whitespace-pre-wrap select-text' : ''}`}>
                        {txt}
                      </span>
                      {isDeliveryFail && approvedText ? (
                        <CopyButton text={approvedText} label="复制原文" />
                      ) : isRunErr && lastOwnerText ? (
                        <button
                          type="button"
                          data-testid="retry-failed-run"
                          onClick={() => void send(lastOwnerText)}
                          className="ut-btn-sec px-2.5 py-1 text-[11px] shrink-0 text-[var(--ink-primary)]"
                        >
                          重试
                        </button>
                      ) : null}
                    </div>
                  )
                }
                return <AssistantMessage key={`it-${row.id}`} item={it} />
              }
              if (row.entity === 'approval') {
                const a = row.rec.data as Approval
                return (
                  <div key={`ap-${row.id}`} className="my-2.5">
                    <ApprovalCard
                      approval={a}
                      compact
                      onInspect={() => onSelect({ kind: 'approval', id: a.id })}
                    />
                  </div>
                )
              }
              if (row.entity === 'task') {
                const t = row.rec.data as Task
                const nodeName = t.node ? nodes.find((n) => n.data.id === t.node)?.data.name ?? t.node : undefined
                return (
                  <TaskStatusCapsule
                    key={`tk-${row.id}`}
                    task={t}
                    variant="inline"
                    nodeName={nodeName}
                    onInspect={() => onSelect({ kind: 'task', id: t.id })}
                  />
                )
              }
              return null
            })
          )}

          {live.map((l) => (
            <LiveStreamBubble key={`${l.run}:${l.item}`} text={l.text} />
          ))}

          {activeRun && live.length === 0 ? (
            <div data-testid="run-thinking" className="py-3 flex items-center gap-2 text-xs text-[var(--ink-tertiary)]">
              <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse" />
              <span>主节点正在思考{activeRun.model ? `（${activeRun.model}）` : ''}…</span>
            </div>
          ) : null}

          {latestFailedRun ? (
            <div
              data-testid="run-failed-banner"
              className="my-2.5 p-3.5 rounded-[var(--r-card)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)] flex flex-col gap-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium">这一轮回复未能完成</div>
                  <div className="mt-1 font-mono text-[11.5px] opacity-90 break-words">
                    {latestFailedRun.error || '主节点运行出错（未返回错误详情）'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {lastOwnerText ? (
                    <button
                      type="button"
                      data-testid="retry-failed-banner"
                      onClick={() => void send(lastOwnerText)}
                      className="ut-btn-primary px-2.5 py-1 text-[11px] font-medium"
                    >
                      重试
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onOpenSettings('models')}
                    className="ut-btn-sec px-2.5 py-1 text-[11px] text-[var(--ink-primary)]"
                  >
                    检查模型配置
                  </button>
                </div>
              </div>
              {latestFailedRun.error && /not configured|models\.yaml|endpoint|tier/i.test(latestFailedRun.error) ? (
                <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
                  提示：请确认 <code className="font-mono">{latestFailedRun.tier || 'chat'}</code> 档位已绑定有效端点与模型；若主节点版本偏旧，可在「设置 → 设备、节点与配对」一键升级或重启主节点。
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Pill */}
      {!sticky ? (
        <div className="absolute bottom-[126px] left-1/2 -translate-x-1/2 z-10">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="ut-card px-3 py-1.5 rounded-full text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 shadow-[var(--shadow-md)] hover:border-[var(--accent)]/40"
          >
            <Icon name="arrowDown" size={13} />
            <span>回到底部</span>
          </button>
        </div>
      ) : null}

      {/* Floating Island Composer */}
      <div className="absolute bottom-0 inset-x-0 px-5 pb-4 pt-6 pointer-events-none bg-gradient-to-t from-[var(--bg-canvas)] via-[var(--bg-canvas)]/92 to-transparent">
        <div className="mx-auto w-full max-w-[780px] pointer-events-auto relative">
          {sendErr ? (
            <div className="mb-2 px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)] flex items-center justify-between gap-2">
              <span>{sendErr}</span>
              <button type="button" aria-label="关闭错误提示" onClick={() => setSendErr(null)} className="opacity-70 hover:opacity-100">
                <Icon name="close" size={11} />
              </button>
            </div>
          ) : null}
          {queuedCount > 0 ? (
            <div
              data-testid="queued-msg-badge"
              className="mb-2 px-3 py-1.5 rounded-[var(--r-inset)] bg-[var(--accent-soft)] border border-[var(--accent)]/25 text-[11.5px] text-[var(--accent)] flex items-center justify-between gap-2"
            >
              <span>已有 {queuedCount} 条消息排队中，当前回复结束后自动处理。</span>
            </div>
          ) : null}
          {connState.s !== 'live' && connState.s !== 'sync' && connState.s !== 'connecting' && connState.s !== 'handshake' && connState.s !== 'auth' ? (
            <div className="mb-2 px-3 py-1.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/25 text-[11.5px] text-[var(--status-warn)] flex items-center justify-between gap-2">
              <span>主节点暂未连上，发送的消息会先排队，重连后自动送达。</span>
              <button type="button" onClick={() => conn.retryNow()} className="underline underline-offset-2 shrink-0">
                立即重连
              </button>
            </div>
          ) : null}
          <RefusalBanner op={refusal} className="mb-2" />

          {/* Cindy-style Slash Command Popover */}
          <SlashPopover
            open={slashMatch !== null}
            query={slashMatch ?? ''}
            commands={DEFAULT_SLASH_COMMANDS}
            focusedIndex={slashIdx}
            onFocusedIndexChange={setSlashIdx}
            onSelect={executeSlash}
            onClose={() => setSlashDismissed(true)}
          />

          {/* Quiet On-Demand Node Dispatch Bar (#126 / US-22) */}
          {dispatchBarOpen ? (
            <div className="mb-2">
              <CompactDispatchBar
                key={dispatchNonce}
                open={dispatchBarOpen}
                originLane={thread?.lane ?? null}
                matterId={thread?.matter_id ?? null}
                matterTitle={threadMatterTitle}
                initialGoal={dispatchInitialGoal}
                ensureOriginLane={ensureOriginLane}
                onDispatched={() => {
                  if (dispatchFromDraft) setDraft('')
                  setDispatchFromDraft(false)
                  setDispatchInitialGoal('')
                  setSticky(true)
                  requestAnimationFrame(() => scrollToBottom(true))
                }}
                onClose={() => {
                  setDispatchBarOpen(false)
                  setDispatchFromDraft(false)
                }}
              />
            </div>
          ) : null}

          <div
            onDragOver={(e) => {
              e.preventDefault()
              if (!dragActive) setDragActive(true)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDragActive(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragActive(false)
              const dropped = Array.from(e.dataTransfer?.files ?? [])
              if (dropped.length > 0) void addAttachmentFiles(dropped)
            }}
            className={`ut-composer px-3.5 py-2.5 flex flex-col gap-2 transition-shadow ${
              dragActive ? 'ring-2 ring-[var(--accent)]/60 border-[var(--accent)]' : ''
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.markdown,.json,.csv,.yaml,.yml,.ts,.tsx,.js,.py,.log,.pdf"
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.currentTarget.files ?? [])
                e.currentTarget.value = ''
                if (picked.length > 0) void addAttachmentFiles(picked)
              }}
            />
            {attachments.length > 0 ? (
              <div data-testid="composer-attachments" className="flex flex-wrap items-center gap-2 pb-1">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 text-xs max-w-[230px]"
                  >
                    {att.previewDataUrl ? (
                      <img
                        src={att.previewDataUrl}
                        alt={att.name}
                        className="w-7 h-7 rounded-[var(--r-micro)] object-cover border border-[var(--border-subtle)] shrink-0"
                      />
                    ) : (
                      <div className="w-7 h-7 rounded-[var(--r-micro)] bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                        <Icon name="file" size={14} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11.5px] font-medium text-[var(--ink-primary)]">{att.name}</div>
                      <div className="text-[10px] text-[var(--ink-tertiary)] ut-num">{fmtBytes(att.size)}</div>
                    </div>
                    <button
                      type="button"
                      aria-label={`移除附件 ${att.name}`}
                      onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                      className="p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--status-danger)] shrink-0"
                    >
                      <Icon name="close" size={11} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <textarea
              ref={taRef}
              data-testid="chat-composer"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? [])
                const files = items
                  .filter((it) => it.kind === 'file')
                  .map((it) => it.getAsFile())
                  .filter((f): f is File => Boolean(f))
                if (files.length > 0) {
                  e.preventDefault()
                  void addAttachmentFiles(files)
                }
              }}
              onKeyDown={(e) => {
                if (
                  handleSlashKeyDown(e, {
                    open: slashMatch !== null,
                    filteredCount: filteredSlash.length,
                    focusedIndex: slashIdx,
                    onFocusedIndexChange: setSlashIdx,
                    onConfirm: (idx) => {
                      const picked = filteredSlash[idx]
                      if (picked) executeSlash(picked)
                    },
                    onClose: () => setSlashDismissed(true),
                  })
                ) {
                  return
                }
                if (isComposingKey(e.nativeEvent)) return
                const shouldSend =
                  prefs.sendKey === 'enter'
                    ? e.key === 'Enter' && !e.shiftKey
                    : e.key === 'Enter' && (e.metaKey || e.ctrlKey)
                if (shouldSend) {
                  e.preventDefault()
                  void send()
                }
              }}
              rows={1}
              placeholder="说一句当下要办的事、粘贴截图或拖入文件，输入 / 呼出快捷命令…"
              className="w-full bg-transparent text-[length:var(--text-body-size)] leading-[1.55] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none resize-none max-h-[180px]"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)] select-none flex-wrap">
                <button
                  type="button"
                  data-testid="composer-attach"
                  onClick={() => fileInputRef.current?.click()}
                  title="附加图片或文本文件（也支持直接粘贴截图 / 拖入）"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--accent)]/40 transition-colors"
                >
                  <Icon name="paperclip" size={11} />
                  <span>{attachments.length > 0 ? `附件 (${attachments.length})` : '附件'}</span>
                </button>
                <button
                  type="button"
                  data-testid="composer-dispatch-toggle"
                  onClick={() => {
                    if (dispatchBarOpen) {
                      setDispatchBarOpen(false)
                      setDispatchFromDraft(false)
                      return
                    }
                    const trimmed = draft.trim()
                    const fromDraft = Boolean(trimmed) && !trimmed.startsWith('/')
                    openDispatchBar(fromDraft ? trimmed : '', fromDraft)
                  }}
                  title="派活给在线节点与执行器（或输入 /task）"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border transition-colors ${
                    dispatchBarOpen
                      ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--accent)]/40'
                  }`}
                >
                  <Icon name="tasks" size={11} />
                  <span>派给节点</span>
                </button>
                <TierSwitcher
                  tier={selectedTier}
                  onChangeTier={setSelectedTier}
                  tiers={tierOptions}
                  thinking={thinking}
                  onToggleThinking={setThinking}
                  onOpenModels={() => onOpenSettings('models')}
                />
                {isAgyHarness ? (
                  <button
                    type="button"
                    onClick={() => onOpenSettings('models')}
                    title="主对话由本机 Antigravity (agy acp) 订阅驱动，点击切换引擎或模型"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 text-[var(--accent)] text-[11px] font-medium hover:bg-[var(--accent-soft)] transition-colors"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                    <span>agy 订阅</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={Boolean(easeBusy)}
                  onClick={() => void actions.setEase(!easeOn)}
                  title="省心模式：只推必须你决定的，减少主动打扰"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] transition-colors ${
                    easeOn
                      ? 'bg-[var(--status-online-bg)] border-[var(--status-ok)]/30 text-[var(--status-ok)] font-medium'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${easeOn ? 'bg-[var(--status-ok)]' : 'bg-[var(--ink-tertiary)]'}`} />
                  <span>{easeOn ? '省心已开' : '省心'}</span>
                </button>
                <span className="hidden md:inline">{prefs.sendKey === 'enter' ? '↵ 发送' : '⌘↵ 发送'}</span>
                {thread?.domain === 'personal' ? (
                  <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                    私人对话
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                {activeRun ? (
                  <button
                    type="button"
                    data-testid="stop-run"
                    onClick={() => void actions.stopRun(activeRun.id)}
                    className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1 text-[var(--status-danger)]"
                  >
                    <Icon name="stop" size={12} />
                    <span>停止</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="chat-send"
                  disabled={!draft.trim() && attachments.length === 0}
                  onClick={() => void send()}
                  className="ut-btn-primary w-8 h-8 rounded-[var(--r-inset)] flex items-center justify-center"
                  title="发送"
                >
                  <Icon name="send" size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
