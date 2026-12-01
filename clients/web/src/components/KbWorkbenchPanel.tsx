import { useCallback, useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { MemoryKbQueryRes, MemoryKbStatusRes } from '../../../../protocol/api/itself.ts'
import { bridge, type LocalKbInfo } from '../../../app/src/bridge.ts'
import { conn } from '../../../app/src/conn/client.ts'
import { isComposingKey } from '../../../app/src/render/ime.ts'
import { parseMarkdown } from '../../../app/src/render/md.ts'
import { Icon } from '../lib/icons.tsx'
import { useHubGet } from '../lib/workbench.ts'
import { Markdown } from '../render/Markdown.tsx'

type KbStatusData = z.infer<typeof MemoryKbStatusRes>
type KbQueryData = z.infer<typeof MemoryKbQueryRes>

type KbSubMode = 'search' | 'claims' | 'recent'
type ClaimFilter = 'all' | 'active' | 'disputed' | 'rejected'

export function KbWorkbenchPanel() {
  const localKb = bridge?.localKb
  const { data: kbStatus, reload: reloadKbStatus } = useHubGet<KbStatusData>('/api/v1/memory/kb-status')
  const [kbInfo, setKbInfo] = useState<LocalKbInfo | null>(null)
  const [mountDomain, setMountDomain] = useState<'work:main' | 'study:personal'>('work:main')
  const [mountBusy, setMountBusy] = useState<'mount' | 'ingest' | 'inspector' | 'remove' | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)

  const [mode, setMode] = useState<KbSubMode>('claims')
  const [query, setQuery] = useState('')
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>('active')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<KbQueryData | null>(null)

  const reloadLocalKb = useCallback(async () => {
    if (!localKb) return
    try {
      setKbInfo(await localKb.info())
    } catch { /* non-desktop or older preload */ }
  }, [localKb])

  useEffect(() => {
    void reloadLocalKb()
  }, [reloadLocalKb])

  const runKbQuery = useCallback(
    async (nextMode: KbSubMode, qText: string, cFilter: ClaimFilter) => {
      if (!kbStatus?.connected) return
      const tool = nextMode === 'search' ? 'kb_search' : nextMode === 'claims' ? 'kb_claims' : 'kb_recent'
      if (tool === 'kb_search' && !qText.trim()) {
        setResult(null)
        return
      }
      setLoading(true)
      try {
        const res = await conn.request('GET', '/api/v1/memory/kb-query', {
          query: {
            tool,
            ...(qText.trim() ? { q: qText.trim() } : {}),
            ...(tool === 'kb_claims' ? { status: cFilter } : {}),
            limit: '15',
          },
        })
        if (res.status === 200) {
          setResult(res.body as KbQueryData)
        } else {
          setResult({
            ok: false,
            connected: true,
            error: (res.body as { error?: string } | null)?.error || `查询失败（HTTP ${res.status}）`,
          })
        }
      } catch (e) {
        setResult({
          ok: false,
          connected: false,
          error: e instanceof Error ? e.message : '知识库请求失败',
        })
      } finally {
        setLoading(false)
      }
    },
    [kbStatus?.connected],
  )

  useEffect(() => {
    if (!kbStatus?.connected) return
    if (mode === 'claims' || mode === 'recent') {
      void runKbQuery(mode, query, claimFilter)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kbStatus?.connected, mode, claimFilter])

  const handleMount = async () => {
    if (!localKb || mountBusy) return
    setMountBusy('mount'); setStatusErr(null); setStatusMsg(null)
    try {
      const r = await localKb.addMount(mountDomain)
      if (r.ok) {
        setKbInfo(r.info)
        setStatusMsg('已挂载本地目录；点击「立即扫描」即可建立联邦索引与 Claims。')
      } else if (!r.cancelled && r.error) {
        setStatusErr(r.error)
      }
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : '挂载目录失败')
    } finally {
      setMountBusy(null)
    }
  }

  const handleRemoveMount = async (dirPath: string) => {
    if (!localKb || mountBusy) return
    setMountBusy('remove'); setStatusErr(null); setStatusMsg(null)
    try {
      const r = await localKb.removeMount(dirPath)
      if (r.ok) {
        setKbInfo(r.info)
        setStatusMsg('已移除挂载目录。')
      } else if (r.error) {
        setStatusErr(r.error)
      }
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : '移除目录失败')
    } finally {
      setMountBusy(null)
    }
  }

  const handleIngest = async () => {
    if (!localKb || mountBusy) return
    setMountBusy('ingest'); setStatusErr(null); setStatusMsg(null)
    try {
      const r = await localKb.ingestNow()
      if (r.ok) {
        setStatusMsg(r.summary || '知识库扫描已完成')
        reloadKbStatus()
        void reloadLocalKb()
        if (mode !== 'search' || query.trim()) void runKbQuery(mode, query, claimFilter)
      } else {
        setStatusErr(r.error || '扫描失败')
      }
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : '扫描失败')
    } finally {
      setMountBusy(null)
    }
  }

  const handleOpenInspector = async () => {
    if (!localKb || mountBusy) return
    setMountBusy('inspector'); setStatusErr(null)
    try {
      const r = await localKb.openInspector()
      if (r.ok) setStatusMsg(`已在系统浏览器打开知识总控台（${r.url}）`)
      else setStatusErr(r.error || '打开知识总控台失败')
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : '打开知识总控台失败')
    } finally {
      setMountBusy(null)
    }
  }

  const resultTree = useMemo(
    () => (result?.ok && result.text ? parseMarkdown(result.text) : null),
    [result],
  )

  return (
    <div data-testid="reflect-kb-panel" className="flex flex-col gap-5">
      {/* Health & Live 5-Primitive Stats */}
      <div className="ut-card p-4 flex flex-col gap-3.5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  kbStatus?.connected
                    ? 'bg-[var(--status-ok)]'
                    : kbInfo?.nodeRunning
                      ? 'bg-[var(--status-warn)] animate-pulse'
                      : 'bg-[var(--ink-tertiary)]'
                }`}
              />
              <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
                联邦知识库（kb/ 5 原语引擎）
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                {kbStatus?.connected
                  ? `在线 · ${kbStatus.nodeName || kbStatus.nodeId || 'local'}`
                  : kbInfo?.nodeRunning
                    ? '节点启动中…'
                    : '离线 / 未连接'}
              </span>
              {kbStatus?.kb?.version ? (
                <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">v{kbStatus.kb.version}</span>
              ) : null}
            </div>
            <p className="text-xs text-[var(--ink-tertiary)] mt-1">
              {kbStatus?.kb?.lastIngestAt
                ? `最近索引同步：${kbStatus.kb.lastIngestAt.slice(0, 16).replace('T', ' ')} · 只读渐进检索与结构化 Claims 主张追踪`
                : '本地多目录只读索引（仓库、文档、Wiki 与个人账本），严格按 §读5.1 分域隔离。'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                reloadKbStatus()
                void reloadLocalKb()
              }}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              <Icon name="refresh" size={12} />
              <span>刷新</span>
            </button>
            {localKb ? (
              <>
                <button
                  type="button"
                  data-testid="reflect-kb-ingest"
                  disabled={mountBusy !== null}
                  onClick={() => void handleIngest()}
                  className="ut-btn-sec px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
                >
                  <Icon name="play" size={11} />
                  <span>{mountBusy === 'ingest' ? '扫描中…' : '立即扫描'}</span>
                </button>
                <button
                  type="button"
                  data-testid="reflect-kb-inspector"
                  disabled={mountBusy !== null}
                  onClick={() => void handleOpenInspector()}
                  className="ut-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
                >
                  <Icon name="external" size={12} />
                  <span>打开总控台</span>
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* 3 Live Counters */}
        <div className="grid grid-cols-3 gap-3">
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/65">
            <div className="text-[11px] text-[var(--ink-tertiary)]">已索引原件</div>
            <div className="text-[18px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
              {kbStatus?.kb ? kbStatus.kb.artifacts.toLocaleString() : '—'}
            </div>
          </div>
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/65">
            <div className="text-[11px] text-[var(--ink-tertiary)]">实体与人物</div>
            <div className="text-[18px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
              {kbStatus?.kb ? kbStatus.kb.entities.toLocaleString() : '—'}
            </div>
          </div>
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/65">
            <div className="text-[11px] text-[var(--ink-tertiary)]">结构化主张 (Claims)</div>
            <div className="text-[18px] font-semibold ut-num mt-0.5 text-[var(--ink-primary)]">
              {kbStatus?.kb ? kbStatus.kb.claims.toLocaleString() : '—'}
            </div>
          </div>
        </div>

        {statusMsg ? (
          <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] text-xs text-[var(--status-ok)]">
            {statusMsg}
          </div>
        ) : null}
        {statusErr ? (
          <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
            {statusErr}
          </div>
        ) : null}
      </div>

      {/* Live Claims & Search Explorer */}
      <div className="ut-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-0.5 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            {([
              { id: 'claims', label: '主张核验 Claims' },
              { id: 'search', label: '检索知识库' },
              { id: 'recent', label: '近期变更' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`kb-mode-${t.id}`}
                onClick={() => setMode(t.id)}
                className={`px-2.5 py-1 rounded-[var(--r-micro)] text-xs transition-colors ${
                  mode === t.id
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium shadow-[var(--shadow-sm)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {mode === 'claims' ? (
            <div className="flex items-center gap-1 flex-wrap">
              {([
                { id: 'active', label: '活跃' },
                { id: 'disputed', label: '有争议' },
                { id: 'rejected', label: '已证伪' },
                { id: 'all', label: '全部' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  data-testid={`kb-claim-filter-${f.id}`}
                  onClick={() => setClaimFilter(f.id)}
                  className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                    claimFilter === f.id
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Search Input */}
        <div className="flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] focus-within:border-[var(--accent)]">
            <Icon name="search" size={13} className="text-[var(--ink-tertiary)]" />
            <input
              type="text"
              data-testid="kb-query-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) {
                  void runKbQuery(mode, query, claimFilter)
                }
              }}
              placeholder={
                mode === 'search'
                  ? '输入关键词检索已挂载目录、笔记与工作账本…'
                  : '按关键词过滤主张或实体（留空查看全部）…'
              }
              className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
          </div>
          <button
            type="button"
            data-testid="kb-query-submit"
            disabled={!kbStatus?.connected || loading || (mode === 'search' && !query.trim())}
            onClick={() => void runKbQuery(mode, query, claimFilter)}
            className="ut-btn-primary px-3 py-1.5 text-xs font-medium shrink-0"
          >
            {loading ? '查询中…' : '查验'}
          </button>
        </div>

        {/* Result Area */}
        {!kbStatus?.connected ? (
          <div className="p-4 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/55 text-xs text-[var(--ink-tertiary)] leading-relaxed">
            本机知识库节点当前未在线。若已安装 Mac <code className="font-mono">launchd</code> 服务，请检查 <code className="font-mono">com.untread.node</code>；或点击上方「立即扫描」初始化本地索引。
          </div>
        ) : loading ? (
          <div className="p-4 text-xs text-[var(--ink-tertiary)] flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
            <span>正在从本机知识库节点拉取结果…</span>
          </div>
        ) : result && !result.ok ? (
          <div className="p-3 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)]">
            {result.error || '查询失败'}
          </div>
        ) : resultTree ? (
          <div
            data-testid="kb-query-result"
            className="p-3.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] max-h-[380px] overflow-y-auto text-xs"
          >
            <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
              <span>命中 {result?.hitCount ?? 0} 条</span>
              {result?.nodeId ? <span className="font-mono">node: {result.nodeId}</span> : null}
            </div>
            <Markdown tree={resultTree} />
          </div>
        ) : (
          <div className="p-4 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/45 text-xs text-[var(--ink-tertiary)]">
            {mode === 'search'
              ? '输入关键词并点击「查验」，直接跨仓库、文档与工作账本渐进检索。'
              : '暂无可展示的主张或近期变更记录。'}
          </div>
        )}
      </div>

      {/* Mounted Directories Management (Desktop Bridge) */}
      {localKb ? (
        <div className="ut-card p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                已挂载本地知识目录（{kbInfo?.mounts.length ?? 0}）
              </div>
              <div className="text-[11px] text-[var(--ink-tertiary)]">
                挂载后由本机节点只读建立索引，不改动原文件。
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                aria-label="挂载域"
                value={mountDomain}
                onChange={(e) => setMountDomain(e.target.value as 'work:main' | 'study:personal')}
                className="px-2 py-1 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--ink-secondary)]"
              >
                <option value="work:main">工作域 (work:main)</option>
                <option value="study:personal">个人域 (study:personal)</option>
              </select>
              <button
                type="button"
                data-testid="reflect-kb-mount"
                disabled={mountBusy !== null}
                onClick={() => void handleMount()}
                className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1"
              >
                <Icon name="plus" size={12} />
                <span>{mountBusy === 'mount' ? '选择中…' : '挂载文件夹'}</span>
              </button>
            </div>
          </div>

          {!kbInfo || kbInfo.mounts.length === 0 ? (
            <div className="p-3 rounded-[var(--r-inset)] bg-[var(--bg-subtle)]/50 text-xs text-[var(--ink-tertiary)]">
              暂未挂载本地文件夹；点击右上角「挂载文件夹」纳入 Obsidian、文档库或代码仓。
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {kbInfo.mounts.map((m) => (
                <div
                  key={m.path}
                  className="px-3 py-2 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <Icon name="book" size={13} className="text-[var(--accent)] shrink-0" />
                    <span className="font-mono text-[var(--ink-primary)] truncate">{m.path}</span>
                    <span className="px-1.5 py-0.5 rounded-[var(--r-micro)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] text-[var(--ink-secondary)] shrink-0">
                      {m.domain}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={mountBusy !== null}
                    onClick={() => void handleRemoveMount(m.path)}
                    className="text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--status-danger)] shrink-0"
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
