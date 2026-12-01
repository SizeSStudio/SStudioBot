// The app's one connection and one store (07 「连接」「store」), wired to this platform's socket, key and pairing;
// W3: the write layer on top (writes, actions), presence and the FCM token. Screens read the store through hooks and
// the connection state through useConn().
import { useSyncExternalStore } from 'react'
import type { FeishuGroupsSummary } from '../../../../protocol/api/itself.ts'
import { device } from '../device/device'
import { Store } from '../store/store.ts'
import { pushPref, tokenSource } from '../push/notify'
import { PushRegistrar, type PushState } from '../push/push.ts'
import { makeActions } from './actions.ts'
import { setupCrypto } from './crypto'
import { Connection, type ConnState, type HubMeta, type Pairing } from './machine.ts'
import { Presence } from './presence.ts'
import { Writes } from './writes.ts'
import { makeW5Actions } from '../w5/actions.ts'

export const cryptoBackend = setupCrypto()
export const store = new Store()

let paired: Pairing | null = null
const pairedSubs = new Set<() => void>()
const setPaired = (p: Pairing | null) => { paired = p; for (const f of pairedSubs) f() }

export const conn = new Connection({
  openSocket: (url) => new WebSocket(url) as never,
  signer: device,
  store,
  onPaired: async (p) => { await device.savePairing(p); setPaired(p) },
})

export const writes = new Writes({ conn, store })
export const actions = makeActions(writes, store, () => paired?.device_id ?? null)
/** W5 writes (读参觉改、它自己) */
export const w5 = makeW5Actions(writes, store)
export const presence = new Presence({ send: (p) => { void actions.presence(p) } })
export const push = new PushRegistrar({
  source: tokenSource,
  pref: pushPref,
  send: async (token) => { const r = await actions.setPushToken(token); return r.ok ? { ok: true, body: r.body } : { ok: false, error: r.error } },
  hasToken: () => (paired ? store.get('device', paired.device_id)?.data.push === true : false),
})
conn.subscribe((s) => { if (s.s === 'live') { presence.reconnected(); void push.sync() } })

let booted: Promise<void> | null = null
/** On launch: a stored pairing connects; on the desktop a code main is holding (after the CSP reload) pairs. */
export function boot(): Promise<void> {
  booted ??= (async () => {
    const p = await device.pairing().catch(() => null)
    if (p) { setPaired(p); conn.start({ pairing: p }); return }
    const code = await device.pendingPair().catch(() => null)
    if (code) conn.start({ pair: { code, name: pendingName() ?? defaultName(), platform: device.platform } })
  })()
  return booted
}

/** Pair with a pasted / scanned / opened code. On the desktop the page reloads and boot() carries on. */
export async function pair(text: string, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
  keepName(name)
  const r = await device.beginPair(text)
  if (!r.ok) return r
  if ('code' in r) conn.start({ pair: { code: r.code, name: name.trim() || defaultName(), platform: device.platform } })
  return { ok: true }
}

/** Unpair here (the hub still lists this device until it is removed there; 07 设备页). */
export async function unpair(): Promise<void> {
  conn.stop()
  writes.clear()
  store.reset()
  await device.forget()
  setPaired(null)
}

// the desktop reloads between taking the code and pairing; the name I typed waits in sessionStorage (not a secret)
const NAME_KEY = 'ut.pair-name'
const LEGACY_NAME_KEY = 'sbot.pair-name'
const ss = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : null)
function keepName(n: string) { try { ss()?.setItem(NAME_KEY, n.trim()) } catch { /* only a convenience */ } }
function pendingName(): string | null {
  try {
    const s = ss()
    const n = s?.getItem(NAME_KEY) || s?.getItem(LEGACY_NAME_KEY)
    s?.removeItem(NAME_KEY)
    s?.removeItem(LEGACY_NAME_KEY)
    return n || null
  } catch { return null }
}

export const defaultName = () => ({ android: '安卓手机', macos: 'Mac 桌面', windows: 'Windows 桌面', linux: 'Linux 桌面' } as Record<string, string>)[device.platform] ?? '这台设备'

export function useConn(): ConnState {
  return useSyncExternalStore((f) => conn.subscribe(f), () => conn.state, () => conn.state)
}

export function useHubMeta(): HubMeta | null {
  return useSyncExternalStore((f) => conn.subscribeMeta(f), () => conn.meta, () => conn.meta)
}

export function usePairing(): Pairing | null {
  return useSyncExternalStore((f) => { pairedSubs.add(f); return () => { pairedSubs.delete(f) } }, () => paired, () => paired)
}

export function usePush(): PushState {
  return useSyncExternalStore((f) => push.subscribe(f), () => push.state, () => push.state)
}

export type { FeishuGroupsSummary }

/** Explicit owner confirmation for Feishu group/DM observer activation (DESIGN §触2.5). */
export async function reviewFeishuGroups(
  defaultAct: 'always' | 'when_mentioned',
): Promise<{ ok: true; groups: FeishuGroupsSummary } | { ok: false; error: string }> {
  const client_op_id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  try {
    const r = await conn.request('POST', '/api/v1/connectors/feishu/groups/review', {
      body: { default: defaultAct },
      client_op_id,
    })
    if (r.status === 200) {
      const body = r.body as { ok?: boolean; groups?: FeishuGroupsSummary } | null
      if (body?.groups) return { ok: true, groups: body.groups }
    }
    const msg = (r.body as { error?: string } | null)?.error
    return { ok: false, error: msg || `开启飞书群观察失败（HTTP ${r.status}）` }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '开启飞书群观察失败' }
  }
}
