// A config form the hub describes (protocol/api/config-form.ts), drawn from its spec: scalars as inputs, groups nested,
// lists and maps with add / remove. Values are edited by path (src/w5/form.ts); the hub validates and decides what
// widens. Labels, help and option text come from the hub: plain text.
import { useState } from 'react'
import { Switch, Text, View } from 'react-native'
import type { FormContext, FormField, FormSpec } from '../../../../protocol/api/config-form.ts'
import { Btn, Row } from '../ui/kit.tsx'
import { Chips, Field, Muted, Section } from '../ui/page.tsx'
import { display, getAt, keyPath, parseInput, setAt, visible, widenNote, type Path } from '../w5/form.ts'

type Ctx = { values: unknown; set: (path: Path, v: unknown) => void; context: FormContext; readonly: boolean; errors: Map<string, string> }

export function ConfigForm({ spec, values, onChange, context, readonly, errors }: {
  spec: FormSpec; values: unknown; onChange: (v: unknown) => void; context: FormContext; readonly?: boolean; errors?: { path: (string | number)[]; message: string }[]
}) {
  const [advanced, setAdvanced] = useState(false)
  const ctx: Ctx = {
    values, context, readonly: !!readonly,
    set: (path, v) => onChange(setAt(values, path, v)),
    errors: new Map((errors ?? []).map((e) => [e.path.join('.'), e.message])),
  }
  const hasAdvanced = spec.sections.some((s) => s.advanced || s.fields.some((f) => f.advanced))
  return (
    <View className="gap-3" testID="config-form">
      {spec.summary ? <Muted>{spec.summary}</Muted> : null}
      {spec.sections.filter((s) => advanced || !s.advanced).map((s) => (
        <Section key={s.title} title={s.title}>
          {s.help ? <Muted>{s.help}</Muted> : null}
          <Fields fields={s.fields} base={[]} ctx={ctx} advanced={advanced} />
        </Section>
      ))}
      {hasAdvanced ? <Btn small variant="ghost" label={advanced ? '收起高级' : '显示高级'} onPress={() => setAdvanced((a) => !a)} /> : null}
    </View>
  )
}

function Fields({ fields, base, ctx, advanced }: { fields: readonly FormField[]; base: Path; ctx: Ctx; advanced: boolean }) {
  const parent = getAt(ctx.values, base)
  return (
    <>
      {fields.filter((f) => (advanced || !f.advanced) && visible(f, parent, fields)).map((f) => (
        <FieldRow key={f.key} f={f} path={[...base, ...keyPath(f)]} ctx={ctx} advanced={advanced} />
      ))}
    </>
  )
}

function Label({ f, err }: { f: FormField; err?: string }) {
  const w = widenNote(f)
  return (
    <View className="gap-0.5">
      <Text className="text-foreground text-sm">{f.label}{f.unit ? `（${f.unit}）` : ''}{f.required ? ' *' : ''}</Text>
      {f.help ? <Muted>{f.help}</Muted> : null}
      {w ? <Text className="text-destructive text-xs">放宽：{w}</Text> : null}
      {err ? <Text testID="field-error" className="text-destructive text-xs">✗ {err}</Text> : null}
    </View>
  )
}

function FieldRow({ f, path, ctx, advanced }: { f: FormField; path: Path; ctx: Ctx; advanced: boolean }) {
  const v = getAt(ctx.values, path)
  const err = ctx.errors.get(path.join('.'))
  const ro = ctx.readonly || !!f.readonly
  if (f.type === 'group') {
    return (
      <View className="gap-2 border-l-2 border-border pl-2">
        <Label f={f} err={err} />
        <Fields fields={f.fields ?? []} base={path} ctx={ctx} advanced={advanced} />
      </View>
    )
  }
  if (f.type === 'list') return <ListRow f={f} path={path} ctx={ctx} advanced={advanced} err={err} />
  if (f.type === 'map') return <MapRow f={f} path={path} ctx={ctx} advanced={advanced} err={err} />
  return (
    <View className="gap-1">
      <Label f={f} err={err} />
      <Scalar f={f} v={v} ro={ro} ctx={ctx} onSet={(x) => ctx.set(path, x)} />
      {f.usage && ctx.context.usage[f.usage] !== undefined ? <Muted>今天用了 {ctx.context.usage[f.usage]}</Muted> : null}
    </View>
  )
}

function choices(f: FormField, ctx: Ctx) {
  if (f.options) return f.options
  if (f.optionsFrom) return ctx.context.options[f.optionsFrom] ?? []
  return null
}

function Scalar({ f, v, ro, ctx, onSet }: { f: FormField; v: unknown; ro: boolean; ctx: Ctx; onSet: (v: unknown) => void }) {
  const opts = choices(f, ctx)
  if (f.type === 'bool') {
    const on = (v ?? f.default) === true
    return <Switch value={on} disabled={ro} onValueChange={(x) => onSet(x)} />
  }
  if ((f.type === 'select' || f.type === 'segment' || f.type === 'picker') && opts && !f.open) {
    const cur = v ?? f.default
    return <Chips options={opts.map((o) => ({ v: String(o.value), label: o.label }))} value={cur === undefined ? null : String(cur)}
      onChange={(s) => { if (!ro) onSet(opts.find((o) => String(o.value) === s)?.value ?? s) }} />
  }
  if (f.type === 'multiselect' && opts) {
    const cur = Array.isArray(v) ? v.map(String) : []
    return (
      <Row wrap>
        {opts.map((o) => {
          const on = cur.includes(String(o.value))
          return <Btn key={String(o.value)} small variant={on ? 'primary' : 'outline'} label={o.label} disabled={ro}
            onPress={() => onSet(on ? cur.filter((x) => x !== String(o.value)) : [...cur, String(o.value)])} />
        })}
      </Row>
    )
  }
  return <TextScalar f={f} v={v} ro={ro} onSet={onSet} />
}

/** typed text; the value updates when it parses, the bad text stays on screen with why */
function TextScalar({ f, v, ro, onSet }: { f: FormField; v: unknown; ro: boolean; onSet: (v: unknown) => void }) {
  const [text, setText] = useState(() => display(f, v))
  const [bad, setBad] = useState<string | null>(null)
  return (
    <View className="gap-0.5">
      <Field value={text} editable={!ro} multiline={f.type === 'kv'} mono={f.type === 'kv'} placeholder={f.placeholder ?? (f.default !== undefined ? `默认 ${display(f, f.default)}` : undefined)}
        onChange={(t) => {
          setText(t)
          const p = parseInput(f, t)
          if ('error' in p) setBad(p.error); else { setBad(null); onSet(p.value) }
        }} />
      {bad ? <Text className="text-destructive text-xs">{bad}</Text> : null}
    </View>
  )
}

function ListRow({ f, path, ctx, advanced, err }: { f: FormField; path: Path; ctx: Ctx; advanced: boolean; err?: string }) {
  const items = Array.isArray(getAt(ctx.values, path)) ? (getAt(ctx.values, path) as unknown[]) : []
  const ro = ctx.readonly || !!f.readonly
  const objectItems = !!f.fields?.length
  return (
    <View className="gap-2 border-l-2 border-border pl-2">
      <Label f={f} err={err} />
      {items.map((it, i) => (
        <View key={i} className="gap-1 border-b border-border pb-2">
          {objectItems ? <Fields fields={f.fields!} base={[...path, i]} ctx={ctx} advanced={advanced} /> : (
            <TextScalar f={{ ...f, type: f.valueType === 'number' ? 'number' : 'text' }} v={it} ro={ro} onSet={(x) => ctx.set([...path, i], x)} />
          )}
          {!ro && f.removable !== false ? <Btn small variant="ghost" label="去掉这一项" onPress={() => ctx.set([...path, i], undefined)} /> : null}
        </View>
      ))}
      {!ro && (f.maxItems === undefined || items.length < f.maxItems) ? (
        <Btn small label={f.add?.label ?? '加一项'} onPress={() => ctx.set([...path, items.length], objectItems ? { ...(f.add?.defaults ?? {}) } : '')} />
      ) : null}
    </View>
  )
}

function MapRow({ f, path, ctx, advanced, err }: { f: FormField; path: Path; ctx: Ctx; advanced: boolean; err?: string }) {
  const raw = getAt(ctx.values, path)
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const skip = new Set(f.excludeKeys ?? [])
  const keys = Object.keys(obj).filter((k) => !skip.has(k))
  const ro = ctx.readonly || !!f.readonly
  const [newKey, setNewKey] = useState('')
  const pattern = f.keyField?.pattern ? new RegExp(f.keyField.pattern) : null
  const keyOk = !!newKey.trim() && !(newKey.trim() in obj) && (!pattern || pattern.test(newKey.trim()))
  return (
    <View className="gap-2 border-l-2 border-border pl-2">
      <Label f={f} err={err} />
      {keys.map((k) => (
        <View key={k} className="gap-1 border-b border-border pb-2">
          <Text className="text-foreground font-mono text-xs">{k}</Text>
          {f.fields?.length ? <Fields fields={f.fields} base={[...path, k]} ctx={ctx} advanced={advanced} /> : (
            <TextScalar f={{ ...f, type: f.valueType === 'number' ? 'number' : 'text' }} v={obj[k]} ro={ro} onSet={(x) => ctx.set([...path, k], x)} />
          )}
          {!ro && f.removable !== false ? <Btn small variant="ghost" label={`去掉 ${k}`} onPress={() => ctx.set([...path, k], undefined)} /> : null}
        </View>
      ))}
      {!ro ? (
        <Row>
          <View className="flex-1"><Field value={newKey} onChange={setNewKey} placeholder={f.keyField?.placeholder ?? f.keyField?.label ?? '新的名字'} max={100} /></View>
          <Btn small label={f.add?.label ?? '加'} disabled={!keyOk} onPress={() => { ctx.set([...path, newKey.trim()], f.fields?.length ? { ...(f.add?.defaults ?? {}) } : ''); setNewKey('') }} />
        </Row>
      ) : null}
      {newKey && pattern && !pattern.test(newKey.trim()) ? <Muted>{f.keyField?.patternHint ?? '名字的格式不对'}</Muted> : null}
    </View>
  )
}
