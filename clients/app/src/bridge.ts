// What Electron's preload gives the page (07 bridge; desktop/preload.cjs). Android has no bridge: it uses the
// device-key module directly. The private key never crosses: the page gets a public key and signatures.
import type { PairCode } from '../../../protocol/pair.ts'
import type { Pairing, SigPurpose } from './conn/machine.ts'

export type BootstrapPreflight = {
  ok: boolean
  os: string
  node: string | null
  nodeMajor: number | null
  git: boolean
  curl: boolean
  openssl: boolean
  sudo: boolean
  systemd: boolean
  sbotUser: boolean
  sbotHGroup: boolean
  hubActive: boolean
  relayActive: boolean
  data: 'absent' | 'hub_only' | 'present'
}

export type BootstrapResult = BootstrapPreflight | { ok: false; error: string }
export type BootstrapActionResult = { ok: true } | { ok: false; error: string }
export type TunnelStatus = { state: 'off' | 'starting' | 'up' | 'reconnecting' | 'error'; host: string | null; localPort: number; error?: string }

export type UpdateState = {
  status: 'idle' | 'checking' | 'up_to_date' | 'available' | 'downloading' | 'installing' | 'ready' | 'error'
  currentVersion: string
  latestVersion: string | null
  releaseUrl: string | null
  assetName: string | null
  progressPct: number | null
  error: string | null
}

export type UtBridge = {
  device: { publicKey(): Promise<string>; sign(handshakeHash: string, challenge: string, purpose: SigPurpose): Promise<string> }
  pair: {
    /** main checks the code and the key store (refuses basic_text), keeps the code in memory, reloads for the CSP */
    accept(link: string): Promise<{ ok: true } | { ok: false; error: string }>
    pending(): Promise<PairCode | null>
    cancel(): Promise<void>
    save(p: Pairing): Promise<void>
    current(): Promise<Pairing | null>
    forget(): Promise<void>
    onLink(cb: (link: string) => void): void
  }
  link: { open(url: string): Promise<boolean> }
  /** W3: agent HTML → main checks sha256(bytes) = sha, writes <temp>/ut-html/<sha>.html, opens it in the system
   * browser; false = refused. Older desktop builds don't have it. */
  html?: { open(sha: string, bytes: Uint8Array): Promise<boolean> }
  /** W7 Mac-only SSH setup & managed loopback tunnel; main process returns redacted, structured results only. */
  bootstrap?: {
    preflight(target: { host: string }): Promise<BootstrapResult>
    initialize(target: { host: string }, confirmation: string): Promise<BootstrapResult>
    provision(target: { host: string }, confirmation: string): Promise<BootstrapActionResult>
    connectExisting(target: { host: string }): Promise<BootstrapActionResult>
    upgrade?: (target: { host: string }) => Promise<BootstrapActionResult>
    restart?: (target: { host: string }) => Promise<BootstrapActionResult>
    tunnelStatus(): Promise<TunnelStatus>
    onTunnelStatus?: (cb: (st: TunnelStatus) => void) => () => void
    onProgress(cb: (step: string) => void): () => void
  }
  /** Desktop native OS notifications & dock badge (Electron main process). */
  notify?: {
    show(opts: { title: string; body: string; ref?: string }): Promise<void>
    badge(count: number): Promise<void>
    onClick(cb: (ref: string) => void): () => void
  }
  /** Desktop in-app updater (GitHub Releases, SHA-256 verified in main process). */
  updater?: {
    state(): Promise<UpdateState>
    check(): Promise<UpdateState>
    download(): Promise<UpdateState>
    onStatus(cb: (st: UpdateState) => void): () => void
  }
  /** Desktop main-process fallback for probing an upstream provider when the connected Hub is older (no /api/v1/models/probe). */
  models?: {
    probe(req: { base_url: string; auth?: 'bearer' | 'x-api-key'; api_key: string }): Promise<{
      ok: boolean
      status: number | null
      latency_ms: number
      path: string | null
      models: { id: string; name?: string; owned_by?: string }[]
      error: string | null
      via?: 'desktop'
    }>
  }
}

export type SbotBridge = UtBridge

export const bridge: UtBridge | undefined =
  typeof window !== 'undefined'
    ? ((window as unknown as { ut?: UtBridge; sbot?: UtBridge }).ut ?? (window as unknown as { sbot?: UtBridge }).sbot)
    : undefined
