import { useEffect, useState } from 'react'
import type { z } from 'zod'
import type { SecretsRes } from '../../../../../../protocol/api/itself.ts'
import { w5 } from '../../../conn/client.ts'
import { isComposingKey } from '../../../../../shared/src/render/ime.ts'
import { EmptyCard, SettingsPageHeader, SettingsRow, SettingsSection, StatusPill, toast } from '../../../components/ui.tsx'
import { RefusalBanner, useTarget } from '../../../lib/runtime.tsx'
import { useHubGet } from '../../../lib/workbench.ts'

type SecretsData = z.infer<typeof SecretsRes>

// ── 4. Write-Only Secrets Pane (with jump-highlight) ─────────────────────────────────────────────────────

export function SecretsPane({ highlightSecret }: { highlightSecret?: string | null }) {
  const { data, loading, reload } = useHubGet<SecretsData>('/api/v1/secrets')
  const [editingName, setEditingName] = useState<string | null>(highlightSecret ?? null)
  const [secretVal, setSecretVal] = useState('')
  const [customName, setCustomName] = useState('')
  const [customVal, setCustomVal] = useState('')
  const [secretErr, setSecretErr] = useState<string | null>(null)
  const { busy: editBusy, refusal: editRefusal } = useTarget(editingName ? `secret:${editingName}` : null)

  useEffect(() => {
    if (highlightSecret) {
      setEditingName(highlightSecret)
      setCustomName(highlightSecret)
    }
  }, [highlightSecret])

  const submitSecret = async (name: string, val: string, clearFn: () => void) => {
    if (!name.trim() || !val) return
    const trimmed = name.trim().toUpperCase()
    setSecretErr(null)
    clearFn() // Immediately drop secret value from React state before awaiting network
    const r = await w5.setSecret(trimmed, val)
    if (r.ok) {
      toast.success(`已安全写入 ${trimmed}（仅存主节点 secrets.env，客户端不保留明文）`)
      setEditingName(null)
      reload()
    } else {
      const msg = r.error || `写入密钥 ${trimmed} 失败`
      setSecretErr(msg)
      toast.error(msg)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="密钥管理（只写）"
        description="遵循「密钥只写不读」底线：主节点只返回名称与使用方，永不回显值；提交后本地内存立即清零。"
      />

      {secretErr ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
          {secretErr}
        </div>
      ) : null}
      <RefusalBanner op={editRefusal} />

      <SettingsSection title="已登记密钥">
        {loading && !data ? (
          <div className="p-4 text-xs text-[var(--ink-tertiary)]">加载密钥清单…</div>
        ) : !data?.secrets.length ? (
          <div className="p-5">
            <EmptyCard icon="key" title="暂无已登记密钥" description="当模型端点或信息源插件引用了密钥名称时，会集中列在这里。" />
          </div>
        ) : (
          data.secrets.map((s) => {
            const isHighlighted = highlightSecret === s.name
            return (
              <SettingsRow
                key={s.name}
                icon="key"
                className={isHighlighted ? 'bg-[var(--accent-soft)]/35' : ''}
                title={<span className="font-mono text-[13px]">{s.name}</span>}
                badge={
                  <StatusPill tone={s.set ? 'ok' : 'warn'} dot>
                    {s.set ? '已配置' : '未配置'}
                  </StatusPill>
                }
                description={s.used_by.length ? `使用方：${s.used_by.join('、')}` : '当前无配置项引用'}
                control={
                  s.settable ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setEditingName(editingName === s.name ? null : s.name); setSecretVal('') }}
                        className="ut-btn-sec px-2.5 py-1 text-xs"
                      >
                        {s.set ? '更新' : '设置'}
                      </button>
                      {s.set ? (
                        <button
                          type="button"
                          onClick={() =>
                            void w5.clearSecret(s.name).then((r) => {
                              if (r.ok) {
                                toast.message(`已清除密钥 ${s.name}`)
                                reload()
                              } else {
                                toast.error(r.error || `清除密钥 ${s.name} 失败`)
                              }
                            })
                          }
                          className="ut-btn-ghost px-2 py-1 text-xs text-[var(--status-danger)]"
                        >
                          清除
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <StatusPill tone="neutral">仅主节点 CLI 修改</StatusPill>
                  )
                }
              >
                {editingName === s.name ? (
                  <div className="flex gap-2">
                    <input
                      type="password"
                      autoComplete="off"
                      value={secretVal}
                      onChange={(e) => setSecretVal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) {
                          void submitSecret(s.name, secretVal, () => setSecretVal(''))
                        }
                      }}
                      placeholder={`粘贴 ${s.name} 的值（回车写入）…`}
                      className="flex-1 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--accent)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={Boolean(editBusy) || !secretVal}
                      onClick={() => void submitSecret(s.name, secretVal, () => setSecretVal(''))}
                      className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium shrink-0"
                    >
                      写入
                    </button>
                  </div>
                ) : null}
              </SettingsRow>
            )
          })
        )}
      </SettingsSection>

      <SettingsSection title="写入新密钥" description="名称须为大写字母、数字与下划线（如 OPENAI_API_KEY）。">
        <div className="p-4 flex flex-wrap gap-2">
          <input
            type="text"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="名称（如 JIRA_TOKEN）"
            className="w-52 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs uppercase focus:outline-none focus:border-[var(--accent)]"
          />
          <input
            type="password"
            autoComplete="off"
            value={customVal}
            onChange={(e) => setCustomVal(e.target.value)}
            placeholder="密钥值（提交后立即清空）"
            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            disabled={!customName.trim() || !customVal}
            onClick={() => void submitSecret(customName, customVal, () => { setCustomName(''); setCustomVal('') })}
            className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
          >
            安全写入
          </button>
        </div>
      </SettingsSection>
    </div>
  )
}
