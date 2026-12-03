import { useEffect, useState } from 'react'
import type { z } from 'zod'
import type { FormFieldError, FormPayload } from '../../../../../../protocol/api/config-form.ts'
import type { ConfigListRes, ConfigRawRes, ConfigRefused } from '../../../../../../protocol/api/itself.ts'
import { w5, writes } from '../../../conn/client.ts'
import { keyPath, visible } from '../../../../../shared/src/w5/form.ts'
import {
  ModalSheet,
  SegmentedControl,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  Switch,
} from '../../../components/ui.tsx'
import { fmtTime, RefusalBanner, useTarget } from '../../../lib/runtime.tsx'
import { useHubGet } from '../../../lib/workbench.ts'
import { FormFieldRenderer } from './FormFieldRenderer.tsx'

type ConfigListData = z.infer<typeof ConfigListRes>
type ConfigRawData = z.infer<typeof ConfigRawRes>
type ConfigRefusedData = z.infer<typeof ConfigRefused>

export function ConfigPane({ initialFile }: { initialFile?: string | null }) {
  const { data: listRes } = useHubGet<ConfigListData>('/api/v1/config')
  const [selectedFile, setSelectedFile] = useState<string>(initialFile || 'models.yaml')
  const [rawMode, setRawMode] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [formValues, setFormValues] = useState<unknown>(null)
  const [rawYaml, setRawYaml] = useState('')
  const [needAck, setNeedAck] = useState<string[] | null>(null)
  const [fieldErrors, setFieldErrors] = useState<FormFieldError[]>([])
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
  useEffect(() => { if (formRes) { setFormValues(formRes.values); setFieldErrors([]) } }, [formRes])
  useEffect(() => { if (rawRes) setRawYaml(rawRes.yaml) }, [rawRes])

  const targetKey = isOwnerProfile ? 'profile' : `config:${selectedFile}`
  const { busy, refusal } = useTarget(targetKey)

  const doSave = async (ack?: string[]) => {
    setSaveMsg(null)
    setNeedAck(null)
    setFieldErrors([])
    const r =
      effectiveRaw || !formPath
        ? await w5.saveConfigRaw(selectedFile, rawYaml, rawRes?.hash ?? '', ack)
        : isOwnerProfile
          ? await w5.saveProfile(formValues, formRes?.hash ?? '', ack)
          : await w5.saveConfigForm(selectedFile, formValues, formRes?.hash ?? '', ack)

    if (r.ok) {
      const stale = writes.refusal(targetKey)
      if (stale) writes.dismiss(stale.id)
      setFieldErrors([])
      setSaveMsg('已保存并写入配置仓库 git 版本')
      if (effectiveRaw || !formPath) reloadRaw()
      else reloadForm()
    } else {
      const body = r.body as ConfigRefusedData | undefined
      if (body?.need_ack?.length) {
        const stale = writes.refusal(targetKey)
        if (stale) writes.dismiss(stale.id)
        setNeedAck(body.need_ack)
      } else if (body?.errors?.length) {
        setFieldErrors(body.errors)
      }
    }
  }

  const history = formRes?.history ?? rawRes?.history ?? []

  return (
    <div className="flex flex-col gap-5">
      <SettingsPageHeader
        title="高级配置"
        description="按文件编辑主节点结构化配置或原始 YAML，所有改动受哈希锁与放宽二次确认保护"
        actions={
          <>
            {formPath && !isOwnerProfile ? (
              <SegmentedControl<'form' | 'raw'>
                size="sm"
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
              data-testid="config-save-btn"
              disabled={Boolean(busy)}
              onClick={() => void doSave()}
              className="ut-btn-primary px-4 py-1.5 text-[13px] font-medium"
            >
              {busy ? '保存中…' : '保存更改'}
            </button>
          </>
        }
      />

      {/* Quiet File Selector Strip + Advanced Toggle */}
      <div className="flex items-center justify-between gap-3 flex-wrap pb-1 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-1 flex-wrap" role="tablist" aria-label="配置文件">
          {files.map((f) => {
            const active = selectedFile === f.file
            return (
              <button
                key={f.file}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`config-file-${f.file}`}
                onClick={() => { setSelectedFile(f.file); setSaveMsg(null); setNeedAck(null); setFieldErrors([]) }}
                className={`px-3 py-1.5 rounded-[var(--r-inset)] text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {f.title || f.file}
              </button>
            )
          })}
        </div>
        {!effectiveRaw && formPath ? (
          <div className="flex items-center gap-2 text-[13px] text-[var(--ink-secondary)] shrink-0">
            <span>高级字段</span>
            <Switch
              checked={showAdvanced}
              onChange={setShowAdvanced}
              label="显示高级字段"
              testId="config-advanced-switch"
            />
          </div>
        ) : null}
      </div>

      {saveMsg ? (
        <div className="px-4 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-[13px] text-[var(--status-ok)]">
          {saveMsg}
        </div>
      ) : null}
      <RefusalBanner op={refusal} />

      {/* Structured Sections or Raw YAML */}
      {!effectiveRaw && formPath && formRes ? (
        <div className="flex flex-col gap-6">
          {formRes.broken ? (
            <div className="px-4 py-3 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-[13px] text-[var(--status-danger)]">
              当前配置文件解析失败（已设为只读，请切到「原始 YAML」修复）：{formRes.broken}
            </div>
          ) : null}
          {formRes.spec.sections
            .filter((s) => showAdvanced || !s.advanced)
            .map((sec) => {
              const visibleFields = sec.fields.filter(
                (f) => (showAdvanced || !f.advanced) && visible(f, formValues, sec.fields),
              )
              if (visibleFields.length === 0) return null
              const singleStructured =
                visibleFields.length === 1 &&
                (visibleFields[0]!.type === 'group' ||
                  visibleFields[0]!.type === 'map' ||
                  visibleFields[0]!.type === 'list')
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
                      errors={fieldErrors}
                      showAdvanced={showAdvanced}
                      readonly={Boolean(formRes.broken)}
                      hideHeader={singleStructured}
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
            rows={20}
            className="w-full p-3.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 font-mono text-[13px] leading-relaxed text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
      )}

      {/* History Rollback */}
      {history.length > 0 ? (
        <SettingsSection title="版本历史">
          {history.slice(0, 6).map((h) => (
            <SettingsRow
              key={h.sha}
              icon="git"
              title={h.subject}
              badge={<span className="font-mono text-xs text-[var(--ink-tertiary)]">{h.sha.slice(0, 7)}</span>}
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
                  className="ut-btn-sec px-3 py-1.5 text-[13px]"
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
          <ul className="list-disc pl-5 text-[13px] font-mono text-[var(--ink-primary)] space-y-1.5">
            {(needAck ?? []).map((k) => <li key={k}>{k}</li>)}
          </ul>
          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setNeedAck(null)} className="ut-btn-ghost px-3.5 py-1.5 text-[13px]">
              取消
            </button>
            <button
              type="button"
              onClick={() => void doSave(needAck ?? undefined)}
              className="ut-btn-primary px-4 py-1.5 text-[13px] font-medium"
            >
              确认放宽并保存
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  )
}
