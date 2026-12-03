import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Run, Thread } from '../../../../../protocol/api/entities.ts'
import type { Op } from '../../../../shared/src/conn/writes.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { actions, conn, type useConn } from '../../conn/client.ts'
import { CompactDispatchBar } from '../../components/CompactDispatchBar.tsx'
import { fmtBytes, type DraftAttachment } from '../../components/chat/attachments.ts'
import {
  DEFAULT_SLASH_COMMANDS,
  filterSlashCommands,
  handleSlashKeyDown,
  SlashPopover,
  type SlashCommand,
} from '../../components/chat/SlashPopover.tsx'
import { TierSwitcher, type ChatTier, type TierOption } from '../../components/chat/TierSwitcher.tsx'
import { Icon } from '../../lib/icons.tsx'
import { usePrefs } from '../../lib/prefs.ts'
import { RefusalBanner } from '../../lib/runtime.tsx'
import type { SettingsPane } from '../../lib/workbench.ts'

export function ChatComposer({
  taRef,
  thread,
  threadMatterTitle,
  connState,
  activeRun,
  refusal,
  easeOn,
  easeBusy,
  queuedCount,
  sendErr,
  onClearSendErr,
  draft,
  onDraftChange,
  attachments,
  onAddAttachmentFiles,
  onRemoveAttachment,
  selectedTier,
  onChangeTier,
  tierOptions,
  isAgyHarness,
  thinking,
  onToggleThinking,
  slashIdx,
  onSlashIdxChange,
  slashDismissed,
  onSlashDismiss,
  onExecuteSlash,
  dispatchBarOpen,
  dispatchNonce,
  dispatchInitialGoal,
  ensureOriginLane,
  onToggleDispatchBar,
  onDispatched,
  onCloseDispatchBar,
  onSend,
  onOpenSettings,
}: {
  taRef: RefObject<HTMLTextAreaElement | null>
  thread: Thread | undefined
  threadMatterTitle: string | null
  connState: ReturnType<typeof useConn>
  activeRun: Run | undefined
  refusal: Op | undefined
  easeOn: boolean
  easeBusy: Op | undefined
  queuedCount: number
  sendErr: string | null
  onClearSendErr: () => void
  draft: string
  onDraftChange: (next: string) => void
  attachments: DraftAttachment[]
  onAddAttachmentFiles: (files: File[]) => void
  onRemoveAttachment: (id: string) => void
  selectedTier: ChatTier
  onChangeTier: (tier: ChatTier) => void
  tierOptions: TierOption[]
  isAgyHarness: boolean
  thinking: boolean
  onToggleThinking: (next: boolean) => void
  slashIdx: number
  onSlashIdxChange: (idx: number) => void
  slashDismissed: boolean
  onSlashDismiss: () => void
  onExecuteSlash: (cmd: SlashCommand) => void
  dispatchBarOpen: boolean
  dispatchNonce: number
  dispatchInitialGoal: string
  ensureOriginLane: () => Promise<string | null>
  onToggleDispatchBar: () => void
  onDispatched: () => void
  onCloseDispatchBar: () => void
  onSend: () => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  const prefs = usePrefs()
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const slashMatch = useMemo(() => {
    if (slashDismissed) return null
    const m = /^\/([^\s]*)$/.exec(draft)
    return m ? m[1]! : null
  }, [draft, slashDismissed])

  const filteredSlash = useMemo(
    () => (slashMatch !== null ? filterSlashCommands(DEFAULT_SLASH_COMMANDS, slashMatch) : []),
    [slashMatch],
  )

  // Auto-grow textarea
  useEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(180, Math.max(40, ta.scrollHeight))}px`
  }, [draft, taRef])

  return (
    <div className="absolute bottom-0 inset-x-0 px-5 pb-4 pt-6 pointer-events-none bg-gradient-to-t from-[var(--bg-canvas)] via-[var(--bg-canvas)]/92 to-transparent">
      <div className="mx-auto w-full max-w-[780px] pointer-events-auto relative">
        {sendErr ? (
          <div className="mb-2 px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)] flex items-center justify-between gap-2">
            <span>{sendErr}</span>
            <button type="button" aria-label="关闭错误提示" onClick={onClearSendErr} className="opacity-70 hover:opacity-100">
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
          onFocusedIndexChange={onSlashIdxChange}
          onSelect={onExecuteSlash}
          onClose={onSlashDismiss}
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
              onDispatched={onDispatched}
              onClose={onCloseDispatchBar}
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
            if (dropped.length > 0) onAddAttachmentFiles(dropped)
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
              if (picked.length > 0) onAddAttachmentFiles(picked)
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
                    onClick={() => onRemoveAttachment(att.id)}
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
            onChange={(e) => onDraftChange(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items ?? [])
              const files = items
                .filter((it) => it.kind === 'file')
                .map((it) => it.getAsFile())
                .filter((f): f is File => Boolean(f))
              if (files.length > 0) {
                e.preventDefault()
                onAddAttachmentFiles(files)
              }
            }}
            onKeyDown={(e) => {
              if (
                handleSlashKeyDown(e, {
                  open: slashMatch !== null,
                  filteredCount: filteredSlash.length,
                  focusedIndex: slashIdx,
                  onFocusedIndexChange: onSlashIdxChange,
                  onConfirm: (idx) => {
                    const picked = filteredSlash[idx]
                    if (picked) onExecuteSlash(picked)
                  },
                  onClose: onSlashDismiss,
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
                onSend()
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
                onClick={onToggleDispatchBar}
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
                onChangeTier={onChangeTier}
                tiers={tierOptions}
                thinking={thinking}
                onToggleThinking={onToggleThinking}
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
                onClick={onSend}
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
  )
}
