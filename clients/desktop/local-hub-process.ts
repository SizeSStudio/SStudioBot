// Embedded Node 24 child-process lifecycle management (loopback Relay, Hub, and local KB Node),
// graceful shutdown, readiness waits, and bounded exponential crash recovery.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { LocalHubProgressStep } from '../shared/src/bridge.ts'
import {
  appendLocalHubLog,
  buildBaseChildEnv,
  resolveHubDbPath,
  resolveLocalLarkHome,
} from './local-hub-bootstrap.ts'
import {
  adminSocketRequest,
  probeHealthz,
  probeLocalNodeConnected,
} from './local-hub-probe.ts'

export const MAX_CRASH_RETRIES = 3

/** Compute exponential backoff delay (ms) for restart attempt `attempt >= 1`. */
export function computeRestartBackoffMs(attempt: number): number {
  return 1500 * Math.pow(2, Math.max(0, attempt - 1))
}

/** Gracefully terminate a child process with SIGTERM, escalating to SIGKILL after `timeoutMs`. */
export function stopChild(child: ChildProcess | null, timeoutMs: number): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(killTimer)
      resolve()
    }
    child.once('exit', finish)
    const killTimer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* already gone */ }
      setTimeout(finish, 300).unref()
    }, timeoutMs)
    killTimer.unref()
    try { child.kill('SIGTERM') } catch { finish() }
  })
}

export type LocalHubProcessSupervisorOpts = {
  dataDir: string
  nodeExec: string
  userHome: string
  isRunning: () => boolean
  ensureKbConfig: () => string
  onRecovering: (error: string) => void
  onRecoveryFailed: (error: string) => void
  onRecoveryTrigger: () => Promise<void>
}

export type StartCoreProcessOpts = {
  runtimeRoot: string
  relayYaml: string
  relayPort: number
  proxyPort: number
  onProgress?: (step: LocalHubProgressStep) => void
}

export class LocalHubProcessSupervisor {
  readonly #opts: LocalHubProcessSupervisorOpts
  #relayProc: ChildProcess | null = null
  #hubProc: ChildProcess | null = null
  #nodeProc: ChildProcess | null = null
  #stopping = false
  #crashCount = 0
  #nodeCrashCount = 0
  #startedAt = 0
  #restartTimer: ReturnType<typeof setTimeout> | null = null
  #nodeRestartTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: LocalHubProcessSupervisorOpts) {
    this.#opts = opts
  }

  get isStopping(): boolean {
    return this.#stopping
  }

  isCoreAlive(): boolean {
    return Boolean(
      this.#relayProc && this.#relayProc.exitCode === null &&
      this.#hubProc && this.#hubProc.exitCode === null,
    )
  }

  isNodeRunning(): boolean {
    return Boolean(this.#nodeProc && this.#nodeProc.exitCode === null)
  }

  clearTimers(): void {
    if (this.#restartTimer) { clearTimeout(this.#restartTimer); this.#restartTimer = null }
    if (this.#nodeRestartTimer) { clearTimeout(this.#nodeRestartTimer); this.#nodeRestartTimer = null }
  }

  prepareForStart(): void {
    this.clearTimers()
    this.#stopping = false
  }

  markRunning(startedAt = Date.now()): void {
    this.#startedAt = startedAt
  }

  resetCrashCount(): void {
    this.#crashCount = 0
  }

  beginStopping(): void {
    this.#stopping = true
    this.clearTimers()
  }

  #scheduleCrashRecovery(reason: string): void {
    if (this.#stopping || this.#restartTimer) return
    if (Date.now() - this.#startedAt > 60_000) this.#crashCount = 0
    this.#crashCount++
    appendLocalHubLog(this.#opts.dataDir, 'recovery', `${reason} (attempt ${this.#crashCount}/${MAX_CRASH_RETRIES})`)
    if (this.#crashCount > MAX_CRASH_RETRIES) {
      this.#opts.onRecoveryFailed(`${reason}（自动重启 ${MAX_CRASH_RETRIES} 次失败）`)
      return
    }
    const delayMs = computeRestartBackoffMs(this.#crashCount)
    this.#opts.onRecovering(`${reason}，${Math.round(delayMs / 1000)} 秒后自动恢复…`)
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null
      if (this.#stopping) return
      void (async () => {
        await this.stopCoreProcs()
        if (this.#stopping) return
        try {
          await this.#opts.onRecoveryTrigger()
        } catch (e) {
          appendLocalHubLog(this.#opts.dataDir, 'recovery', e instanceof Error ? e.message : String(e))
        }
      })()
    }, delayMs)
    this.#restartTimer.unref()
  }

  /** Start loopback Relay + Hub child processes and wait until Hub registers with Relay. */
  async startCore(opts: StartCoreProcessOpts): Promise<{ hubPk: string | null; baseEnv: NodeJS.ProcessEnv }> {
    const { dataDir, nodeExec, userHome } = this.#opts
    const relayEntry = path.join(opts.runtimeRoot, 'relay', 'src', 'main.ts')
    const hubEntry = path.join(opts.runtimeRoot, 'hub', 'src', 'main.ts')
    const baseEnv = buildBaseChildEnv(userHome)

    // 1) Start loopback Relay
    opts.onProgress?.('relay')
    const relayErr: string[] = []
    let relaySpawnErr: Error | null = null
    const relayProc = spawn(nodeExec, [relayEntry], {
      cwd: dataDir,
      env: { ...baseEnv, UT_RELAY_CONFIG: opts.relayYaml, RELAY_CONFIG: opts.relayYaml },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.#relayProc = relayProc
    relayProc.once('error', (err) => {
      relaySpawnErr = err
      appendLocalHubLog(dataDir, 'relay', `spawn error: ${err.message}`)
    })
    relayProc.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8')
      relayErr.push(s)
      if (relayErr.length > 20) relayErr.shift()
      if (/error|fail|exception/i.test(s)) appendLocalHubLog(dataDir, 'relay', s)
    })
    relayProc.once('exit', (code, signal) => {
      if (this.#relayProc === relayProc) this.#relayProc = null
      if (!this.#stopping && this.#opts.isRunning()) {
        appendLocalHubLog(dataDir, 'relay', `exited unexpectedly (code=${code ?? 'null'}, sig=${signal ?? 'null'})`)
        this.#scheduleCrashRecovery('本地中继进程意外退出')
      }
    })

    const relayDeadline = Date.now() + 12_000
    let relayUp = false
    while (Date.now() < relayDeadline) {
      if (relaySpawnErr) throw relaySpawnErr
      if (relayProc.exitCode !== null) {
        throw new Error(`本地中继启动失败（退出码 ${relayProc.exitCode}）`)
      }
      if (await probeHealthz(opts.relayPort)) { relayUp = true; break }
      await new Promise((r) => setTimeout(r, 100))
    }
    if (!relayUp) throw new Error('本地中继启动超时（127.0.0.1 /healthz 无响应）')

    // 2) Start Hub pointing at UT_HOME = dataDir
    opts.onProgress?.('hub')
    const { larkHome, reusedHostHome } = resolveLocalLarkHome(dataDir, userHome)
    const hubErr: string[] = []
    let hubSpawnErr: Error | null = null
    const hubProc = spawn(nodeExec, [hubEntry], {
      cwd: dataDir,
      env: {
        ...baseEnv,
        UT_HOME: dataDir,
        SBOT_HOME: dataDir,
        UT_PORT: String(opts.proxyPort),
        SBOT_PORT: String(opts.proxyPort),
        UT_LARK_HOME: larkHome,
        SBOT_LARK_HOME: larkHome,
        ...(reusedHostHome ? { UT_LARK_REUSED_HOST: '1' } : {}),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.#hubProc = hubProc
    hubProc.once('error', (err) => {
      hubSpawnErr = err
      appendLocalHubLog(dataDir, 'hub', `spawn error: ${err.message}`)
    })
    hubProc.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8')
      hubErr.push(s)
      if (hubErr.length > 30) hubErr.shift()
      if (/error|fail|exception/i.test(s)) appendLocalHubLog(dataDir, 'hub', s)
    })
    hubProc.once('exit', (code, signal) => {
      if (this.#hubProc === hubProc) this.#hubProc = null
      if (!this.#stopping && this.#opts.isRunning()) {
        appendLocalHubLog(dataDir, 'hub', `exited unexpectedly (code=${code ?? 'null'}, sig=${signal ?? 'null'})`)
        this.#scheduleCrashRecovery('本地主节点进程意外退出')
      }
    })

    const runDir = path.join(dataDir, 'run')
    const hubDeadline = Date.now() + 25_000
    let connected = false
    let detectedHubPk: string | null = null
    while (Date.now() < hubDeadline) {
      if (hubSpawnErr) throw hubSpawnErr
      if (hubProc.exitCode !== null) {
        throw new Error(`本地主节点启动失败（退出码 ${hubProc.exitCode}）`)
      }
      try {
        const res = await adminSocketRequest(runDir, 'GET', '/api/v1/status', undefined, 1500)
        const st = res.body as { relay?: { connected?: boolean }; hub_pk?: string } | undefined
        if (res.status === 200 && st?.relay?.connected === true) {
          if (typeof st.hub_pk === 'string' && st.hub_pk.length > 0) detectedHubPk = st.hub_pk
          connected = true
          break
        }
      } catch {
        // hub still booting or admin socket not ready yet
      }
      await new Promise((r) => setTimeout(r, 150))
    }
    if (!connected) throw new Error('本地主节点启动超时（未能在 25 秒内连上本地中继）')

    return { hubPk: detectedHubPk, baseEnv }
  }

  #spawnLocalNode(runtimeRoot: string, baseEnv: NodeJS.ProcessEnv): ChildProcess | null {
    const { dataDir, nodeExec, userHome } = this.#opts
    const nodeEntry = path.join(runtimeRoot, 'node', 'src', 'main.ts')
    if (!existsSync(nodeEntry)) return null

    const nodeStateDir = path.join(dataDir, 'node', 'state')
    const nodeConfigDir = path.join(dataDir, 'node', 'config')
    mkdirSync(nodeStateDir, { recursive: true, mode: 0o700 })
    mkdirSync(nodeConfigDir, { recursive: true, mode: 0o700 })

    const kbConfigPath = this.#opts.ensureKbConfig()
    const sock = path.join(dataDir, 'node', 'hub.sock')
    const nodeProc = spawn(nodeExec, [nodeEntry], {
      cwd: dataDir,
      env: {
        ...baseEnv,
        UT_HOME: dataDir,
        SBOT_HOME: dataDir,
        UT_NODE_SOCK: sock,
        SBOT_NODE_SOCK: sock,
        UT_NODE_LOCAL_SOCKET: sock,
        UT_NODE_STATE: nodeStateDir,
        SBOT_NODE_STATE: nodeStateDir,
        UT_NODE_CONFIG: nodeConfigDir,
        SBOT_NODE_CONFIG: nodeConfigDir,
        UNTREAD_KB_CONFIG: kbConfigPath,
        UNTREAD_DB_PATH: resolveHubDbPath(dataDir),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.#nodeProc = nodeProc
    nodeProc.once('error', (err) => {
      appendLocalHubLog(dataDir, 'node', `spawn error: ${err.message}`)
    })
    nodeProc.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8')
      if (/error|fail|exception|crash/i.test(s)) appendLocalHubLog(dataDir, 'node', s)
    })
    nodeProc.once('exit', (code, signal) => {
      const wasCurrent = this.#nodeProc === nodeProc
      if (wasCurrent) this.#nodeProc = null
      if (wasCurrent && !this.#stopping && this.#opts.isRunning() && this.#hubProc && this.#hubProc.exitCode === null) {
        this.#nodeCrashCount++
        appendLocalHubLog(
          dataDir,
          'node',
          `exited unexpectedly (code=${code ?? 'null'}, sig=${signal ?? 'null'}, retry=${this.#nodeCrashCount}/${MAX_CRASH_RETRIES})`,
        )
        if (this.#nodeCrashCount <= MAX_CRASH_RETRIES && !this.#nodeRestartTimer) {
          const delayMs = computeRestartBackoffMs(this.#nodeCrashCount)
          this.#nodeRestartTimer = setTimeout(() => {
            this.#nodeRestartTimer = null
            if (this.#stopping || !this.#opts.isRunning() || this.#nodeProc) return
            this.#spawnLocalNode(runtimeRoot, buildBaseChildEnv(userHome))
          }, delayMs)
          this.#nodeRestartTimer.unref()
        }
      }
    })
    return nodeProc
  }

  /** Start the built-in local KB node and wait briefly for it to advertise `Hello.kb` to Hub. */
  async startLocalNode(runtimeRoot: string, baseEnv: NodeJS.ProcessEnv): Promise<void> {
    this.#nodeCrashCount = 0
    const nodeProc = this.#spawnLocalNode(runtimeRoot, baseEnv)
    if (!nodeProc) return
    const runDir = path.join(this.#opts.dataDir, 'run')
    const kbDeadline = Date.now() + 5_000
    while (Date.now() < kbDeadline) {
      if (nodeProc.exitCode !== null) break
      if (await probeLocalNodeConnected(runDir, 1000)) break
      await new Promise((r) => setTimeout(r, 150))
    }
  }

  /** Restart only the embedded local KB node when the embedded Hub is actively running. */
  async restartLocalNodeIfEmbeddedRunning(resolveRoot: () => string): Promise<void> {
    if (this.#stopping || !this.#opts.isRunning()) return
    if (!this.#hubProc || this.#hubProc.exitCode !== null) return
    if (this.#nodeRestartTimer) { clearTimeout(this.#nodeRestartTimer); this.#nodeRestartTimer = null }
    const prev = this.#nodeProc
    this.#nodeProc = null
    if (prev) await stopChild(prev, 3500)
    if (this.#stopping || !this.#opts.isRunning()) return
    try {
      const runtimeRoot = resolveRoot()
      this.#nodeCrashCount = 0
      this.#spawnLocalNode(runtimeRoot, buildBaseChildEnv(this.#opts.userHome))
    } catch { /* non-fatal */ }
  }

  /** Stop node -> hub -> relay in reverse dependency order. */
  async stopCoreProcs(): Promise<void> {
    const node = this.#nodeProc
    const hub = this.#hubProc
    const relay = this.#relayProc
    this.#nodeProc = null
    this.#hubProc = null
    this.#relayProc = null
    await stopChild(node, 4000)
    await stopChild(hub, 5000)
    await stopChild(relay, 3000)
  }
}
