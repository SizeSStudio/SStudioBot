import { memo } from 'react'
import type { FormField, FormPayload } from '../../../../../../protocol/api/config-form.ts'
import {
  display,
  getAt,
  keyPath,
  parseInput,
  setAt,
  visible,
  widenNote,
  type Path,
} from '../../../../../app/src/w5/form.ts'
import { SegmentedControl, SelectField, SettingsRow, StatusPill, Switch } from '../../../components/ui.tsx'
import { Icon } from '../../../lib/icons.tsx'

// ── 6. Full Structured Config Editor (supports scalar, group, list, map, WidenAck, Raw YAML & Rollback) ──

interface FormFieldRendererProps {
  field: FormField
  path: Path
  rootValues: unknown
  setRootValues: (updater: (prev: unknown) => unknown) => void
  contextOptions: FormPayload['context']['options']
}

// A field renders only from the subtree at `path`; setAt copies just the edited branch and shares the rest, so an
// unchanged subtree is the same object and the field can skip. Without this every keystroke re-rendered the whole form.
function sameField(a: FormFieldRendererProps, b: FormFieldRendererProps): boolean {
  if (a.field !== b.field || a.setRootValues !== b.setRootValues || a.contextOptions !== b.contextOptions) return false
  if (a.path.length !== b.path.length || a.path.some((k, i) => k !== b.path[i])) return false
  return Object.is(getAt(a.rootValues, a.path), getAt(b.rootValues, b.path))
}

export const FormFieldRenderer = memo(FormFieldRendererImpl, sameField)

function FormFieldRendererImpl({ field, path, rootValues, setRootValues, contextOptions }: FormFieldRendererProps) {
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
