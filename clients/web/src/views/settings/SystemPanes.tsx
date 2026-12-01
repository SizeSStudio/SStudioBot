import { useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { FormField, FormPayload } from '../../../../../protocol/api/config-form.ts'
import type {
  ConfigListRes,
  ConfigRawRes,
  ConfigRefused,
  HealthRes,
  OverviewRes,
  SecretsRes,
  UsageRes,
} from '../../../../../protocol/api/itself.ts'
import {
  bridge,
  type BootstrapPreflight,
  type LocalHubState,
  type Pairing as BridgePairing,
  type TunnelStatus,
} from '../../../../app/src/bridge.ts'
import { actions, defaultName, pair, store, unpair, useHubMeta, usePairing, w5, writes } from '../../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../../app/src/render/ime.ts'
import { useList } from '../../../../app/src/store/hooks.ts'
import { agentsOf, nodeStatusText } from '../../../../app/src/task/status.ts'
import { display, getAt, keyPath, parseInput, setAt, visible, widenNote, type Path } from '../../../../app/src/w5/form.ts'
import {
  EmptyCard,
  ModalSheet,
  SegmentedControl,
  SelectField,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  StatusPill,
  Switch,
} from '../../components/ui.tsx'
import { Icon } from '../../lib/icons.tsx'
import { setPrefs, usePrefs, type DensityPref, type FontSizePref, type SendKeyPref } from '../../lib/prefs.ts'
import { fmtTime, RefusalBanner, useDesktopUpdater, useTarget } from '../../lib/runtime.tsx'
import { useTheme, type ThemePref } from '../../lib/theme.ts'
import { useHubGet } from '../../lib/workbench.ts'

type OverviewData = z.infer<typeof OverviewRes>
type HealthData = z.infer<typeof HealthRes>
type ConfigListData = z.infer<typeof ConfigListRes>
type ConfigRawData = z.infer<typeof ConfigRawRes>
type SecretsData = z.infer<typeof SecretsRes>
type ConfigRefusedData = z.infer<typeof ConfigRefused>

// ── 1. Appearance Pane (with Cindy/Paseo Live Interactive Mini-Chat Preview) ─────────────────────────────

export function AppearancePane() {
  const { pref, resolved, setPref } = useTheme()
  const prefs = usePrefs()
  const upd = useDesktopUpdater()

  const themes: { id: ThemePref; title: string; subtitle: string; previewBg: string; previewAccent: string }[] = [
    { id: 'light', title: '素瓷靛水（浅色）', subtitle: '清净瓷白画布 · 靛青墨色强调', previewBg: '#F4F6F8', previewAccent: '#1B4B6B' },
    { id: 'dark', title: '寒山银墨（深色）', subtitle: '低眩寒墨画布 · 银霜青强调', previewBg: '#0E1115', previewAccent: '#63ACE0' },
    { id: 'system', title: '跟随系统', subtitle: '自动同步 macOS 外观模式', previewBg: 'linear-gradient(135deg, #F4F6F8 50%, #0E1115 50%)', previewAccent: '#1B4B6B' },
  ]

  const previewFontSize = prefs.fontSize === 'compact' ? '12px' : prefs.fontSize === 'comfortable' ? '14px' : '13px'
  const previewGap = prefs.density === 'compact' ? 'gap-1.5' : 'gap-2.5'

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="外观与排版"
        description="实时预览并调整 UnTread 桌面工作台的主题色板、字号、排版密度与消息发送方式。"
      />

      {/* Live Interactive Mini-Chat Preview (Cindy / Paseo pattern) */}
      <div className="ut-card overflow-hidden">
        <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)]/80 flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
          <span>实时界面预览 · {resolved === 'dark' ? '寒山银墨' : '素瓷靛水'}</span>
          <span className="font-mono">
            {prefs.fontSize} · {prefs.density} · {prefs.sendKey === 'enter' ? 'Enter 发送' : '⌘Enter 发送'}
          </span>
        </div>
        <div className={`p-4 bg-[var(--bg-canvas)] flex flex-col ${previewGap}`}>
          <div className="flex justify-end">
            <div
              style={{
                background: 'var(--user-bubble-bg)',
                color: 'var(--user-bubble-ink)',
                fontSize: previewFontSize,
              }}
              className="px-3 py-1.5 rounded-[var(--r-card)] max-w-[78%] leading-relaxed shadow-[var(--shadow-sm)]"
            >
              帮我把飞书群聊里的跟进事项归到这周主线里，先别对外回复。
            </div>
          </div>
          <div style={{ fontSize: previewFontSize }} className="text-[var(--ink-primary)] leading-relaxed max-w-[85%]">
            已经归入「本周主线」，待回复的 2 条草稿已放进 <strong className="font-semibold">办事 · 等你点头</strong>，等你确认后再发出。
          </div>
          <div className="ut-composer px-3 py-1.5 flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
            <span>说一句当下要办的事…</span>
            <span className="ut-kbd">{prefs.sendKey === 'enter' ? '↵' : '⌘↵'}</span>
          </div>
        </div>
      </div>

      {/* Theme Selector */}
      <SettingsSection title="主题配色" description="基于 UnTread Visual Spec v1.1 阴阳相济双模色板。">
        <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {themes.map((t) => {
            const active = pref === t.id
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`theme-card-${t.id}`}
                onClick={() => setPref(t.id)}
                className={`rounded-[var(--r-card)] border p-3 text-left flex flex-col gap-2 transition-all ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/35 ring-1 ring-[var(--accent)]/30'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div
                  className="h-12 rounded-[var(--r-inset)] border border-[var(--border-subtle)] p-2 flex items-end justify-between"
                  style={{ background: t.previewBg }}
                >
                  <span className="w-7 h-2 rounded-full" style={{ background: t.previewAccent }} />
                  {active ? (
                    <span className="w-4 h-4 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center">
                      <Icon name="check" size={10} />
                    </span>
                  ) : null}
                </div>
                <div>
                  <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{t.title}</div>
                  <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">{t.subtitle}</div>
                </div>
              </button>
            )
          })}
        </div>
      </SettingsSection>

      {/* Typography & Interaction Rows */}
      <SettingsSection title="排版与输入习惯">
        <SettingsRow
          title="正文字号"
          description="调整对话流与长文 Markdown 的阅读字号。"
          control={
            <SegmentedControl<FontSizePref>
              value={prefs.fontSize}
              onChange={(fontSize) => setPrefs({ fontSize })}
              options={[
                { value: 'compact', label: '紧凑' },
                { value: 'default', label: '标准' },
                { value: 'comfortable', label: '舒展' },
              ]}
            />
          }
        />
        <SettingsRow
          title="界面密度"
          description="紧凑模式在同屏展示更多消息与条目；舒展模式留白更柔和。"
          control={
            <SegmentedControl<DensityPref>
              value={prefs.density}
              onChange={(density) => setPrefs({ density })}
              options={[
                { value: 'compact', label: '紧凑' },
                { value: 'comfortable', label: '舒展' },
              ]}
            />
          }
        />
        <SettingsRow
          title="发送快捷键"
          description="均已内置中文输入法（IME）防误触保护，选词回车不会误发。"
          control={
            <SegmentedControl<SendKeyPref>
              value={prefs.sendKey}
              onChange={(sendKey) => setPrefs({ sendKey })}
              options={[
                { value: 'enter', label: 'Enter 发送' },
                { value: 'mod-enter', label: '⌘Enter 发送' },
              ]}
            />
          }
        />
      </SettingsSection>

      {/* Desktop Updater */}
      {bridge?.updater ? (
        <SettingsSection title="应用更新">
          <SettingsRow
            icon="refresh"
            title="桌面客户端版本"
            badge={upd.state ? <StatusPill tone="neutral">v{upd.state.currentVersion}</StatusPill> : null}
            description={
              upd.state
                ? `当前状态：${upd.state.status} · 更新包经 SHA-256 校验后在本地替换`
                : '从 GitHub Releases 检查签名与 SHA-256 校验包'
            }
            control={
              <button type="button" onClick={upd.check} className="ut-btn-sec px-3 py-1.5 text-xs">
                检查更新
              </button>
            }
          />
        </SettingsSection>
      ) : null}
    </div>
  )
}

// ── 2. Shortcuts Pane ────────────────────────────────────────────────────────────────────────────────────

export function ShortcutsPane() {
  const groups: { title: string; items: [string, string][] }[] = [
    {
      title: '全局导航',
      items: [
        ['⌘K', '打开快速命令面板（搜索对话、事项、设置与主题）'],
        ['⌘1 ~ ⌘4', '直达四大工作台：对话 / 办事 / 回看 / 自己'],
        ['⌘,', '打开设置中心'],
      ],
    },
    {
      title: '工作台布局',
      items: [
        ['⌘B', '折叠 / 展开左侧导航栏（折叠后贴左边缘悬浮预览）'],
        ['⌘\\', '显示 / 隐藏右侧实时检查器'],
        ['⌘N', '新建一条对话线程'],
        ['ESC', '关闭浮层、清空右侧选中项或退出命令面板'],
      ],
    },
    {
      title: '对话与编辑',
      items: [
        ['Enter / ⌘Enter', '按外观偏好发送当前消息（自动跳过中文输入法选词）'],
        ['⇧Enter', '在输入框内插入换行'],
      ],
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="快捷键与操作"
        description="全键盘工作流支持；双击左右分栏拖拽线可瞬间恢复默认栏宽。"
      />
      {groups.map((g) => (
        <SettingsSection key={g.title} title={g.title}>
          {g.items.map(([k, desc]) => (
            <SettingsRow key={k} title={desc} control={<kbd className="ut-kbd">{k}</kbd>} />
          ))}
        </SettingsSection>
      ))}
    </div>
  )
}

// ── 3. Status & Weekly Health Pane ───────────────────────────────────────────────────────────────────────

export function StatusPane() {
  const hubMeta = useHubMeta()
  const { data: ov, loading: ovLoading, reload: reloadOv } = useHubGet<OverviewData>('/api/v1/overview')
  const { data: usage, reload: reloadUsage } = useHubGet<UsageRes>('/api/v1/usage', { days: '14' })
  const { data: health, reload: reloadHealth } = useHubGet<HealthData>('/api/v1/health', { weeks: '6' })

  const topModels = useMemo(() => {
    if (!usage?.by_model) return []
    const entries = Object.entries(usage.by_model).sort((a, b) => b[1].cost - a[1].cost).slice(0, 8)
    const maxCost = Math.max(0.0001, ...entries.map(([, s]) => s.cost))
    return entries.map(([model, sum]) => ({ model, sum, pct: Math.max(4, Math.round((sum.cost / maxCost) * 100)) }))
  }, [usage])

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="运行状态与周体检"
        description="实时监控主节点健康探针、近 14 天模型费用分布与自我改进周体检指标。"
        actions={
          <div className="flex items-center gap-2">
            {hubMeta ? (
              <StatusPill tone="neutral" dot>
                <span className="font-mono">Hub {hubMeta.hub_sha.slice(0, 7)}</span>
              </StatusPill>
            ) : null}
            <button
              type="button"
              onClick={() => { reloadOv(); reloadUsage(); reloadHealth() }}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              <Icon name="refresh" size={12} />
              <span>刷新</span>
            </button>
          </div>
        }
      />

      {ovLoading && !ov ? (
        <div className="text-xs text-[var(--ink-tertiary)]">加载主节点状态…</div>
      ) : !ov ? (
        <EmptyCard icon="server" title="尚未连上主节点" description="完成配对并建立 Noise NK 通道后，这里会实时展示主节点健康与用量。" />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">今日花费</div>
              <div className="text-[20px] font-semibold ut-num mt-0.5">${ov.today.cost.toFixed(3)}</div>
              <div className="text-[11px] text-[var(--ink-tertiary)] ut-num mt-0.5">
                {ov.today.budget != null ? `预算 $${ov.today.budget.toFixed(2)}` : '未设上限'} · {ov.today.calls} 次
              </div>
            </div>
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">实时运行</div>
              <div className="text-[20px] font-semibold ut-num mt-0.5">{ov.running.runs + ov.running.tasks}</div>
              <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">
                对话 {ov.running.runs} · 节点任务 {ov.running.tasks}
              </div>
            </div>
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">待审批 & 主动消息</div>
              <div className="text-[20px] font-semibold ut-num mt-0.5">{ov.today.approvals_pending}</div>
              <div className="text-[11px] text-[var(--ink-tertiary)] mt-0.5">
                主动 {ov.today.proactive}{ov.today.proactive_cap != null ? ` / ${ov.today.proactive_cap}` : ''}
              </div>
            </div>
            <div className="ut-card p-3.5">
              <div className="text-[11px] text-[var(--ink-tertiary)]">记忆库</div>
              <div className="text-[20px] font-semibold ut-num mt-0.5">{ov.memory.pages} 页</div>
              <div className="text-[11px] text-[var(--ink-tertiary)] truncate mt-0.5">
                {ov.memory.last_commit ? ov.memory.last_commit.subject : '暂无提交'}
              </div>
            </div>
          </div>

          <SettingsSection title="服务与通道健康探针">
            {ov.health.length === 0 ? (
              <div className="p-4 text-xs text-[var(--ink-tertiary)]">无健康检查条目</div>
            ) : (
              ov.health.map((h) => (
                <SettingsRow
                  key={h.name}
                  title={<span className="font-mono text-[13px]">{h.name}</span>}
                  badge={<StatusPill tone={h.ok ? 'ok' : 'danger'} dot>{h.ok ? '正常' : '异常'}</StatusPill>}
                  description={h.detail || undefined}
                  control={<span className="text-[11px] text-[var(--ink-tertiary)] ut-num">{fmtTime(h.at)}</span>}
                />
              ))
            )}
          </SettingsSection>

          {topModels.length > 0 ? (
            <SettingsSection title="近 14 天模型用量分布">
              {topModels.map(({ model, sum, pct }) => (
                <div key={model} className="px-4 py-3 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono font-medium text-[var(--ink-primary)] truncate">{model}</span>
                    <div className="flex items-center gap-3 ut-num text-[var(--ink-secondary)] shrink-0">
                      <span>{sum.calls} 次</span>
                      <span>{Math.round((sum.input_tokens + sum.output_tokens) / 1000)}k tok</span>
                      <span className="font-semibold text-[var(--ink-primary)]">${sum.cost.toFixed(3)}</span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-track)] overflow-hidden">
                    <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              ))}
            </SettingsSection>
          ) : null}

          {health && health.metrics.length > 0 && health.weeks.length > 0 ? (
            <SettingsSection title="周体检趋势" description="供自我改进机制对照的真实周度指标。">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[var(--bg-subtle)]/70 border-b border-[var(--border-subtle)] text-[var(--ink-secondary)]">
                    <tr>
                      <th className="px-4 py-2 font-medium">指标</th>
                      {health.weeks.slice(-5).map((w) => (
                        <th key={w.week} className="px-3 py-2 font-mono font-medium text-right">{w.week}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {health.metrics.map((m) => (
                      <tr key={m.key}>
                        <td className="px-4 py-2 text-[var(--ink-primary)]">{m.label}</td>
                        {health.weeks.slice(-5).map((w) => (
                          <td key={w.week} className="px-3 py-2 text-right font-mono ut-num text-[var(--ink-secondary)]">
                            {w.values[m.key] ?? '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SettingsSection>
          ) : null}
        </>
      )}
    </div>
  )
}

// ── 4. Write-Only Secrets Pane (with jump-highlight) ─────────────────────────────────────────────────────

export function SecretsPane({ highlightSecret }: { highlightSecret?: string | null }) {
  const { data, loading, reload } = useHubGet<SecretsData>('/api/v1/secrets')
  const [editingName, setEditingName] = useState<string | null>(highlightSecret ?? null)
  const [secretVal, setSecretVal] = useState('')
  const [customName, setCustomName] = useState('')
  const [customVal, setCustomVal] = useState('')
  const [feedback, setFeedback] = useState<string | null>(null)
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
    setFeedback(null)
    clearFn() // Immediately drop secret value from React state before awaiting network
    const r = await w5.setSecret(trimmed, val)
    if (r.ok) {
      setFeedback(`已安全写入 ${trimmed}（仅存主节点 secrets.env，客户端不保留明文）`)
      setEditingName(null)
      reload()
    } else {
      setSecretErr(r.error || `写入密钥 ${trimmed} 失败`)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="密钥管理（只写）"
        description="遵循「密钥只写不读」底线：主节点只返回名称与使用方，永不回显值；提交后本地内存立即清零。"
      />

      {feedback ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)]">
          {feedback}
        </div>
      ) : null}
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
                          onClick={() => void w5.clearSecret(s.name).then((r) => { if (r.ok) reload() })}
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

// ── 5. Host Mode, VPS Migration & Devices Pane ───────────────────────────────────────────────────────────

const PROVISION_CONFIRM_PHRASE = 'INITIALIZE EMPTY UNTREAD INSTANCE'
const PROVISION_CONFIRM_LEGACY = 'INITIALIZE EMPTY SSBOT INSTANCE'
const PROVISION_STEPS = ['clone', 'hub', 'relay', 'link', 'pair', 'tunnel', 'connecting'] as const
const MIGRATE_STEPS: { id: string; label: string }[] = [
  { id: 'stop_local', label: '停本机落盘' },
  { id: 'preflight', label: '环境预检' },
  { id: 'upload', label: '加密传输' },
  { id: 'hub', label: '装 Hub' },
  { id: 'relay', label: '装 Relay' },
  { id: 'link', label: '配置中继' },
  { id: 'verify', label: '校验主密钥一致' },
  { id: 'tunnel', label: '建立隧道' },
  { id: 'connecting', label: '无缝切换' },
]

function isValidProvisionConfirm(v: string): boolean {
  const t = v.trim()
  return t === PROVISION_CONFIRM_PHRASE || t === PROVISION_CONFIRM_LEGACY
}

function localStateLabel(
  st: LocalHubState['state'] | undefined,
  managedBy?: LocalHubState['managedBy'],
): { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' } {
  switch (st) {
    case 'running':
      return { label: managedBy === 'launchd' ? 'launchd 常驻中' : '运行中', tone: 'ok' }
    case 'starting':
      return { label: '启动中…', tone: 'warn' }
    case 'error':
      return { label: '异常', tone: 'danger' }
    default:
      return { label: '已停止', tone: 'neutral' }
  }
}

export function DevicesPane() {
  const pairing = usePairing()
  const hubMeta = useHubMeta()
  const devices = useList(store, 'device')
  const nodes = useList(store, 'node')

  const localHub = bridge?.localHub
  const migrateLocalFn = bridge?.bootstrap?.migrateLocal

  const [pairMeta, setPairMeta] = useState<BridgePairing | null>(null)
  const [localStatus, setLocalStatus] = useState<LocalHubState | null>(null)
  const [localBusy, setLocalBusy] = useState(false)
  const [localMsg, setLocalMsg] = useState<string | null>(null)
  const [localErr, setLocalErr] = useState<string | null>(null)

  const [inviteCode, setInviteCode] = useState<string | null>(null)
  const [pairInput, setPairInput] = useState('')
  const [devName, setDevName] = useState(() => defaultName())
  const [pairErr, setPairErr] = useState<string | null>(null)

  // Local → VPS 7×24 Migration state
  const [migHost, setMigHost] = useState('')
  const [migPreflightHost, setMigPreflightHost] = useState('')
  const [migPreflight, setMigPreflight] = useState<BootstrapPreflight | null>(null)
  const [migBusy, setMigBusy] = useState(false)
  const [migStep, setMigStep] = useState<string | null>(null)
  const [migErr, setMigErr] = useState<string | null>(null)
  const [migBackupDir, setMigBackupDir] = useState<string | null>(null)

  // Secondary VPS SSH Bootstrap wizard (takeover / provision / upgrade / restart)
  const [sshHost, setSshHost] = useState('')
  const [preflight, setPreflight] = useState<BootstrapPreflight | null>(null)
  const [sshErr, setSshErr] = useState<string | null>(null)
  const [sshMsg, setSshMsg] = useState<string | null>(null)
  const [sshBusy, setSshBusy] = useState(false)
  const [sshStep, setSshStep] = useState<string | null>(null)
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null)
  const [provisionOpen, setProvisionOpen] = useState(false)
  const [provisionConfirm, setProvisionConfirm] = useState('')
  const [secondaryVpsOpen, setSecondaryVpsOpen] = useState(false)

  // Track which bootstrap flow currently owns progress events
  const [activeOp, setActiveOp] = useState<'migrate' | 'secondary' | null>(null)

  useEffect(() => {
    if (!pairing) {
      setPairMeta(null)
      return
    }
    setPairMeta(pairing)
    if (!bridge?.pair) return
    let alive = true
    void bridge.pair.current().then((p) => {
      if (alive && p) {
        setPairMeta(p)
        if (p.host) setSshHost((prev) => prev || p.host || '')
      }
    }).catch(() => {})
    return () => { alive = false }
  }, [pairing?.device_id, pairing?.relay])

  useEffect(() => {
    if (!localHub) return
    void localHub.status().then(setLocalStatus).catch(() => {})
    return localHub.onStatus(setLocalStatus)
  }, [localHub])

  useEffect(() => {
    const bs = bridge?.bootstrap
    if (!bs) return
    void bs.tunnelStatus().then((t) => {
      setTunnel(t)
      if (t.host) setSshHost((prev) => prev || t.host || '')
    }).catch(() => {})
    const offTunnel = bs.onTunnelStatus?.((t) => {
      setTunnel(t)
      if (t.host) setSshHost((prev) => prev || t.host || '')
    })
    return () => {
      offTunnel?.()
    }
  }, [])

  useEffect(() => {
    const bs = bridge?.bootstrap
    if (!bs) return
    return bs.onProgress((step) => {
      if (activeOp === 'migrate') setMigStep(step)
      else setSshStep(step)
    })
  }, [activeOp])

  const isLocalMode = Boolean(pairing && pairMeta?.mode === 'local')
  const isRemoteMode = Boolean(pairing && !isLocalMode)
  const remoteHost = pairMeta?.host || tunnel?.host || sshHost.trim() || ''
  const hasLocalOrData =
    isLocalMode || Boolean(localStatus && (localStatus.state === 'running' || localStatus.hasExistingData))

  const restartLocalHub = async () => {
    if (!localHub || localBusy) return
    setLocalBusy(true); setLocalErr(null); setLocalMsg(null)
    const r = await localHub.restart()
    setLocalBusy(false)
    if (!r.ok) setLocalErr(r.error)
    else setLocalMsg('本机主节点已重启')
  }

  const startLocalHub = async () => {
    if (!localHub || localBusy) return
    setLocalBusy(true); setLocalErr(null); setLocalMsg(null)
    const r = await localHub.startAndPair()
    setLocalBusy(false)
    if (!r.ok) setLocalErr(r.error)
  }

  // Migration preflight + execute
  const runMigratePreflight = async () => {
    const target = migHost.trim()
    if (!bridge?.bootstrap || !target) return
    setMigBusy(true); setMigErr(null); setMigBackupDir(null); setMigStep(null)
    const r = await bridge.bootstrap.preflight({ host: target })
    setMigBusy(false)
    if (r.ok) {
      setMigPreflight(r)
      setMigPreflightHost(target)
    } else {
      setMigPreflight(null)
      setMigPreflightHost('')
      setMigErr('error' in r ? r.error : '目标服务器预检失败')
    }
  }

  const migPreflightValid = migPreflight !== null && migPreflightHost === migHost.trim()
  const migChecks = migPreflightValid
    ? [
        { label: `Linux 系统（${migPreflight.os}）`, ok: migPreflight.os.toLowerCase().includes('linux') },
        { label: `Node ≥ 24（${migPreflight.node ?? '未安装'}）`, ok: (migPreflight.nodeMajor ?? 0) >= 24 },
        { label: 'sudo 免密权限', ok: migPreflight.sudo },
        { label: 'systemd 服务管理', ok: migPreflight.systemd },
        { label: `无已有主节点实例（${migPreflight.data}）`, ok: migPreflight.data === 'absent' },
      ]
    : []
  const migReady = migChecks.length > 0 && migChecks.every((c) => c.ok)

  const runMigrateLocal = async () => {
    const target = migHost.trim()
    if (!migrateLocalFn || !target || !migReady || migBusy) return
    setActiveOp('migrate')
    setMigBusy(true); setMigErr(null); setMigBackupDir(null); setMigStep('stop_local')
    const r = await migrateLocalFn({ host: target })
    setMigBusy(false)
    setActiveOp(null)
    if (!r.ok) {
      setMigErr(r.error)
      return
    }
    setMigStep('connecting')
    setMigBackupDir(r.backupDir)
    void localHub?.status().then(setLocalStatus).catch(() => {})
    void bridge?.bootstrap?.tunnelStatus().then(setTunnel).catch(() => {})
  }

  // Secondary VPS operations
  const runPreflight = async () => {
    if (!bridge?.bootstrap || !sshHost.trim()) return
    setActiveOp('secondary')
    setSshBusy(true); setSshErr(null); setSshMsg(null)
    const r = await bridge.bootstrap.preflight({ host: sshHost.trim() })
    setSshBusy(false); setActiveOp(null)
    if (r.ok) setPreflight(r)
    else setSshErr('error' in r ? r.error : '检查失败')
  }

  const connectExisting = async () => {
    if (!bridge?.bootstrap || !sshHost.trim()) return
    setActiveOp('secondary')
    setSshBusy(true); setSshErr(null); setSshMsg(null); setSshStep(null)
    const r = await bridge.bootstrap.connectExisting({ host: sshHost.trim() })
    setSshBusy(false); setActiveOp(null)
    if (!r.ok) setSshErr(r.error)
    else setSshMsg('已建立回环隧道并接管远端主节点')
  }

  const runProvision = async () => {
    if (!bridge?.bootstrap || !sshHost.trim()) return
    if (!isValidProvisionConfirm(provisionConfirm)) {
      setSshErr(`请准确输入确认口令：${PROVISION_CONFIRM_PHRASE}`)
      return
    }
    setProvisionOpen(false)
    setActiveOp('secondary')
    setSshBusy(true); setSshErr(null); setSshMsg(null); setSshStep('clone')
    const r = await bridge.bootstrap.provision({ host: sshHost.trim() }, provisionConfirm.trim())
    setSshBusy(false); setActiveOp(null)
    if (!r.ok) {
      setSshErr(r.error)
      return
    }
    setProvisionConfirm('')
    setSshMsg('全新 VPS 已安装主节点、建立回环隧道并完成本机配对')
    void bridge.bootstrap.tunnelStatus().then(setTunnel).catch(() => {})
    void bridge.bootstrap.preflight({ host: sshHost.trim() }).then((p) => {
      if (p.ok) setPreflight(p)
    }).catch(() => {})
  }

  const runUpgrade = async (hostOverride?: string) => {
    const target = (hostOverride ?? sshHost).trim()
    if (!bridge?.bootstrap?.upgrade || !target) return
    setActiveOp('secondary')
    setSshBusy(true); setSshErr(null); setSshMsg(null); setSshStep('hub')
    const r = await bridge.bootstrap.upgrade({ host: target })
    setSshBusy(false); setActiveOp(null)
    if (!r.ok) {
      setSshErr(r.error)
      return
    }
    setSshMsg('远端主节点已拉取最新代码并重启服务')
    void bridge.bootstrap.preflight({ host: target }).then((p) => {
      if (p.ok) setPreflight(p)
    }).catch(() => {})
  }

  const runRestart = async (hostOverride?: string) => {
    const target = (hostOverride ?? sshHost).trim()
    if (!bridge?.bootstrap?.restart || !target) return
    setActiveOp('secondary')
    setSshBusy(true); setSshErr(null); setSshMsg(null); setSshStep('hub')
    const r = await bridge.bootstrap.restart({ host: target })
    setSshBusy(false); setActiveOp(null)
    if (!r.ok) {
      setSshErr(r.error)
      return
    }
    setSshMsg('远端主节点服务已重启')
    void bridge.bootstrap.preflight({ host: target }).then((p) => {
      if (p.ok) setPreflight(p)
    }).catch(() => {})
  }

  const [inviteErr, setInviteErr] = useState<string | null>(null)
  const [inviteCopied, setInviteCopied] = useState(false)

  const createInvite = async () => {
    setInviteErr(null)
    const r = await actions.invite()
    if (r.ok) {
      const b = r.body as { link?: string; code?: string } | null
      setInviteCode(b?.link ?? b?.code ?? null)
    } else {
      setInviteErr(r.error || '生成邀请码失败（请确认主节点已配置中继地址）')
    }
  }

  const doPair = async () => {
    if (!pairInput.trim()) return
    setPairErr(null)
    const r = await pair(pairInput.trim(), devName)
    if (!r.ok) setPairErr(r.error)
    else setPairInput('')
  }

  const localBadge = localStateLabel(localStatus?.state, localStatus?.managedBy)
  const activeMigIdx = migStep ? MIGRATE_STEPS.findIndex((s) => s.id === migStep) : -1

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="主节点与常驻迁移"
        description="本机开箱模式管理、一键迁移至 VPS 7×24 常驻或接管已有服务器。"
      />

      {/* 1. Current Run Mode Card */}
      <SettingsSection title="当前运行形态">
        {isLocalMode ? (
          <div data-testid="hub-mode-card">
            <SettingsRow
              icon="server"
              title="本机运行（开箱模式）"
              badge={
                <div className="flex items-center gap-1.5 flex-wrap">
                  <StatusPill tone={localBadge.tone} dot>{localBadge.label}</StatusPill>
                  <StatusPill tone="accent">本地回环 Noise NK</StatusPill>
                  {hubMeta ? (
                    <StatusPill tone="neutral"><span className="font-mono">Hub {hubMeta.hub_sha.slice(0, 7)}</span></StatusPill>
                  ) : null}
                </div>
              }
              description="仅在这台电脑开机且打开 UnTread 时在线；随时可用下方一键迁移升级为 Linux VPS 7×24 常驻。"
              control={
                <div className="flex items-center gap-1.5">
                  {localHub ? (
                    <button
                      type="button"
                      disabled={localBusy}
                      onClick={() => void restartLocalHub()}
                      className="ut-btn-sec px-2.5 py-1.5 text-xs"
                    >
                      {localBusy ? '重启中…' : '重启本机主节点'}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => void unpair()} className="ut-btn-ghost px-2.5 py-1.5 text-xs text-[var(--status-danger)]">
                    解除配对
                  </button>
                </div>
              }
            >
              <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/75 text-xs grid grid-cols-1 sm:grid-cols-2 gap-2 text-[var(--ink-secondary)]">
                <div className="min-w-0">
                  <span className="text-[var(--ink-tertiary)]">本机数据目录：</span>
                  <span className="font-mono text-[11px] break-all text-[var(--ink-primary)]">
                    {localStatus?.dataDir || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ink-tertiary)]">回环端口：</span>
                  <span className="font-mono text-[11px] ut-num text-[var(--ink-primary)]">
                    {localStatus?.port ? `127.0.0.1:${localStatus.port}` : pairing?.relay || '—'}
                  </span>
                </div>
              </div>
              {localMsg ? <div className="mt-2 text-xs text-[var(--status-ok)]">{localMsg}</div> : null}
              {localErr ? <div className="mt-2 text-xs text-[var(--status-danger)]">{localErr}</div> : null}
              {localStatus && localStatus.migratedBackups.length > 0 ? (
                <div className="mt-2.5 p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] text-[var(--ink-secondary)]">
                  <div className="font-medium text-[var(--ink-primary)] mb-1">历史迁移只读备份</div>
                  <div className="flex flex-col gap-0.5 font-mono text-[10.5px] text-[var(--ink-tertiary)]">
                    {localStatus.migratedBackups.map((b) => (
                      <span key={b} className="break-all">{b}</span>
                    ))}
                  </div>
                </div>
              ) : null}
            </SettingsRow>
          </div>
        ) : isRemoteMode && pairing ? (
          <div data-testid="hub-mode-card">
            <SettingsRow
              icon="shield"
              title="VPS 常驻（7×24 在线）"
              badge={
                <div className="flex items-center gap-1.5 flex-wrap">
                  <StatusPill tone="ok" dot>Noise NK</StatusPill>
                  {remoteHost ? <StatusPill tone="accent"><span className="font-mono">{remoteHost}</span></StatusPill> : null}
                  {hubMeta ? (
                    <StatusPill tone="neutral"><span className="font-mono">Hub {hubMeta.hub_sha.slice(0, 7)}</span></StatusPill>
                  ) : null}
                  {tunnel ? (
                    <StatusPill tone={tunnel.state === 'up' ? 'ok' : tunnel.state === 'error' ? 'danger' : 'neutral'} dot>
                      隧道：{tunnel.state}{tunnel.localPort ? ` :${tunnel.localPort}` : ''}
                    </StatusPill>
                  ) : null}
                </div>
              }
              description={
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono break-all">device: {pairing.device_id} · relay: {pairing.relay}</span>
                  <span className="text-[11px] text-[var(--ink-tertiary)]">
                    解除配对后可回到首屏直接启动本机开箱模式，或重新配对其他主节点。
                  </span>
                </div>
              }
              control={
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => void createInvite()} className="ut-btn-primary px-3 py-1.5 text-xs font-medium">
                    邀请新设备
                  </button>
                  {bridge?.bootstrap?.upgrade && remoteHost ? (
                    <button
                      type="button"
                      disabled={sshBusy}
                      onClick={() => void runUpgrade(remoteHost)}
                      className="ut-btn-sec px-2.5 py-1.5 text-xs"
                    >
                      升级远端主节点
                    </button>
                  ) : null}
                  {bridge?.bootstrap?.restart && remoteHost ? (
                    <button
                      type="button"
                      disabled={sshBusy}
                      onClick={() => void runRestart(remoteHost)}
                      className="ut-btn-sec px-2.5 py-1.5 text-xs"
                    >
                      重启远端主节点
                    </button>
                  ) : null}
                  <button type="button" onClick={() => void unpair()} className="ut-btn-ghost px-2.5 py-1.5 text-xs text-[var(--status-danger)]">
                    解除配对
                  </button>
                </div>
              }
            >
              {sshMsg ? <div className="text-xs text-[var(--status-ok)]">{sshMsg}</div> : null}
              {sshErr ? <div className="text-xs text-[var(--status-danger)]">{sshErr}</div> : null}
              {inviteErr ? (
                <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
                  {inviteErr}
                </div>
              ) : null}
              {inviteCode ? (
                <div className="p-3 rounded-[var(--r-inset)] bg-[var(--accent-soft)]/50 border border-[var(--accent)]/30 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold text-[var(--accent)]">一次性设备邀请码（仅在本人设备粘贴）</div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(inviteCode).then(() => {
                          setInviteCopied(true)
                          window.setTimeout(() => setInviteCopied(false), 1600)
                        })
                      }}
                      className="ut-btn-sec px-2 py-0.5 text-[11px]"
                    >
                      {inviteCopied ? '已复制' : '复制邀请码'}
                    </button>
                  </div>
                  <div className="font-mono text-xs break-all select-text text-[var(--ink-primary)]">{inviteCode}</div>
                </div>
              ) : null}
              {localStatus && localStatus.migratedBackups.length > 0 ? (
                <div className="mt-2 p-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 text-[11px] text-[var(--ink-secondary)]">
                  <div className="font-medium text-[var(--ink-primary)] mb-1">本机只读迁移备份</div>
                  <div className="flex flex-col gap-0.5 font-mono text-[10.5px] text-[var(--ink-tertiary)]">
                    {localStatus.migratedBackups.map((b) => (
                      <span key={b} className="break-all">{b}</span>
                    ))}
                  </div>
                </div>
              ) : null}
            </SettingsRow>
          </div>
        ) : (
          <div data-testid="hub-mode-card" className="divide-y divide-[var(--border-subtle)]">
            {localHub ? (
              <SettingsRow
                icon="play"
                title="在本机直接开始（开箱模式）"
                badge={<StatusPill tone="accent">免服务器</StatusPill>}
                description="在本机启动本地主节点与 SQLite，填好模型 Key 即可开聊，后续可一键迁移到 VPS。"
                control={
                  <button
                    type="button"
                    disabled={localBusy}
                    onClick={() => void startLocalHub()}
                    className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                  >
                    {localBusy
                      ? '启动中…'
                      : localStatus?.hasExistingData
                        ? '继续使用本机主节点'
                        : '立即在本机开始'}
                  </button>
                }
              >
                {localErr ? <div className="text-xs text-[var(--status-danger)]">{localErr}</div> : null}
              </SettingsRow>
            ) : null}
            <div className="p-4 flex flex-col gap-3">
              <div className="text-xs font-medium text-[var(--ink-secondary)]">或粘贴已有主节点的配对码</div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={pairInput}
                  onChange={(e) => setPairInput(e.target.value)}
                  placeholder="粘贴 untread://pair#v1.… 或 v1.…"
                  className="flex-1 min-w-[240px] px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="text"
                  value={devName}
                  onChange={(e) => setDevName(e.target.value)}
                  className="w-36 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                />
                <button type="button" onClick={() => void doPair()} className="ut-btn-primary px-4 py-1.5 text-xs font-medium">
                  配对
                </button>
              </div>
              {pairErr ? <div className="text-xs text-[var(--status-danger)]">{pairErr}</div> : null}
            </div>
          </div>
        )}
      </SettingsSection>

      {/* 2. Featured Local → VPS 7×24 One-Click Migration Wizard */}
      {bridge?.bootstrap && hasLocalOrData ? (
        <div data-testid="migrate-vps-section">
          <SettingsSection
            title="一键迁移到 VPS 7×24 常驻"
            description="把本机全部对话、记忆、惯性记录、模型配置与密钥原封不动迁到 Linux VPS，自动接管当前配对，本机保留只读备份目录。"
          >
            <SettingsRow
              icon="globe"
              title="目标 Linux 服务器（SSH 别名）"
              badge={<StatusPill tone="accent">无损迁徙 · 保留本机只读备份</StatusPill>}
              control={
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="migrate-preflight-btn"
                    disabled={migBusy || !migHost.trim()}
                    onClick={() => void runMigratePreflight()}
                    className="ut-btn-sec px-2.5 py-1.5 text-xs"
                  >
                    {migBusy && !migStep ? '预检中…' : '预检目标服务器'}
                  </button>
                  <button
                    type="button"
                    data-testid="migrate-start-btn"
                    disabled={migBusy || !migReady || !migrateLocalFn}
                    onClick={() => void runMigrateLocal()}
                    className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium disabled:opacity-45"
                  >
                    {migBusy && migStep ? '正在迁移…' : '一键迁移到 VPS 常驻'}
                  </button>
                </div>
              }
            >
              <input
                type="text"
                data-testid="migrate-ssh-host"
                value={migHost}
                onChange={(e) => setMigHost(e.target.value)}
                placeholder="例如 my-vps 或 ubuntu@your-server（读取 ~/.ssh/config）"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
              />

              {/* Preflight Checklist */}
              {migPreflightValid ? (
                <div
                  data-testid="migrate-preflight-checklist"
                  className="mt-2.5 p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/80 border border-[var(--border-subtle)] flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--ink-primary)]">目标服务器预检清单</span>
                    <StatusPill tone={migReady ? 'ok' : 'danger'} dot>
                      {migReady ? '全部通过，可一键迁移' : '存在未满足项'}
                    </StatusPill>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11.5px]">
                    {migChecks.map((item) => (
                      <div key={item.label} className="flex items-center gap-1.5">
                        <span
                          className={[
                            'inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold shrink-0',
                            item.ok
                              ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                              : 'bg-[var(--status-danger-bg)] text-[var(--status-danger)]',
                          ].join(' ')}
                        >
                          {item.ok ? '✓' : '✕'}
                        </span>
                        <span className={item.ok ? 'text-[var(--ink-secondary)]' : 'text-[var(--status-danger)]'}>
                          {item.label}
                        </span>
                      </div>
                    ))}
                  </div>
                  {migPreflight.data !== 'absent' ? (
                    <div className="text-[11px] text-[var(--status-danger)] pt-1 border-t border-[var(--border-subtle)]">
                      目标服务器已存在主节点实例（{migPreflight.data}），为防覆盖不能直接迁移；如需接管已有服务器请使用下方「接管已有 VPS 主节点」。
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Migration Progress Stepper */}
              {migStep ? (
                <div
                  data-testid="migrate-progress"
                  className="mt-2.5 p-3 rounded-[var(--r-inset)] border border-[var(--accent)]/25 bg-[var(--accent-soft)]/30 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--accent)]">
                      当前阶段：{MIGRATE_STEPS.find((s) => s.id === migStep)?.label ?? migStep}
                    </span>
                    <span className="ut-num text-[11px] text-[var(--ink-tertiary)]">
                      {Math.max(1, activeMigIdx + 1)} / {MIGRATE_STEPS.length}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {MIGRATE_STEPS.map((st, idx) => {
                      const done = activeMigIdx >= 0 && idx < activeMigIdx
                      const current = st.id === migStep
                      return (
                        <span
                          key={st.id}
                          className={[
                            'px-2 py-0.5 rounded-[var(--r-pill)] text-[10.5px] border',
                            current
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)] font-semibold'
                              : done
                                ? 'bg-[var(--status-ok-bg)] border-transparent text-[var(--status-ok)]'
                                : 'bg-[var(--bg-surface)] border-transparent text-[var(--ink-tertiary)]',
                          ].join(' ')}
                        >
                          {st.label}
                        </span>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {migBackupDir ? (
                <div
                  data-testid="migrate-success"
                  className="mt-2.5 p-3 rounded-[var(--r-inset)] bg-[var(--status-ok-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)] flex flex-col gap-1"
                >
                  <div className="font-medium">已成功迁移到 VPS 常驻并无缝接管当前配对！</div>
                  <div className="text-[11px] text-[var(--ink-secondary)]">
                    本机原数据已保留为只读备份目录：<span className="font-mono break-all text-[var(--ink-primary)]">{migBackupDir}</span>
                  </div>
                </div>
              ) : null}

              {migErr ? (
                <div className="mt-2.5 px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
                  {migErr}
                </div>
              ) : null}
            </SettingsRow>
          </SettingsSection>
        </div>
      ) : null}

      {/* 3. Secondary VPS Management: Takeover Existing VPS or Provision Empty VPS */}
      {bridge?.bootstrap ? (
        <SettingsSection
          title="接管已有 VPS 主节点 / 全新安装空 VPS"
          description="用于接管已经运行 UnTread 的服务器、在空 VPS 从零新建实例，或手动升级重启远端主节点。"
          actions={
            hasLocalOrData ? (
              <button
                type="button"
                onClick={() => setSecondaryVpsOpen((v) => !v)}
                className="ut-btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1"
              >
                <span>{secondaryVpsOpen ? '收起' : '展开高级选项'}</span>
                <Icon name={secondaryVpsOpen ? 'chevronDown' : 'chevron'} size={12} />
              </button>
            ) : undefined
          }
        >
          {!hasLocalOrData || secondaryVpsOpen ? (
            <SettingsRow
              title="SSH 目标主机"
              badge={
                tunnel ? (
                  <StatusPill tone={tunnel.state === 'up' ? 'ok' : tunnel.state === 'error' ? 'danger' : 'neutral'} dot>
                    隧道：{tunnel.state}{tunnel.localPort ? ` :${tunnel.localPort}` : ''}
                  </StatusPill>
                ) : null
              }
              control={
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" disabled={sshBusy || !sshHost.trim()} onClick={() => void runPreflight()} className="ut-btn-sec px-2.5 py-1.5 text-xs">
                    环境预检
                  </button>
                  <button type="button" disabled={sshBusy || !sshHost.trim()} onClick={() => void connectExisting()} className="ut-btn-primary px-3 py-1.5 text-xs font-medium">
                    接管已有主节点
                  </button>
                  <button
                    type="button"
                    disabled={sshBusy || !sshHost.trim()}
                    onClick={() => { setProvisionConfirm(''); setSshErr(null); setProvisionOpen(true) }}
                    className="ut-btn-sec px-2.5 py-1.5 text-xs"
                  >
                    空 VPS 从零新建
                  </button>
                  {bridge.bootstrap.upgrade ? (
                    <button type="button" disabled={sshBusy || !sshHost.trim()} onClick={() => void runUpgrade()} className="ut-btn-sec px-2.5 py-1.5 text-xs">
                      升级主节点
                    </button>
                  ) : null}
                  {bridge.bootstrap.restart ? (
                    <button type="button" disabled={sshBusy || !sshHost.trim()} onClick={() => void runRestart()} className="ut-btn-sec px-2.5 py-1.5 text-xs">
                      重启主节点
                    </button>
                  ) : null}
                </div>
              }
            >
              <input
                type="text"
                value={sshHost}
                onChange={(e) => setSshHost(e.target.value)}
                placeholder="例如 ubuntu@my-vps 或 ~/.ssh/config 别名"
                className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
              />
              {sshStep ? (
                <div className="mt-2.5 flex flex-col gap-1.5">
                  <div className="text-xs text-[var(--accent)]">当前阶段：{sshStep}</div>
                  <div className="flex flex-wrap items-center gap-1">
                    {PROVISION_STEPS.map((st, idx) => {
                      const activeIdx = PROVISION_STEPS.indexOf(sshStep as (typeof PROVISION_STEPS)[number])
                      const done = activeIdx >= 0 && idx < activeIdx
                      const current = st === sshStep
                      return (
                        <span
                          key={st}
                          className={[
                            'px-2 py-0.5 rounded-[var(--r-pill)] text-[10px] font-mono border',
                            current
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)] font-semibold'
                              : done
                                ? 'bg-[var(--status-ok-bg)] border-transparent text-[var(--status-ok)]'
                                : 'bg-[var(--bg-subtle)] border-transparent text-[var(--ink-tertiary)]',
                          ].join(' ')}
                        >
                          {st}
                        </span>
                      )
                    })}
                  </div>
                </div>
              ) : null}
              {sshMsg ? <div className="mt-2 text-xs text-[var(--status-ok)]">{sshMsg}</div> : null}
              {sshErr ? <div className="mt-2 text-xs text-[var(--status-danger)]">{sshErr}</div> : null}
              {preflight ? (
                <div className="mt-2 p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] text-xs flex flex-wrap gap-3 text-[var(--ink-secondary)]">
                  <span>OS: {preflight.os}</span>
                  <span>Node: {preflight.node ?? '未装'}</span>
                  <span>Hub: {preflight.hubActive ? '运行中' : '未运行'}</span>
                  <span>Relay: {preflight.relayActive ? '运行中' : '未运行'}</span>
                  <span>数据目录: {preflight.data}</span>
                </div>
              ) : null}
            </SettingsRow>
          ) : (
            <div className="px-4 py-3 text-xs text-[var(--ink-tertiary)]">
              当前处于本机开箱模式；如需接管其他已有 VPS 或在空服务器新建全新实例，点击右上角「展开高级选项」。
            </div>
          )}
        </SettingsSection>
      ) : null}

      {/* 4. Connected Execution Nodes */}
      {nodes.length > 0 ? (
        <SettingsSection title={`执行节点（${nodes.length}）`} description="主动连上主节点的干活机器（运行 Claude Code / Codex / pi 等 Agent）。">
          {nodes.map((r) => {
            const n = r.data
            const agents = agentsOf(n)
            return (
              <SettingsRow
                key={n.id}
                icon="terminal"
                title={n.name}
                badge={
                  <StatusPill tone={n.status === 'online' ? 'ok' : 'neutral'} dot>
                    {nodeStatusText(n.status)}
                  </StatusPill>
                }
                description={
                  <span>
                    {n.os || n.platform || 'host'} · 运行中任务 {n.running}
                    {agents.length ? ` · Agent: ${agents.map((a) => a.kind).join(', ')}` : ''}
                  </span>
                }
                control={<span className="font-mono text-[11px] text-[var(--ink-tertiary)]">{n.version || ''}</span>}
              />
            )
          })}
        </SettingsSection>
      ) : null}

      {/* 5. Paired Client Devices */}
      {devices.length > 0 ? (
        <SettingsSection title={`已授权设备（${devices.length}）`}>
          {devices.map((r) => {
            const d = r.data
            const isMe = pairing?.device_id === d.id
            return (
              <SettingsRow
                key={d.id}
                icon="shield"
                title={d.name}
                badge={
                  <div className="flex items-center gap-1.5">
                    {isMe ? <StatusPill tone="accent">本机</StatusPill> : null}
                    <StatusPill tone="neutral">{d.role} · {d.platform ?? 'unknown'}</StatusPill>
                  </div>
                }
                description={`最近活跃 ${fmtTime(d.last_seen)}${d.last_ip_masked ? ` · ${d.last_ip_masked}` : ''}`}
                control={
                  !isMe && !d.removed_at ? (
                    <button
                      type="button"
                      onClick={() => void actions.removeDevice(d.id)}
                      className="ut-btn-ghost px-2.5 py-1 text-xs text-[var(--status-danger)]"
                    >
                      吊销
                    </button>
                  ) : null
                }
              />
            )
          })}
        </SettingsSection>
      ) : null}

      <ModalSheet
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        title="确认在空 VPS 上全新安装 UnTread"
        subtitle={`将在 ${sshHost.trim() || '目标主机'} 安装 systemd 服务、Relay 与空主节点数据目录，并自动与本机完成配对。`}
      >
        <div className="flex flex-col gap-3">
          {preflight?.data === 'present' ? (
            <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
              预检显示远端已有主节点数据（present），如果只是接管旧实例，请改用「接管已有主节点」以免误覆盖。
            </div>
          ) : null}
          <div className="text-xs text-[var(--ink-secondary)] leading-relaxed">
            为防止误操作，请手动输入以下确认口令：
            <div className="mt-1.5 px-2.5 py-1.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] font-mono text-[11px] text-[var(--ink-primary)] select-all">
              {PROVISION_CONFIRM_PHRASE}
            </div>
          </div>
          <input
            type="text"
            value={provisionConfirm}
            onChange={(e) => setProvisionConfirm(e.target.value)}
            placeholder={PROVISION_CONFIRM_PHRASE}
            className="w-full px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
          />
          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setProvisionOpen(false)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              disabled={!isValidProvisionConfirm(provisionConfirm) || sshBusy}
              onClick={() => void runProvision()}
              className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium disabled:opacity-45"
            >
              确认安装并配对
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  )
}

export const VpsSetupPane = DevicesPane

// ── 6. Full Structured Config Editor (supports scalar, group, list, map, WidenAck, Raw YAML & Rollback) ──

export function FormFieldRenderer({
  field,
  path,
  rootValues,
  setRootValues,
  contextOptions,
}: {
  field: FormField
  path: Path
  rootValues: unknown
  setRootValues: (updater: (prev: unknown) => unknown) => void
  contextOptions: FormPayload['context']['options']
}) {
  const val = getAt(rootValues, path)
  const widen = widenNote(field)
  const opts = field.options ?? (field.optionsFrom ? contextOptions[field.optionsFrom] : undefined)

  // Nested group
  if (field.type === 'group' && field.fields) {
    return (
      <div className="px-4 py-3 flex flex-col gap-2.5 bg-[var(--bg-subtle)]/25">
        <div>
          <div className="text-xs font-semibold text-[var(--ink-primary)]">{field.label}</div>
          {field.help ? <div className="text-[11px] text-[var(--ink-tertiary)]">{field.help}</div> : null}
        </div>
        <div className="ut-card divide-y divide-[var(--border-subtle)]">
          {field.fields
            .filter((child) => visible(child, val, field.fields))
            .map((child) => (
              <FormFieldRenderer
                key={child.key}
                field={child}
                path={[...path, ...keyPath(child)]}
                rootValues={rootValues}
                setRootValues={setRootValues}
                contextOptions={contextOptions}
              />
            ))}
        </div>
      </div>
    )
  }

  // Structured List (e.g. sources.yaml `sources` array)
  if (field.type === 'list') {
    const arr = Array.isArray(val) ? val : []
    const addBlank = () => {
      const defaults = field.add?.defaults ? { ...field.add.defaults } : {}
      setRootValues((prev) => setAt(prev, path, [...arr, defaults]))
    }
    return (
      <div className="px-4 py-3.5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
              {field.label} <span className="text-[11px] font-normal text-[var(--ink-tertiary)]">({arr.length})</span>
            </div>
            {field.help ? <div className="text-[11.5px] text-[var(--ink-tertiary)]">{field.help}</div> : null}
          </div>
          {!field.readonly ? (
            <button type="button" onClick={addBlank} className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1">
              <Icon name="plus" size={11} />
              <span>{field.add?.label || '新增一项'}</span>
            </button>
          ) : null}
        </div>
        {arr.length === 0 ? (
          <div className="text-xs text-[var(--ink-tertiary)] py-1">暂无条目</div>
        ) : (
          <div className="flex flex-col gap-2">
            {arr.map((item, idx) => {
              const titleKey = field.titleFrom || 'id'
              const itemTitle =
                item && typeof item === 'object' && titleKey in (item as Record<string, unknown>)
                  ? String((item as Record<string, unknown>)[titleKey] || `#${idx + 1}`)
                  : `条目 #${idx + 1}`
              return (
                <div key={idx} className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="px-3 py-2 bg-[var(--bg-subtle)]/60 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium text-[var(--ink-primary)]">{itemTitle}</span>
                    {field.removable !== false && !field.readonly ? (
                      <button
                        type="button"
                        onClick={() => setRootValues((prev) => setAt(prev, [...path, idx], undefined))}
                        className="text-[11px] text-[var(--status-danger)] hover:underline"
                      >
                        移除
                      </button>
                    ) : null}
                  </div>
                  {field.fields ? (
                    <div className="divide-y divide-[var(--border-subtle)]">
                      {field.fields
                        .filter((sub) => visible(sub, item, field.fields))
                        .map((sub) => (
                          <FormFieldRenderer
                            key={sub.key}
                            field={sub}
                            path={[...path, idx, ...keyPath(sub)]}
                            rootValues={rootValues}
                            setRootValues={setRootValues}
                            contextOptions={contextOptions}
                          />
                        ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // Structured Map (e.g. models.yaml endpoints / jobs.yaml entries)
  if (field.type === 'map') {
    const obj = val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {}
    const entries = Object.entries(obj).filter(([k]) => !field.excludeKeys?.includes(k))
    return (
      <div className="px-4 py-3.5 flex flex-col gap-2.5">
        <div>
          <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
            {field.label} <span className="text-[11px] font-normal text-[var(--ink-tertiary)]">({entries.length})</span>
          </div>
          {field.help ? <div className="text-[11.5px] text-[var(--ink-tertiary)]">{field.help}</div> : null}
        </div>
        {entries.length === 0 ? (
          <div className="text-xs text-[var(--ink-tertiary)]">暂无配置项</div>
        ) : (
          <div className="flex flex-col gap-2">
            {entries.map(([k, entryVal]) => (
              <div key={k} className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                <div className="px-3 py-2 bg-[var(--bg-subtle)]/60 border-b border-[var(--border-subtle)] flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-[var(--ink-primary)]">{k}</span>
                  {field.removable !== false && !field.readonly ? (
                    <button
                      type="button"
                      onClick={() => setRootValues((prev) => setAt(prev, [...path, k], undefined))}
                      className="text-[11px] text-[var(--status-danger)] hover:underline"
                    >
                      删除
                    </button>
                  ) : null}
                </div>
                {field.fields ? (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {field.fields
                      .filter((sub) => visible(sub, entryVal, field.fields))
                      .map((sub) => (
                        <FormFieldRenderer
                          key={sub.key}
                          field={sub}
                          path={[...path, k, ...keyPath(sub)]}
                          rootValues={rootValues}
                          setRootValues={setRootValues}
                          contextOptions={contextOptions}
                        />
                      ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  // Scalar fields rendered in crisp Cindy SettingsRow
  return (
    <SettingsRow
      title={field.label}
      badge={
        <div className="flex items-center gap-1.5">
          {field.unit ? <span className="text-[11px] text-[var(--ink-tertiary)]">({field.unit})</span> : null}
          {widen ? <StatusPill tone="warn">放宽提示</StatusPill> : null}
        </div>
      }
      description={
        <span>
          {field.help || ''}
          {widen ? (field.help ? ` · ${widen}` : widen) : ''}
        </span>
      }
      control={
        field.type === 'bool' ? (
          <Switch
            checked={Boolean(val)}
            disabled={field.readonly}
            label={field.label}
            onChange={(next) => setRootValues((prev) => setAt(prev, path, next))}
          />
        ) : (field.type === 'segment' && opts?.length && opts.length <= 4) ? (
          <SegmentedControl
            size="xs"
            disabled={field.readonly}
            value={String(val ?? '')}
            options={opts.map((o) => ({ value: String(o.value), label: o.label }))}
            onChange={(next) => setRootValues((prev) => setAt(prev, path, next))}
          />
        ) : opts?.length ? (
          <SelectField
            ariaLabel={field.label}
            disabled={field.readonly}
            value={String(val ?? '')}
            onChange={(next) => setRootValues((prev) => setAt(prev, path, next || undefined))}
            className="w-52"
          >
            <option value="">（未设置）</option>
            {opts.map((o) => (
              <option key={String(o.value)} value={String(o.value)}>
                {o.label}
              </option>
            ))}
          </SelectField>
        ) : (
          <input
            type={field.type === 'number' ? 'number' : 'text'}
            disabled={field.readonly}
            value={display(field, val)}
            placeholder={field.placeholder}
            onChange={(e) => {
              const parsed = parseInput(field, e.target.value)
              if ('value' in parsed) setRootValues((prev) => setAt(prev, path, parsed.value))
            }}
            className="w-60 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
          />
        )
      }
    />
  )
}

export function ConfigPane({ initialFile }: { initialFile?: string | null }) {
  const { data: listRes } = useHubGet<ConfigListData>('/api/v1/config')
  const [selectedFile, setSelectedFile] = useState<string>(initialFile || 'models.yaml')
  const [rawMode, setRawMode] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [formValues, setFormValues] = useState<unknown>(null)
  const [rawYaml, setRawYaml] = useState('')
  const [needAck, setNeedAck] = useState<string[] | null>(null)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)

  useEffect(() => {
    if (initialFile) setSelectedFile(initialFile)
  }, [initialFile])

  const files = listRes?.files ?? []
  useEffect(() => {
    if (files.length && !files.some((f) => f.file === selectedFile)) {
      setSelectedFile(files[0]!.file)
    }
  }, [files, selectedFile])

  const selectedMeta = files.find((f) => f.file === selectedFile)
  const isOwnerProfile = selectedMeta?.owner === true
  const effectiveRaw = rawMode && !isOwnerProfile
  const formPath = isOwnerProfile
    ? '/api/v1/self/profile'
    : selectedMeta?.form
      ? `/api/v1/config/${encodeURIComponent(selectedFile)}/form`
      : null

  const { data: formRes, reload: reloadForm } = useHubGet<FormPayload>(!effectiveRaw ? formPath : null)
  const { data: rawRes, reload: reloadRaw } = useHubGet<ConfigRawData>(
    !isOwnerProfile && (effectiveRaw || !formPath) ? `/api/v1/config/${encodeURIComponent(selectedFile)}` : null,
  )

  useEffect(() => { if (isOwnerProfile && rawMode) setRawMode(false) }, [isOwnerProfile, rawMode])
  useEffect(() => { if (formRes) setFormValues(formRes.values) }, [formRes])
  useEffect(() => { if (rawRes) setRawYaml(rawRes.yaml) }, [rawRes])

  const targetKey = isOwnerProfile ? 'profile' : `config:${selectedFile}`
  const { busy, refusal } = useTarget(targetKey)

  const doSave = async (ack?: string[]) => {
    setSaveMsg(null)
    setNeedAck(null)
    const r =
      effectiveRaw || !formPath
        ? await w5.saveConfigRaw(selectedFile, rawYaml, rawRes?.hash ?? '', ack)
        : isOwnerProfile
          ? await w5.saveProfile(formValues, formRes?.hash ?? '', ack)
          : await w5.saveConfigForm(selectedFile, formValues, formRes?.hash ?? '', ack)

    if (r.ok) {
      const stale = writes.refusal(targetKey)
      if (stale) writes.dismiss(stale.id)
      setSaveMsg('已保存并写入配置仓库 git 版本')
      if (effectiveRaw || !formPath) reloadRaw()
      else reloadForm()
    } else {
      const body = r.body as ConfigRefusedData | undefined
      if (body?.need_ack?.length) {
        const stale = writes.refusal(targetKey)
        if (stale) writes.dismiss(stale.id)
        setNeedAck(body.need_ack)
      }
    }
  }

  const history = formRes?.history ?? rawRes?.history ?? []

  return (
    <div className="flex flex-col gap-5">
      <SettingsPageHeader
        title="高级配置（Schema 表单 & YAML）"
        description="支持所有主节点配置文件的结构化编辑（含嵌套组、列表与映射）与原始 YAML 模式，受哈希锁与放宽二次确认保护。"
        actions={
          <>
            {formPath && !isOwnerProfile ? (
              <SegmentedControl<'form' | 'raw'>
                size="xs"
                value={effectiveRaw ? 'raw' : 'form'}
                onChange={(m) => setRawMode(m === 'raw')}
                options={[
                  { value: 'form', label: '结构化表单' },
                  { value: 'raw', label: '原始 YAML' },
                ]}
              />
            ) : null}
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void doSave()}
              className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
            >
              {busy ? '保存中…' : '保存更改'}
            </button>
          </>
        }
      />

      {/* File Selector Pills */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex flex-wrap gap-1.5">
          {files.map((f) => (
            <button
              key={f.file}
              type="button"
              onClick={() => { setSelectedFile(f.file); setSaveMsg(null); setNeedAck(null) }}
              className={`px-3 py-1.5 rounded-[var(--r-inset)] border text-xs transition-colors ${
                selectedFile === f.file
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {f.title || f.file}
            </button>
          ))}
        </div>
        {!effectiveRaw && formPath ? (
          <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
            <span>显示高级字段</span>
            <Switch checked={showAdvanced} onChange={setShowAdvanced} label="显示高级字段" />
          </div>
        ) : null}
      </div>

      {saveMsg ? (
        <div className="px-3.5 py-2 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)]">
          {saveMsg}
        </div>
      ) : null}
      <RefusalBanner op={refusal} />

      {/* Structured Sections or Raw YAML */}
      {!effectiveRaw && formPath && formRes ? (
        <div className="flex flex-col gap-5">
          {formRes.spec.sections
            .filter((s) => showAdvanced || !s.advanced)
            .map((sec) => {
              const visibleFields = sec.fields.filter(
                (f) => (showAdvanced || !f.advanced) && visible(f, formValues, sec.fields),
              )
              if (visibleFields.length === 0) return null
              return (
                <SettingsSection key={sec.title} title={sec.title} description={sec.help}>
                  {visibleFields.map((f) => (
                    <FormFieldRenderer
                      key={f.key}
                      field={f}
                      path={keyPath(f)}
                      rootValues={formValues}
                      setRootValues={setFormValues}
                      contextOptions={formRes.context.options}
                    />
                  ))}
                </SettingsSection>
              )
            })}
        </div>
      ) : (
        <div className="ut-card p-4">
          <textarea
            value={rawYaml}
            onChange={(e) => setRawYaml(e.target.value)}
            rows={18}
            className="w-full p-3 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 font-mono text-xs leading-relaxed text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
      )}

      {/* History Rollback */}
      {history.length > 0 ? (
        <SettingsSection title="版本历史（一键回滚）">
          {history.slice(0, 6).map((h) => (
            <SettingsRow
              key={h.sha}
              icon="git"
              title={h.subject}
              badge={<span className="font-mono text-[11px] text-[var(--ink-tertiary)]">{h.sha.slice(0, 7)}</span>}
              description={fmtTime(h.at)}
              control={
                <button
                  type="button"
                  onClick={() =>
                    void (isOwnerProfile
                      ? w5.rollbackProfile(h.sha)
                      : w5.rollbackConfig(selectedFile, h.sha)
                    ).then((r) => {
                      if (r.ok) { reloadForm(); reloadRaw() }
                    })
                  }
                  className="ut-btn-sec px-2.5 py-1 text-xs"
                >
                  回滚到此版本
                </button>
              }
            />
          ))}
        </SettingsSection>
      ) : null}

      {/* WidenAck Native Modal Confirmation */}
      <ModalSheet
        open={needAck !== null}
        title="确认放宽边界限制"
        subtitle="以下配置改动会扩大权限、预算或自动放行范围，需要你本人二次确认"
        width="520px"
        onClose={() => setNeedAck(null)}
      >
        <div className="flex flex-col gap-4">
          <ul className="list-disc pl-5 text-xs font-mono text-[var(--ink-primary)] space-y-1">
            {(needAck ?? []).map((k) => <li key={k}>{k}</li>)}
          </ul>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setNeedAck(null)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              onClick={() => void doSave(needAck ?? undefined)}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              确认放宽并保存
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  )
}
