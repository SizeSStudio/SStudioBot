import { SettingsRow, SettingsSection, StatusPill } from '../../../components/ui.tsx'
import { BUDGET_LABEL, formatBudgetVal, TIER_DESC, type ModelsData } from './helpers.ts'

export function TiersAndBudgetsSection({
  tiers,
  budgetsEntries,
  onEditTier,
  onOpenBudgetModal,
  onJumpConfig,
}: {
  tiers: ModelsData['tiers']
  budgetsEntries: Array<[string, unknown]>
  onEditTier: (t: ModelsData['tiers'][number]) => void
  onOpenBudgetModal: () => void
  onJumpConfig: (file: string) => void
}) {
  return (
    <>
      {/* Tier Model Routing */}
      <SettingsSection
        title="角色分档模型"
        description="点击「配置」选择供应商并直接从上游实时拉取的模型列表中搜索选用。"
      >
        {tiers.map((t) => {
          const info = TIER_DESC[t.name] ?? { label: t.name, short: t.name, desc: '自定义模型档位' }
          return (
            <SettingsRow
              key={t.name}
              icon="cpu"
              title={info.label}
              badge={
                <div className="flex items-center gap-1.5">
                  {t.endpoint ? <StatusPill tone="accent">{t.endpoint}</StatusPill> : null}
                  <span className="text-[11px] font-mono ut-num text-[var(--ink-tertiary)]">
                    今日 ${t.today.toFixed(3)}
                  </span>
                </div>
              }
              description={info.desc}
              control={
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[var(--ink-primary)] px-2.5 py-1 rounded-[var(--r-inset)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                    {t.model || '未指定'}
                  </span>
                  <button
                    type="button"
                    data-testid={`edit-tier-${t.name}`}
                    onClick={() => onEditTier(t)}
                    className="ut-btn-sec px-2.5 py-1 text-xs"
                  >
                    配置
                  </button>
                </div>
              }
            />
          )
        })}
      </SettingsSection>

      {/* Budgets */}
      <SettingsSection
        title="预算与输出边界"
        description="触及提醒线时发出告警，仅由你本人修改。"
        actions={
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={onOpenBudgetModal} className="ut-btn-sec px-2.5 py-1 text-xs">
              编辑预算
            </button>
            <button type="button" onClick={() => onJumpConfig('models.yaml')} className="ut-btn-ghost px-2.5 py-1 text-xs">
              打开 models.yaml
            </button>
          </div>
        }
      >
        {budgetsEntries.length === 0 ? (
          <SettingsRow title="暂无自定义预算线" description="点击右上角「编辑预算」可设定每日费用提醒线与单轮输出上限。" />
        ) : (
          budgetsEntries.map(([k, v]) => (
            <SettingsRow
              key={k}
              title={BUDGET_LABEL[k] ?? k}
              badge={BUDGET_LABEL[k] ? <span className="font-mono text-[11px] text-[var(--ink-tertiary)]">{k}</span> : null}
              control={<span className="font-mono text-xs font-semibold ut-num text-[var(--ink-primary)]">{formatBudgetVal(v)}</span>}
            />
          ))
        )}
      </SettingsSection>
    </>
  )
}
