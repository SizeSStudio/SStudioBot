// The pieces the W5 screens share: a scrolling page with a way back, sections, a read's loading / error line, a text
// field, choice chips, the widening acknowledgement, and untrusted text (agent output) rendered through the markdown
// whitelist (render/md.ts: no HTML, no remote images, links behind the confirm gate). Everything the hub says is text.
import { useMemo, useState, type ReactNode } from 'react'
import { Link, type Href } from 'expo-router'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { Markdown } from '../render/Markdown.tsx'
import { parseMarkdown } from '../render/md.ts'
import { useWrites } from '../store/hooks.ts'
import { writes } from '../conn/client.ts'
import { Btn, Refusal, Row } from './kit.tsx'

export function Page({ title, back, right, children, testID }: { title: string; back?: { href: Href; label: string }; right?: ReactNode; children: ReactNode; testID?: string }) {
  return (
    <ScrollView testID={testID ?? 'screen'} className="flex-1 bg-background" contentContainerClassName="p-4 gap-3 pb-16" keyboardShouldPersistTaps="handled">
      {back ? <Link href={back.href} className="text-muted-foreground">‹ {back.label}</Link> : null}
      <Row><Text className="text-foreground text-xl font-semibold flex-1">{title}</Text>{right}</Row>
      {children}
    </ScrollView>
  )
}

export function Section({ title, right, children, testID }: { title?: string; right?: ReactNode; children: ReactNode; testID?: string }) {
  return (
    <View testID={testID} className="rounded-lg border border-border p-3 gap-2">
      {title || right ? <Row><Text className="text-foreground font-semibold flex-1">{title}</Text>{right}</Row> : null}
      {children}
    </View>
  )
}

export const Muted = ({ children, n }: { children: ReactNode; n?: number }) => <Text selectable numberOfLines={n} className="text-muted-foreground text-xs">{children}</Text>
export const Txt = ({ children, n, bold }: { children: ReactNode; n?: number; bold?: boolean }) => <Text selectable numberOfLines={n} className={`text-foreground ${bold ? 'font-semibold' : ''}`}>{children}</Text>

/** A read's state: loading, refused, or nothing yet. */
export function GetLine({ g, empty, has }: { g: { loading: boolean; error: string | null }; empty?: string; has?: boolean }) {
  if (g.error) return <Text testID="get-error" className="text-destructive text-xs">{g.error}</Text>
  if (g.loading && !has) return <Muted>在问主…</Muted>
  if (!has && empty) return <Muted>{empty}</Muted>
  return null
}

/** Agent-written text (readings, reviews, memory pages…): the markdown whitelist, never HTML. */
export function Md({ text }: { text: string | null | undefined }) {
  const tree = useMemo(() => parseMarkdown(text ?? ''), [text])
  if (!text) return null
  return <Markdown tree={tree} />
}

export function Field({ value, onChange, placeholder, multiline, testID, secure, mono, max, editable = true }: {
  value: string; onChange: (s: string) => void; placeholder?: string; multiline?: boolean; testID?: string; secure?: boolean; mono?: boolean; max?: number; editable?: boolean
}) {
  return (
    <TextInput testID={testID} value={value} onChangeText={onChange} placeholder={placeholder} multiline={multiline} secureTextEntry={secure}
      maxLength={max} editable={editable} autoCapitalize="none" autoCorrect={!secure && !mono}
      // a secret field: no autofill, no suggestions, nothing the keyboard may keep
      {...(secure ? { autoComplete: 'off' as const, importantForAutofill: 'no' as const, textContentType: 'none' as const, contextMenuHidden: false } : {})}
      style={mono ? { fontFamily: 'Menlo, Consolas, monospace', fontSize: 12 } : undefined}
      className={`border border-border rounded-lg p-2 text-foreground ${multiline ? 'min-h-24' : ''}`} />
  )
}

export function Chips<T extends string>({ options, value, onChange, testID }: { options: readonly { v: T; label: string }[]; value: T | null; onChange: (v: T) => void; testID?: string }) {
  return (
    <View testID={testID} className="flex-row flex-wrap gap-1">
      {options.map((o) => (
        <Pressable key={o.v} accessibilityRole="button" accessibilityState={{ selected: o.v === value }} onPress={() => onChange(o.v)}
          className={`px-2 py-1 rounded-full border ${o.v === value ? 'bg-primary border-primary' : 'border-border'}`}>
          <Text className={`text-xs ${o.v === value ? 'text-primary-foreground' : 'text-foreground'}`}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** A link line to another screen. */
export function Go({ href, label, hint, testID }: { href: Href; label: string; hint?: string; testID?: string }) {
  return (
    <Link href={href} asChild>
      <Pressable testID={testID} className="rounded-lg border border-border px-3 py-3 flex-row items-center gap-2 hover:opacity-80">
        <Text className="text-foreground flex-1">{label}</Text>
        {hint ? <Text className="text-muted-foreground text-xs">{hint}</Text> : null}
        <Text className="text-muted-foreground">›</Text>
      </Pressable>
    </Link>
  )
}

/** The busy op and refusal of one write target, and the refusal line. */
export function useTarget(target: string) {
  return useWrites(writes, (w) => ({ busy: w.busy(target), refusal: w.refusal(target) }))
}
export function TargetRefusal({ target }: { target: string }) {
  const { refusal } = useTarget(target)
  return <Refusal op={refusal} onDismiss={(id) => writes.dismiss(id)} />
}

/**
 * Widening (§底3): the hub said this save loosens these limits. Shown in full; the resend button stays off until I tick
 * the box, and it resends with exactly these keys. Cancel keeps my edits.
 */
export function WidenAck({ keys, notes, onAck, onCancel, busy }: { keys: string[]; notes?: Record<string, string>; onAck: (keys: string[]) => void; onCancel: () => void; busy?: boolean }) {
  const [ticked, setTicked] = useState(false)
  return (
    <View testID="widen-ack" className="rounded-lg border-2 border-destructive p-3 gap-2">
      <Text className="text-destructive font-semibold">这次改动是放宽</Text>
      <Text className="text-foreground text-xs">保存后它能做的比现在多。主说放宽了这些：</Text>
      {keys.map((k) => <Text key={k} selectable className="text-foreground text-xs font-mono">· {k}{notes?.[k] ? `：${notes[k]}` : ''}</Text>)}
      <Pressable testID="widen-tick" accessibilityRole="checkbox" accessibilityState={{ checked: ticked }} onPress={() => setTicked((t) => !t)} className="flex-row items-center gap-2 py-1">
        <View className={`w-5 h-5 rounded border ${ticked ? 'bg-destructive border-destructive' : 'border-border'}`} />
        <Text className="text-foreground text-sm">我知道这是放宽，确实要这样改</Text>
      </Pressable>
      <Row>
        <Btn variant="destructive" label="确认放宽并保存" disabled={!ticked || busy} onPress={() => onAck(keys)} testID="widen-confirm" />
        <Btn variant="ghost" label="先不改" onPress={onCancel} />
      </Row>
    </View>
  )
}

/** Yes / no before a write that can't be taken back here. */
export function useConfirm(): [ReactNode, (q: string, go: () => void) => void] {
  const [ask, setAsk] = useState<{ q: string; go: () => void } | null>(null)
  const node = ask ? (
    <View testID="confirm" className="rounded-lg border border-border p-3 gap-2 bg-muted">
      <Text className="text-foreground text-sm">{ask.q}</Text>
      <Row>
        <Btn variant="primary" label="确定" onPress={() => { const g = ask.go; setAsk(null); g() }} testID="confirm-yes" />
        <Btn variant="ghost" label="算了" onPress={() => setAsk(null)} />
      </Row>
    </View>
  ) : null
  return [node, (q, go) => setAsk({ q, go })]
}
