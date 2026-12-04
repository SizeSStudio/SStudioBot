import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Input, Run } from '../../../../../protocol/api/entities.ts'
import type { Op } from '../../../../shared/src/conn/writes.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { actions, conn, type useConn } from '../../conn/client.ts'
import { fmtBytes, type DraftAttachment } from '../../components/chat/attachments.ts'
import {
  DEFAULT_SLASH_COMMANDS,
  filterSlashCommands,
  handleSlashKeyDown,
  SlashPopover,
  type SlashCommand,
} from '../../components/chat/SlashPopover.tsx'
import { TierSwitcher, type ChatTier, type TierOption } from '../../components/chat/TierSwitcher.tsx'
import { summarizeQueuedInput } from '../../lib/chat-ergonomics.ts'
import { Icon } from '../../lib/icons.tsx'
import { usePrefs } from '../../lib/prefs.ts'
import { RefusalBanner } from '../../lib/runtime.tsx'
import type { SettingsPane } from '../../lib/workbench.ts'

export function ChatComposer({
  taRef,
  connState,
  activeRun,
  refusal,
  easeOn,
  easeBusy,
  queuedInputs,
  busyQueuedId,
  canSteerQueued,
  onEditQueued,
  onDeleteQueued,
  onSteerQueued,
  steerFeedback,
  onClearSteerFeedback,
  draftStorageWarning,
  onDismissDraftStorageWarning,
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
  onSend,
  onOpenSettings,
}: {
  taRef: RefObject<HTMLTextAreaElement | null>
  connState: ReturnType<typeof useConn>
  activeRun: Run | undefined
  refusal: Op | undefined
  easeOn: boolean
  easeBusy: Op | undefined
  queuedInputs: readonly Input[]
  busyQueuedId: string | null
  canSteerQueued: boolean
  onEditQueued: (input: Input) => void
  onDeleteQueued: (input: Input) => void
  onSteerQueued?: (input: Input) => void
  steerFeedback: string | null
  onClearSteerFeedback: () => void
  draftStorageWarning: string | null
  onDismissDraftStorageWarning: () => void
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
  onSend: () => void
  onOpenSettings: (pane: SettingsPane) => void
}) {
  const prefs = usePrefs()
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const composerBoxRef = useRef<HTMLDivElement>(null)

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

  const canSend = Boolean(draft.trim() || attachments.length > 0)
  const sendTooltip = prefs.sendKey === 'enter' ? '发送 (Enter)' : '发送 (⌘Enter)'

  return (
    <div className="absolute bottom-0 inset-x-0 px-5 pb-4 pt-6 pointer-events-none bg-gradient-to-t from-[var(--bg-canvas)] via-[var(--bg-canvas)]/92 to-transparent">
      <div className="mx-auto w-full max-w-[780px] pointer-events-auto relative">
        {sendErr ? (
          <div className="mb-2 px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)] flex items-center justify-between gap-2">
            <span>{sendErr}</span>
            <button type="button" aria-label="关闭错误提示" onClick={onClearSendErr} className="opacity-70 hover:opacity-100 shrink-0">
              <Icon name="close" size={12} />
            </button>
          </div>
        ) : null}
        {steerFeedback ? (
          <div
            data-testid="queued-steer-feedback"
            className="mb-2 px-3 py-1.5 rounded-[var(--r-inset)] bg-[var(--accent-soft)] border border-[var(--accent)]/25 text-xs text-[var(--accent)] flex items-center justify-between gap-2"
          >
            <span>{steerFeedback}</span>
            <button type="button" aria-label="关闭插话提示" onClick={onClearSteerFeedback} className="opacity-70 hover:opacity-100 shrink-0">
              <Icon name="close" size={12} />
            </button>
          </div>
        ) : null}
        {draftStorageWarning ? (
          <div
            data-testid="draft-storage-warning"
            className="mb-2 px-3 py-1.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/25 text-xs text-[var(--status-warn)] flex items-center justify-between gap-2"
          >
            <span className="min-w-0 truncate" title={draftStorageWarning}>
              草稿未能保存到本地存储（{draftStorageWarning}），当前仍保留在内存中。
            </span>
            <button
              type="button"
              aria-label="关闭草稿保存提示"
              onClick={onDismissDraftStorageWarning}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        ) : null}
        {queuedInputs.length > 0 ? (
          <div
            data-testid="queued-msg-badge"
            className="mb-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)] overflow-hidden"
          >
            <div className="px-3 py-1.5 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-subtle)]/45 flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
                <Icon name="clock" size={12} className="text-[var(--accent)] shrink-0" />
                <span className="ut-num">排队中 · {queuedInputs.length} 条</span>
              </span>
              <span className="text-[11.5px] text-[var(--ink-tertiary)] truncate">
                {canSteerQueued ? '等待下一轮处理，可改回草稿或立刻插话' : '当前回复结束后依次发出'}
              </span>
            </div>
            <div className="max-h-[136px] overflow-y-auto divide-y divide-[var(--border-subtle)]/60">
              {queuedInputs.map((inp, idx) => {
                const { preview, attachmentCount } = summarizeQueuedInput(inp)
                const busy = busyQueuedId === inp.id
                return (
                  <div
                    key={inp.id}
                    data-testid={`queued-msg-item-${inp.id}`}
                    className="px-3 py-1.5 flex items-center gap-2 text-xs hover:bg-[var(--bg-subtle)]/50 transition-colors"
                  >
                    <span className="font-mono text-[11px] ut-num text-[var(--ink-tertiary)] shrink-0">
                      {idx + 1}.
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      data-testid={`queued-msg-preview-${inp.id}`}
                      onClick={() => onEditQueued(inp)}
                      title="点击撤回并改回草稿"
                      className="min-w-0 flex-1 text-left truncate text-[var(--ink-primary)] hover:text-[var(--accent)] transition-colors disabled:opacity-50"
                    >
                      {preview}
                    </button>
                    {attachmentCount > 0 ? (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--ink-tertiary)] ut-num shrink-0">
                        <Icon name="paperclip" size={11} />
                        <span>{attachmentCount}</span>
                      </span>
                    ) : null}
                    <div className="flex items-center gap-1 shrink-0">
                      {canSteerQueued && onSteerQueued ? (
                        <button
                          type="button"
                          disabled={busy}
                          data-testid={`queued-msg-steer-${inp.id}`}
                          onClick={() => onSteerQueued(inp)}
                          className="px-1.5 py-0.5 rounded-[var(--r-micro)] text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors disabled:opacity-45"
                        >
                          {busy ? '处理中…' : '立刻插话'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={busy}
                        data-testid={`queued-msg-edit-${inp.id}`}
                        onClick={() => onEditQueued(inp)}
                        className="px-1.5 py-0.5 rounded-[var(--r-micro)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors disabled:opacity-45"
                      >
                        改回草稿
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        data-testid={`queued-msg-delete-${inp.id}`}
                        aria-label="撤回排队消息"
                        title="撤回删除"
                        onClick={() => onDeleteQueued(inp)}
                        className="p-1 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--status-danger)] hover:bg-[var(--status-danger-bg)] transition-colors disabled:opacity-45"
                      >
                        <Icon name="trash" size={12} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}
        {connState.s !== 'live' && connState.s !== 'sync' && connState.s !== 'connecting' && connState.s !== 'handshake' && connState.s !== 'auth' ? (
          <div className="mb-2 px-3 py-1.5 rounded-[var(--r-inset)] bg-[var(--status-pending-bg)] border border-[var(--status-warn)]/25 text-xs text-[var(--status-warn)] flex items-center justify-between gap-2">
            <span>主节点暂未连上，发送的消息会先排队，重连后自动送达。</span>
            <button type="button" onClick={() => conn.retryNow()} className="underline underline-offset-2 shrink-0">
              立即重连
            </button>
          </div>
        ) : null}
        <RefusalBanner op={refusal} className="mb-2" />

        {/* Slash Command Popover */}
        <SlashPopover
          open={slashMatch !== null}
          query={slashMatch ?? ''}
          commands={DEFAULT_SLASH_COMMANDS}
          focusedIndex={slashIdx}
          onFocusedIndexChange={onSlashIdxChange}
          onSelect={onExecuteSlash}
          onClose={onSlashDismiss}
          anchor={composerBoxRef}
        />

        <div
          ref={composerBoxRef}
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
          className={`ut-composer px-4 pt-3.5 pb-2.5 flex flex-col gap-2.5 ${
            dragActive ? 'ring-2 ring-[var(--accent)]/50 border-[var(--accent)]' : ''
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
                    <div className="truncate text-xs font-medium text-[var(--ink-primary)]">{att.name}</div>
                    <div className="text-xs text-[var(--ink-tertiary)] ut-num">{fmtBytes(att.size)}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除附件 ${att.name}`}
                    onClick={() => onRemoveAttachment(att.id)}
                    className="p-0.5 rounded-[var(--r-micro)] text-[var(--ink-tertiary)] hover:text-[var(--status-danger)] shrink-0"
                  >
                    <Icon name="close" size={12} />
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
            placeholder="说一句当下要办的事，粘贴截图或输入 / …"
            className="w-full bg-transparent text-[length:var(--text-body-size)] leading-[1.55] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none resize-none min-h-[40px] max-h-[180px]"
          />
          <div data-testid="composer-toolbar" className="flex items-center justify-between gap-2 flex-nowrap">
            {/* Left: borderless ghost input tools (zero pill clutter) */}
            <div className="flex items-center gap-0.5 min-w-0">
              <button
                type="button"
                data-testid="composer-attach"
                onClick={() => fileInputRef.current?.click()}
                aria-label="添加附件"
                title="添加图片或文件（支持直接粘贴截图 / 拖入）"
                className={`h-8 rounded-lg inline-flex items-center justify-center gap-1 text-[13px] transition-colors shrink-0 ${
                  attachments.length > 0
                    ? 'px-2 bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'w-8 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon name="paperclip" size={16} />
                {attachments.length > 0 ? <span className="text-xs ut-num">{attachments.length}</span> : null}
              </button>
              <button
                type="button"
                data-testid="thinking-toggle"
                aria-pressed={thinking}
                onClick={() => onToggleThinking(!thinking)}
                title={thinking ? '深度思考已开启（点击关闭）' : '点击开启深度思考'}
                className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                  thinking
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon name="sparkle" size={15} />
                <span>思考</span>
              </button>
            </div>

            {/* Right: quiet model selector + unified circular Send/Stop action */}
            <div className="flex items-center gap-1.5 shrink-0">
              <TierSwitcher
                tier={selectedTier}
                onChangeTier={onChangeTier}
                tiers={tierOptions}
                thinking={thinking}
                onToggleThinking={onToggleThinking}
                onOpenModels={() => onOpenSettings('models')}
                isAgyHarness={isAgyHarness}
                easeOn={easeOn}
                easeBusy={Boolean(easeBusy)}
                onToggleEase={() => void actions.setEase(!easeOn)}
                hideThinkingToggle
              />
              {activeRun && !canSend ? (
                <button
                  type="button"
                  data-testid="stop-run"
                  aria-label="停止生成"
                  title="停止生成"
                  onClick={() => void actions.stopRun(activeRun.id)}
                  className="w-8 h-8 rounded-full bg-[var(--ink-primary)] text-[var(--bg-surface)] hover:opacity-85 active:scale-[0.97] transition-[opacity,transform] inline-flex items-center justify-center shrink-0"
                >
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-current" />
                </button>
              ) : (
                <>
                  {activeRun ? (
                    <button
                      type="button"
                      data-testid="stop-run"
                      aria-label="停止当前生成"
                      title="停止当前生成"
                      onClick={() => void actions.stopRun(activeRun.id)}
                      className="w-8 h-8 rounded-full border border-[var(--border-strong)] text-[var(--status-danger)] hover:bg-[var(--status-danger-bg)] transition-colors inline-flex items-center justify-center shrink-0"
                    >
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-current" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-testid="chat-send"
                    aria-label={activeRun ? '排队发送' : '发送'}
                    disabled={!canSend}
                    onClick={onSend}
                    className="ut-btn-primary w-8 h-8 !rounded-full flex items-center justify-center shrink-0"
                    title={activeRun ? `排队发送 (${prefs.sendKey === 'enter' ? 'Enter' : '⌘Enter'})` : sendTooltip}
                  >
                    <Icon name="send" size={15} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
