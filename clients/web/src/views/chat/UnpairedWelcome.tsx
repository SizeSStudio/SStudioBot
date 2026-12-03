import { useEffect, useState } from 'react'
import {
  bridge,
  type LocalHubProgressStep,
  type LocalHubState,
} from '../../../../shared/src/bridge.ts'
import { isComposingKey } from '../../../../shared/src/render/ime.ts'
import { defaultName, pair, useConn } from '../../conn/client.ts'
import inkDark from '../../assets/ink-hero-dark.jpg'
import inkLight from '../../assets/ink-hero-light.jpg'
import { BrandMark, Icon } from '../../lib/icons.tsx'
import { useTheme } from '../../lib/theme.ts'

const LOCAL_HUB_STEPS: { id: LocalHubProgressStep; label: string }[] = [
  { id: 'init', label: '初始化本机数据' },
  { id: 'relay', label: '启动本地加密中继' },
  { id: 'hub', label: '启动本地主节点' },
  { id: 'pair', label: '生成一次性配对凭证' },
  { id: 'connecting', label: '建立 Noise NK 连接' },
]

export function UnpairedWelcome({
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
