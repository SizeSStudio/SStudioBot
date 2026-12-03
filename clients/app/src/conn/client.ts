// Mobile/Expo thin React binding over @ut-clients/shared runtime, injecting native crypto/device/push adapters.
import { useSyncExternalStore } from 'react'
import {
  createClientRuntime,
  type ConnState,
  type FeishuGroupsSummary,
  type HubMeta,
  type Pairing,
  type PushState,
} from '../../../shared/src/conn/runtime.ts'
import { device } from '../device/device'
import { pushPref, tokenSource } from '../push/notify'
import { setupCrypto } from './crypto'

const rt = createClientRuntime({
  device,
  setupCrypto,
  tokenSource,
  pushPref,
})

export const {
  cryptoBackend,
  store,
  conn,
  writes,
  actions,
  w5,
  presence,
  push,
  boot,
  pair,
  unpair,
  defaultName,
  reviewFeishuGroups,
} = rt

export function useConn(): ConnState {
  return useSyncExternalStore((f) => conn.subscribe(f), () => conn.state, () => conn.state)
}

export function useHubMeta(): HubMeta | null {
  return useSyncExternalStore((f) => conn.subscribeMeta(f), () => conn.meta, () => conn.meta)
}

export function usePairing(): Pairing | null {
  return useSyncExternalStore((f) => rt.subscribePairing(f), () => rt.getPairing(), () => rt.getPairing())
}

export function usePush(): PushState {
  return useSyncExternalStore((f) => push.subscribe(f), () => push.state, () => push.state)
}

export type { ConnState, FeishuGroupsSummary, HubMeta, Pairing, PushState }
