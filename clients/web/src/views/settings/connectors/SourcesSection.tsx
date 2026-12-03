import type { RefObject } from 'react'
import type { FormFieldError, FormPayload } from '../../../../../../protocol/api/config-form.ts'
import { keyPath, visible } from '../../../../../shared/src/w5/form.ts'
import {
  EmptyCard,
  SettingsRow,
  SettingsSection,
  StatusPill,
  Switch,
} from '../../../components/ui.tsx'
import { w5 } from '../../../conn/client.ts'
import { Icon, type IconName } from '../../../lib/icons.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../../../lib/runtime.tsx'
import { FormFieldRenderer } from '../system/FormFieldRenderer.tsx'
import { SOURCE_KIND_META, type SourcesData } from './helpers.ts'

function SourcePluginRow({
  source,
  busyWrite,
  onJumpSecret,
  onRunDone,
  onToggleEnabled,
  onEdit,
  onDelete,
}: {
  source: SourcesData['sources'][number]
  busyWrite: boolean
  onJumpSecret: (name: string) => void
  onRunDone: () => void
  onToggleEnabled: (enabled: boolean) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { busy, refusal } = useTarget(`source:${source.id}`)
  const meta = SOURCE_KIND_META[source.kind] ?? { label: source.kind, icon: 'plug' as IconName }

  const runNow = async () => {
    const r = await w5.runSource(source.id)
    if (r.ok) onRunDone()
  }

  return (
    <SettingsRow
      icon={meta.icon}
      title={source.title || source.id}
      badge={
        <div className="flex items-center gap-1.5">
          <StatusPill tone="neutral">{meta.label}</StatusPill>
          <StatusPill tone={source.enabled ? (source.last && !source.last.ok ? 'danger' : 'ok') : 'neutral'} dot>
            {!source.enabled ? '已停用' : source.last && !source.last.ok ? '上次拉取失败' : '运行正常'}
          </StatusPill>
        </div>
      }
      description={
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="font-mono">{source.id}</span>
          {source.every ? <span>· 周期 {source.every}</span> : null}
          {source.last ? (
            <span>
              · 上次 {fmtTime(source.last.at)}（拉取 {source.last.n} 条）
            </span>
          ) : (
            <span>· 尚未拉取</span>
          )}
          {source.next ? <span>· 下次 {fmtTime(source.next)}</span> : null}
        </div>
      }
      control={
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          <Switch
            checked={source.enabled}
            disabled={busyWrite}
            onChange={onToggleEnabled}
            label={`启用 ${source.id}`}
          />
          <button
            type="button"
            disabled={Boolean(busy) || !source.enabled}
            onClick={() => void runNow()}
            className="ut-btn-sec px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
          >
            <Icon name="play" size={11} />
            <span>{busy ? '拉取中…' : '立即拉取'}</span>
          </button>
          <button
            type="button"
            data-testid={`edit-source-${source.id}`}
            disabled={busyWrite}
            onClick={onEdit}
            className="ut-btn-ghost px-2 py-1 text-xs"
          >
            编辑
          </button>
          <button
            type="button"
            data-testid={`delete-source-${source.id}`}
            disabled={busyWrite}
            onClick={onDelete}
            className="ut-btn-ghost px-2 py-1 text-xs text-[var(--status-danger)]"
          >
            删除
          </button>
        </div>
      }
    >
      {source.last?.err ? (
        <div className="px-3 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] text-xs text-[var(--status-danger)] font-mono break-all">
          {source.last.err}
        </div>
      ) : null}
      {source.missing.length > 0 ? (
        <div className="flex items-center flex-wrap gap-1.5 text-xs">
          <span className="text-[var(--status-warn)]">缺少密钥：</span>
          {source.missing.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => onJumpSecret(sec)}
              className="px-2 py-0.5 rounded-[var(--r-micro)] bg-[var(--status-pending-bg)] text-[var(--status-warn)] font-mono text-[11px] hover:underline"
            >
              {sec} → 去配置
            </button>
          ))}
        </div>
      ) : null}
      <RefusalBanner op={refusal} />
    </SettingsRow>
  )
}

export function SourcesSection({
  sources,
  sourcesForm,
  sourcesDraft,
  setSourcesDraft,
  sourcesErrors,
  sourcesSaveMsg,
  srcBusy,
  srcErr,
  wizardSignal,
  sectionRef,
  onJumpSecret,
  onJumpConfig,
  onReloadSources,
  onOpenAddSource,
  onOpenEditSource,
  onToggleSourceEnabled,
  onDeleteSource,
  onSaveSourcesDraft,
  onResetSourcesDraft,
}: {
  sources: SourcesData['sources']
  sourcesForm: FormPayload | null
  sourcesDraft: unknown
  setSourcesDraft: (v: unknown) => void
  sourcesErrors: FormFieldError[]
  sourcesSaveMsg: string | null
  srcBusy: boolean
  srcErr: string | null
  wizardSignal: number
  sectionRef: RefObject<HTMLDivElement | null>
  onJumpSecret: (name: string) => void
  onJumpConfig: (file: string) => void
  onReloadSources: () => void
  onOpenAddSource: () => void
  onOpenEditSource: (id: string) => void
  onToggleSourceEnabled: (id: string, enabled: boolean) => void
  onDeleteSource: (id: string) => void
  onSaveSourcesDraft: () => void
  onResetSourcesDraft: () => void
}) {
  return (
    <>
      {/* Read-only Information Source Plugins */}
      <SettingsSection
        title="信息源插件（Read-only Sources）"
        description="只读采集外部事实并打上不可信标签后送入分拣账本，支持启停、编辑与删除。"
        actions={
          <button type="button" onClick={() => onJumpConfig('sources.yaml')} className="ut-btn-ghost px-2.5 py-1 text-xs">
            打开 sources.yaml
          </button>
        }
      >
        {sources.length === 0 ? (
          <div className="p-5">
            <EmptyCard
              icon="plug"
              title="还没有配置信息源插件"
              description="可直接一键添加飞书邮箱（feishu-mail）、Git 仓库提交、网页追踪，或挂载遵循 JSON 行协议的自定义 Command 插件。"
              action={
                <button
                  type="button"
                  onClick={onOpenAddSource}
                  className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
                >
                  + 添加第一个信息源
                </button>
              }
            />
          </div>
        ) : (
          sources.map((s) => (
            <SourcePluginRow
              key={s.id}
              source={s}
              busyWrite={srcBusy}
              onJumpSecret={onJumpSecret}
              onRunDone={onReloadSources}
              onToggleEnabled={(en) => onToggleSourceEnabled(s.id, en)}
              onEdit={() => onOpenEditSource(s.id)}
              onDelete={() => onDeleteSource(s.id)}
            />
          ))
        )}
      </SettingsSection>

      {/* Structured sources.yaml Editor (reusing FormFieldRenderer with multiselect, tags, kv, and AddWizard) */}
      <div ref={sectionRef} data-testid="connectors-sources-form" className="flex flex-col gap-4">
        <div className="flex items-end justify-between gap-3 flex-wrap px-0.5">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-[var(--ink-primary)] tracking-tight">
              信息源与观察规则配置（sources.yaml）
            </h2>
            <p className="text-[11.5px] text-[var(--ink-tertiary)] mt-0.5 leading-snug">
              直接编辑飞书观察（私聊、表情回应自动关闭）、其他来源（支持三步向导、插件密钥多选与参数键值）与排除名单，受哈希锁与放宽二次确认保护。
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="sources-form-reset"
              disabled={srcBusy || !sourcesForm}
              onClick={onResetSourcesDraft}
              className="ut-btn-ghost px-2.5 py-1.5 text-xs"
            >
              撤回未存改动
            </button>
            <button
              type="button"
              data-testid="sources-form-save"
              disabled={srcBusy || !sourcesForm || Boolean(sourcesForm?.broken)}
              onClick={onSaveSourcesDraft}
              className="ut-btn-primary px-3.5 py-1.5 text-xs font-medium"
            >
              {srcBusy ? '保存中…' : '保存信息源配置'}
            </button>
          </div>
        </div>

        {sourcesSaveMsg ? (
          <div className="px-3.5 py-2 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)]">
            {sourcesSaveMsg}
          </div>
        ) : null}
        {srcErr ? (
          <div className="px-3.5 py-2 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
            {srcErr}
          </div>
        ) : null}
        {sourcesForm?.broken ? (
          <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
            sources.yaml 解析失败（已设为只读，请点击上方「打开 sources.yaml」在原始 YAML 中修复）：{sourcesForm.broken}
          </div>
        ) : null}

        {sourcesForm ? (
          <div className="flex flex-col gap-5">
            {sourcesForm.spec.sections
              .filter((s) => !s.advanced)
              .map((sec) => {
                const visibleFields = sec.fields.filter(
                  (f) => !f.advanced && visible(f, sourcesDraft, sec.fields),
                )
                if (visibleFields.length === 0) return null
                return (
                  <SettingsSection key={sec.title} title={sec.title} description={sec.help}>
                    {visibleFields.map((f) => (
                      <FormFieldRenderer
                        key={f.key}
                        field={f}
                        path={keyPath(f)}
                        rootValues={sourcesDraft}
                        setRootValues={setSourcesDraft}
                        contextOptions={sourcesForm.context.options}
                        errors={sourcesErrors}
                        showAdvanced={false}
                        readonly={Boolean(sourcesForm.broken)}
                        openWizardSignal={f.key === 'sources' ? wizardSignal : undefined}
                      />
                    ))}
                  </SettingsSection>
                )
              })}
          </div>
        ) : (
          <div className="text-xs text-[var(--ink-tertiary)] px-1">正在读取 sources.yaml 配置表单…</div>
        )}
      </div>
    </>
  )
}
