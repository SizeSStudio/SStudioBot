import { useState } from 'react'
import type { SavedModelProfileSummary } from '../../../../../shared/src/bridge.ts'
import { StatusPill } from '../../../components/ui.tsx'
import { Icon } from '../../../lib/icons.tsx'
import { fmtTime } from '../../../lib/runtime.tsx'

export function ModelVaultCard({
  vaultProfiles,
  needsRestoreBanner,
  vaultBusy,
  saving,
  onRestore,
  onRemove,
}: {
  vaultProfiles: SavedModelProfileSummary[]
  needsRestoreBanner: boolean
  vaultBusy: boolean
  saving: boolean
  onRestore: (profileId: string) => void
  onRemove: (profileId: string) => void
}) {
  const [vaultManageOpen, setVaultManageOpen] = useState(false)

  if (vaultProfiles.length === 0) return null

  if (needsRestoreBanner) {
    const top = vaultProfiles[0]!
    const firstEp = top.endpoints[0]?.name || top.label
    const tierCount = Object.keys(top.tiers).length
    return (
      <div
        data-testid="model-vault-restore-card"
        className="rounded-[var(--r-card)] border border-[var(--accent)]/35 bg-[var(--accent-soft)]/40 p-4 flex flex-col gap-3"
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Icon name="key" size={15} className="text-[var(--accent)] shrink-0" />
              <span className="text-[14px] font-semibold text-[var(--ink-primary)]">
                检测到本机已保存的模型档案（{firstEp}{tierCount > 0 ? ` · ${tierCount} 档` : ''}）
              </span>
              <StatusPill tone="accent">Keychain 加密</StatusPill>
            </div>
            <p className="text-xs text-[var(--ink-secondary)] mt-1 leading-relaxed">
              升级客户端、重装或切换主节点后无需重新填写供应商地址与 API Key，一键即可将全部接入点、档位与加密密钥恢复到当前主节点。
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="model-vault-restore-btn"
              disabled={vaultBusy || saving}
              onClick={() => onRestore(top.id)}
              className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
            >
              {vaultBusy ? '正在恢复…' : '一键恢复到当前主节点'}
            </button>
            <button
              type="button"
              disabled={vaultBusy}
              onClick={() => onRemove(top.id)}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs text-[var(--ink-tertiary)] hover:text-[var(--status-danger)]"
            >
              移除
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-secondary)]">
          {top.endpoints.map((ep) => (
            <span
              key={ep.name}
              className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono"
            >
              {ep.name} · {ep.base_url}{ep.has_secret ? ' · 含密钥' : ''}
            </span>
          ))}
          {Object.entries(top.tiers).map(([tier, cfg]) => (
            <span
              key={tier}
              className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] font-mono"
            >
              {tier}: {cfg.model}
            </span>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div
      data-testid="model-vault-saved-bar"
      className="rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex flex-col gap-2.5"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)] min-w-0">
          <Icon name="shield" size={14} className="text-[var(--status-ok)] shrink-0" />
          <span>本机已加密记住这套模型配置（升级或切主节点可一键恢复）</span>
          <StatusPill tone="neutral">{vaultProfiles.length} 份档案</StatusPill>
        </div>
        <button
          type="button"
          onClick={() => setVaultManageOpen((v) => !v)}
          className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1 shrink-0"
        >
          <span>{vaultManageOpen ? '收起' : '管理档案'}</span>
          <Icon name={vaultManageOpen ? 'chevronDown' : 'chevron'} size={12} />
        </button>
      </div>
      {vaultManageOpen ? (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
          {vaultProfiles.map((p) => {
            const tierCount = Object.keys(p.tiers).length
            return (
              <div
                key={p.id}
                className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/65 flex items-center justify-between gap-3 flex-wrap text-xs"
              >
                <div className="min-w-0 flex flex-col gap-0.5">
                  <div className="font-medium text-[var(--ink-primary)] flex items-center gap-2 flex-wrap">
                    <span>{p.label}</span>
                    <span className="text-[11px] font-normal text-[var(--ink-tertiary)]">
                      {p.endpoints.length} 端点 · {tierCount} 档 · 更新于 {fmtTime(p.savedAt)}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--ink-tertiary)] truncate">
                    {p.endpoints.map((ep) => `${ep.name} (${ep.base_url})`).join(' · ')}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={vaultBusy || saving}
                    onClick={() => onRestore(p.id)}
                    className="ut-btn-sec px-2.5 py-1 text-[11px]"
                  >
                    覆盖恢复
                  </button>
                  <button
                    type="button"
                    disabled={vaultBusy}
                    onClick={() => onRemove(p.id)}
                    className="ut-btn-ghost px-2 py-1 text-[11px] text-[var(--status-danger)]"
                  >
                    删除
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
