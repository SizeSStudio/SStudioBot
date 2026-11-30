// Managed loopback SSH tunnel for the desktop client (W7 Beta): lets the Mac app reach a VPS's loopback-only
// sbot-relay (127.0.0.1:7840) without exposing any public port or making the user open a terminal.
// Persists ONLY { host, localPort, remotePort } in userData/tunnel.json — never passwords, keys or tokens.
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { validateTarget } from './bootstrap.ts'

export const DEFAULT_RELAY_PORT = 7840
const BACKOFF_MS = [1000, 2000, 5000, 10_000, 20_000]

export type TunnelConfig = { host: string; localPort: number; remotePort: number }
export type TunnelState = 'off' | 'starting' | 'up' | 'reconnecting' | 'error'
export type TunnelStatus = { state: TunnelState; host: string | null; localPort: number; error?: string }

function validPort(p: number): boolean {
  return Number.isInteger(p) && p >= 1024 && p <= 65535
}

/** Strict ssh -L args: binds loopback only, strict known_hosts, no passwords, no agent forwarding, no -i. */
export function tunnelArgs(cfg: TunnelConfig): string[] {
  validateTarget({ host: cfg.host })
  if (!validPort(cfg.localPort) || !validPort(cfg.remotePort)) {
    throw new Error('端口必须在 1024–65535 之间')
  }
  return [
    '-N', '-T',
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'ConnectTimeout=15',
    '-o', 'LogLevel=ERROR',
    '-L', `127.0.0.1:${cfg.localPort}:127.0.0.1:${cfg.remotePort}`,
    cfg.host,
  ]
}

/** Probe the forwarded relay's /healthz on loopback (no TLS, loopback only). */
export function probeRelayHealth(port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.once('timeout', () => { req.destroy(); resolve(false) })
    req.once('error', () => resolve(false))
  })
}

export function readTunnelConfig(file: string): TunnelConfig | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<TunnelConfig>
    if (typeof raw.host !== 'string' || !validPort(Number(raw.localPort)) || !validPort(Number(raw.remotePort))) return null
    validateTarget({ host: raw.host })
    return { host: raw.host, localPort: Number(raw.localPort), remotePort: Number(raw.remotePort) }
  } catch { return null }
}

export class ManagedTunnel {
  #file: string
  #cfg: TunnelConfig | null = null
  #child: ChildProcess | null = null
  #timer: NodeJS.Timeout | undefined
  #attempt = 0
  #stopped = true
  #status: TunnelStatus = { state: 'off', host: null, localPort: DEFAULT_RELAY_PORT }
  #onChange?: (s: TunnelStatus) => void
  #probe: (port: number) => Promise<boolean>

  constructor(file: string, opts?: { onChange?: (s: TunnelStatus) => void; probe?: (port: number) => Promise<boolean> }) {
    this.#file = file
    this.#onChange = opts?.onChange
    this.#probe = opts?.probe ?? probeRelayHealth
    this.#cfg = readTunnelConfig(file)
  }

  config(): TunnelConfig | null { return this.#cfg }
  status(): TunnelStatus { return { ...this.#status } }

  #set(next: TunnelStatus) {
    this.#status = next
    this.#onChange?.({ ...next })
  }

  /** Save config and start the tunnel; resolves once /healthz answers 200 or rejects after timeout. */
  async start(host: string, localPort = DEFAULT_RELAY_PORT, remotePort = DEFAULT_RELAY_PORT, waitMs = 15_000): Promise<TunnelStatus> {
    const cfg: TunnelConfig = { host: host.trim(), localPort, remotePort }
    tunnelArgs(cfg) // validate before saving or spawning
    this.stop(false)
    this.#cfg = cfg
    writeFileSync(this.#file, JSON.stringify(cfg), { mode: 0o600 })
    this.#stopped = false
    this.#attempt = 0
    this.#spawn()

    const deadline = Date.now() + waitMs
    while (Date.now() < deadline && !this.#stopped) {
      if (await this.#probe(cfg.localPort)) {
        this.#attempt = 0
        this.#set({ state: 'up', host: cfg.host, localPort: cfg.localPort })
        return this.status()
      }
      if (this.#status.state === 'error' && !this.#child && !this.#timer) break
      await new Promise((r) => setTimeout(r, 300))
    }
    this.#set({ state: 'error', host: cfg.host, localPort: cfg.localPort, error: 'SSH 隧道未能连通远端中继（127.0.0.1:7840）' })
    return this.status()
  }

  /** Restore a saved tunnel on app boot without blocking the window. */
  resume(): void {
    const cfg = readTunnelConfig(this.#file)
    if (!cfg) return
    this.#cfg = cfg
    this.#stopped = false
    this.#attempt = 0
    this.#spawn()
    void this.#watchReady(cfg)
  }

  async #watchReady(cfg: TunnelConfig) {
    for (let i = 0; i < 40 && !this.#stopped; i++) {
      if (await this.#probe(cfg.localPort)) {
        this.#attempt = 0
        this.#set({ state: 'up', host: cfg.host, localPort: cfg.localPort })
        return
      }
      await new Promise((r) => setTimeout(r, 400))
    }
  }

  #spawn() {
    if (this.#stopped || !this.#cfg) return
    const cfg = this.#cfg
    this.#set({ state: this.#attempt === 0 ? 'starting' : 'reconnecting', host: cfg.host, localPort: cfg.localPort })
    const child = spawn('ssh', tunnelArgs(cfg), { stdio: ['ignore', 'ignore', 'ignore'] })
    this.#child = child
    child.once('error', () => {
      if (this.#child === child) this.#child = null
      this.#set({ state: 'error', host: cfg.host, localPort: cfg.localPort, error: '无法启动系统 ssh 进程' })
    })
    child.once('close', () => {
      if (this.#child === child) this.#child = null
      if (this.#stopped) return
      const wait = BACKOFF_MS[Math.min(this.#attempt++, BACKOFF_MS.length - 1)]!
      this.#set({ state: 'reconnecting', host: cfg.host, localPort: cfg.localPort })
      this.#timer = setTimeout(() => {
        this.#timer = undefined
        this.#spawn()
        if (this.#cfg) void this.#watchReady(this.#cfg)
      }, wait)
      this.#timer.unref()
    })
  }

  stop(clearConfig = false): void {
    this.#stopped = true
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = undefined }
    if (this.#child) {
      try { this.#child.kill('SIGTERM') } catch { /* already gone */ }
      this.#child = null
    }
    if (clearConfig) {
      this.#cfg = null
      rmSync(this.#file, { force: true })
    }
    this.#set({ state: 'off', host: this.#cfg?.host ?? null, localPort: this.#cfg?.localPort ?? DEFAULT_RELAY_PORT })
  }
}
