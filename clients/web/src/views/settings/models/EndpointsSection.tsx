import { EmptyCard, SettingsRow, SettingsSection, StatusPill } from '../../../components/ui.tsx'
import { Icon } from '../../../lib/icons.tsx'
import {
  ASSIGNABLE_TIERS,
  filterDiscoveredModels,
  type ModelsData,
  type ModelsFormVal,
  type ProbeEntry,
} from './helpers.ts'

export function EndpointsSection({
  endpoints,
  formValues,
  probeMap,
  expandedCatalog,
  setExpandedCatalog,
  catalogSearch,
  setCatalogSearch,
  saving,
  cfgBusy,
  onAddProvider,
  onEditProvider,
  onDeleteProvider,
  onProbeEndpoint,
  onJumpSecret,
  onQuickAssignTier,
}: {
  endpoints: ModelsData['endpoints']
  formValues: ModelsFormVal
  probeMap: Record<string, ProbeEntry>
  expandedCatalog: string | null
  setExpandedCatalog: (v: string | null) => void
  catalogSearch: string
  setCatalogSearch: (v: string) => void
  saving: boolean
  cfgBusy: boolean
  onAddProvider: () => void
  onEditProvider: (ep: ModelsData['endpoints'][number]) => void
  onDeleteProvider: (name: string) => void
  onProbeEndpoint: (endpointName: string, openCatalog: boolean) => void
  onJumpSecret: (secretName: string) => void
  onQuickAssignTier: (tierName: string, endpointName: string, modelId: string) => void
}) {
  return (
    <SettingsSection
      title={`供应商端点（${endpoints.length}）`}
      description="点击「测试并拉取模型」由主节点用本地密钥直连上游验证连通性并获取可用模型列表。"
      actions={
        <button type="button" onClick={onAddProvider} className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1">
          <Icon name="plus" size={11} />
          <span>新增端点</span>
        </button>
      }
    >
      {endpoints.length === 0 ? (
        <div className="p-5">
          <EmptyCard
            icon="server"
            title="还没有配置模型供应商"
            description="点击下方按钮添加供应商，支持保存前先测试连通性并直接从上游拉取模型列表。"
            action={
              <button type="button" onClick={onAddProvider} className="ut-btn-primary px-4 py-1.5 text-xs font-medium">
                + 添加第一个供应商
              </button>
            }
          />
        </div>
      ) : (
        endpoints.map((ep) => {
          const probe = probeMap[ep.name]
          const isCatalogOpen = expandedCatalog === ep.name && Boolean(probe?.res?.ok)
          const filteredModels = filterDiscoveredModels(probe?.res?.models ?? [], catalogSearch)

          return (
            <SettingsRow
              key={ep.name}
              icon="server"
              title={ep.name}
              badge={
                <div className="flex items-center gap-1.5 flex-wrap">
                  <StatusPill tone={ep.key_set ? 'ok' : 'warn'} dot>
                    {ep.key_set ? '密钥就绪' : '缺少密钥'}
                  </StatusPill>
                  {ep.auth ? <StatusPill tone="neutral">{ep.auth}</StatusPill> : null}
                  {probe?.res ? (
                    probe.res.ok ? (
                      <StatusPill tone="ok" dot>
                        连通 · {probe.res.latency_ms}ms · {probe.res.models.length} 模型
                      </StatusPill>
                    ) : (
                      <StatusPill tone="danger" dot>
                        测试失败{probe.res.status ? ` (${probe.res.status})` : ''}
                      </StatusPill>
                    )
                  ) : null}
                </div>
              }
              description={
                <span className="font-mono">
                  {ep.base_url || '未填地址'}
                  {ep.key_ref ? ` · 引用 ${ep.key_ref}` : ''}
                </span>
              }
              control={
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  {!ep.key_set && ep.key_ref ? (
                    <button
                      type="button"
                      onClick={() => onJumpSecret(ep.key_ref!)}
                      className="ut-btn-primary px-2.5 py-1 text-xs font-medium"
                    >
                      填密钥
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-testid={`probe-endpoint-${ep.name}`}
                    disabled={Boolean(probe?.busy)}
                    onClick={() => onProbeEndpoint(ep.name, true)}
                    className="ut-btn-sec px-2.5 py-1 text-xs inline-flex items-center gap-1"
                  >
                    <Icon name="refresh" size={11} className={probe?.busy ? 'animate-spin' : ''} />
                    <span>{probe?.busy ? '探测中…' : '测试并拉取模型'}</span>
                  </button>
                  <button type="button" onClick={() => onEditProvider(ep)} className="ut-btn-ghost px-2 py-1 text-xs">
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={saving || cfgBusy}
                    onClick={() => onDeleteProvider(ep.name)}
                    className="ut-btn-ghost px-2 py-1 text-xs text-[var(--status-danger)]"
                  >
                    删除
                  </button>
                </div>
              }
            >
              {/* Probe error feedback */}
              {probe?.res && !probe.res.ok && probe.res.error ? (
                <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)] break-words">
                  {probe.res.error}
                </div>
              ) : null}

              {/* Expandable Discovered Models Catalog with Search & One-Click Tier Assign */}
              {probe?.res?.ok ? (
                <div className="rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 overflow-hidden">
                  <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70">
                    <button
                      type="button"
                      onClick={() => setExpandedCatalog(isCatalogOpen ? null : ep.name)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-primary)]"
                    >
                      <Icon name={isCatalogOpen ? 'chevronDown' : 'chevron'} size={12} />
                      <span>已拉取可用模型（{probe.res.models.length}）</span>
                    </button>
                    {isCatalogOpen ? (
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-[var(--r-micro)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] w-52">
                        <Icon name="search" size={11} className="text-[var(--ink-tertiary)]" />
                        <input
                          type="text"
                          value={catalogSearch}
                          onChange={(e) => setCatalogSearch(e.target.value)}
                          placeholder="筛选模型 ID…"
                          className="flex-1 min-w-0 bg-transparent text-[11px] focus:outline-none"
                        />
                      </div>
                    ) : null}
                  </div>

                  {isCatalogOpen ? (
                    filteredModels.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-[var(--ink-tertiary)] text-center">
                        {probe.res.models.length === 0 ? '上游连通成功，但未返回模型目录（可在档位配置中手动输入模型名）' : '没有匹配的模型'}
                      </div>
                    ) : (
                      <div className="max-h-[240px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                        {filteredModels.slice(0, 80).map((m) => (
                          <div key={m.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[var(--bg-surface)]/80">
                            <div className="min-w-0">
                              <div className="font-mono text-[var(--ink-primary)] truncate">{m.id}</div>
                              {m.name ? <div className="text-[11px] text-[var(--ink-tertiary)] truncate">{m.name}</div> : null}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {ASSIGNABLE_TIERS.map((tn) => {
                                const active = formValues.tiers?.[tn]?.endpoint === ep.name && formValues.tiers?.[tn]?.model === m.id
                                return (
                                  <button
                                    key={tn}
                                    type="button"
                                    disabled={saving}
                                    onClick={() => onQuickAssignTier(tn, ep.name, m.id)}
                                    className={`px-1.5 py-0.5 rounded-[var(--r-micro)] text-[10.5px] font-mono border transition-colors ${
                                      active
                                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-transparent'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                                    }`}
                                    title={`设为 ${tn} 档位模型`}
                                  >
                                    {tn}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : null}
                </div>
              ) : null}
            </SettingsRow>
          )
        })
      )}
    </SettingsSection>
  )
}
