// Built-in zero-VPS local Hub + loopback Relay manager for Electron main process (Wave 3).
// Runs `relay/src/main.ts` and `hub/src/main.ts` as child processes via Electron's embedded Node 24
// (`ELECTRON_RUN_AS_NODE=1`), with zero external Node dependency and zero imports from `hub/` or `relay/`.
// All secrets (`keys/hub.key`, `secrets.env`, `RELAY_TOKEN`, single-use pairing link) stay strictly in main process.
//
// Compatibility facade orchestrating four flat sibling modules:
// - `local-hub-bootstrap.ts`: dirs, keys/secrets, config yaml, runtime-root, metadata & backups
// - `local-hub-probe.ts`: admin-sock RPC, port selection, HTTP health probes, launchd & pair links
// - `local-hub-process.ts`: embedded Node 24 Relay + Hub + local Node child-process supervision
// - `local-kb.ts`: built-in KB config, mount management, ingest execution & Inspector lifecycle
import os from 'node:os'
import path from 'node:path'
import type { LocalHubProgressStep, LocalHubState, LocalKbInfo } from '../shared/src/bridge.ts'
import {
  archiveMigratedDataDir,
  augmentedPath,
  DEFAULT_LOCAL_PROXY_PORT,
  DEFAULT_LOCAL_RELAY_PORT,
  ensureLocalHubDirs,
  ensureLocalHubKey,
  hasLocalHubData,
  listMigratedBackups,
  prepareLocalHubConfigs,
  readExistingHubPk,
  readSavedLocalHubMeta,
  resolveConfiguredRuntimeRoot,
  resolveLocalLarkHome,
  resolveRuntimeRoot,
  saveLocalHubMeta,
  updateConsoleRelayYaml,
  upsertRelayToken,
} from './local-hub-bootstrap.ts'
import {
  adminSocketRequest,
  kickLaunchAgent,
  mintPairLink,
  pickFreePort,
  probeExternalRunning,
} from './local-hub-probe.ts'
import { LocalHubProcessSupervisor } from './local-hub-process.ts'
import {
  DEFAULT_LOCAL_KB_INSPECTOR_PORT,
  ensureLocalKbConfig,
  LocalKbController,
  resolveLocalKbConfigPath,
} from './local-kb.ts'

export {
  adminSocketRequest,
  augmentedPath,
  DEFAULT_LOCAL_KB_INSPECTOR_PORT,
  DEFAULT_LOCAL_PROXY_PORT,
  DEFAULT_LOCAL_RELAY_PORT,
  ensureLocalHubKey,
  ensureLocalKbConfig,
  hasLocalHubData,
  listMigratedBackups,
  pickFreePort,
  readExistingHubPk,
  resolveLocalKbConfigPath,
  resolveLocalLarkHome,
  resolveRuntimeRoot,
  updateConsoleRelayYaml,
  upsertRelayToken,
}

export type LocalHubOpts = {
  dataDir: string
  runtimeRoot?: string
  nodeExec?: string
  userHome?: string
  preferredPort?: number
  onStatus?: (st: LocalHubState) => void
  onProgress?: (step: LocalHubProgressStep) => void
}

export class LocalHubManager {
  readonly #dataDir: string
  readonly #runtimeRoot?: string
  readonly #nodeExec: string
  readonly #userHome: string
  readonly #preferredPort: number
  readonly #onStatus?: (st: LocalHubState) => void
  readonly #onProgress?: (step: LocalHubProgressStep) => void
  readonly #procs: LocalHubProcessSupervisor
  readonly #kb: LocalKbController

  #state: LocalHubState['state'] = 'stopped'
  #port: number | null = null
  #hubPk: string | null = null
  #error: string | undefined
  #external = false
  #externalNodeConnected = false
  #starting: Promise<{ port: number; hubPk: string; relayUrl: string }> | null = null

  constructor(opts: LocalHubOpts) {
    this.#dataDir = path.resolve(opts.dataDir)
    this.#runtimeRoot = opts.runtimeRoot ? path.resolve(opts.runtimeRoot) : undefined
    this.#nodeExec = opts.nodeExec ?? process.execPath
    this.#userHome = opts.userHome ? path.resolve(opts.userHome) : os.homedir()
    this.#preferredPort = opts.preferredPort ?? DEFAULT_LOCAL_RELAY_PORT
    this.#onStatus = opts.onStatus
    this.#onProgress = opts.onProgress
    this.#hubPk = readExistingHubPk(this.#dataDir)

    this.#procs = new LocalHubProcessSupervisor({
      dataDir: this.#dataDir,
      nodeExec: this.#nodeExec,
      userHome: this.#userHome,
      isRunning: () => this.#state === 'running',
      ensureKbConfig: () => ensureLocalKbConfig(this.#dataDir, this.#userHome),
      onRecovering: (error) => {
        this.#state = 'starting'
        this.#error = error
        this.#emitStatus()
      },
      onRecoveryFailed: (error) => {
        this.#state = 'error'
        this.#error = error
        this.#emitStatus()
      },
      onRecoveryTrigger: async () => {
        await this.ensureStarted()
      },
    })

    this.#kb = new LocalKbController({
      dataDir: this.#dataDir,
      userHome: this.#userHome,
      nodeExec: this.#nodeExec,
      resolveRoot: () => this.#resolveRoot(),
      isNodeRunning: () => Boolean(this.#procs.isNodeRunning() || (this.#external && this.#externalNodeConnected)),
      restartLocalNodeIfRunning: () => this.#restartLocalNodeIfRunning(),
    })
  }

  get dataDir(): string {
    return this.#dataDir
  }

  #resolveRoot(): string {
    return resolveConfiguredRuntimeRoot(this.#runtimeRoot)
  }

  status(): LocalHubState {
    const hubPk = this.#hubPk ?? readExistingHubPk(this.#dataDir)
    const managedBy: LocalHubState['managedBy'] =
      this.#state === 'running'
        ? (this.#external ? 'launchd' : 'embedded')
        : readSavedLocalHubMeta(this.#dataDir).managedBy
    return {
      state: this.#state,
      dataDir: this.#dataDir,
      port: this.#port,
      hubPk,
      hasExistingData: hasLocalHubData(this.#dataDir),
      migratedBackups: listMigratedBackups(this.#dataDir),
      ...(managedBy ? { managedBy } : {}),
      ...(this.#error ? { error: this.#error } : {}),
    }
  }

  #emitStatus(): void {
    this.#onStatus?.(this.status())
  }

  #emitProgress(step: LocalHubProgressStep): void {
    this.#onProgress?.(step)
  }

  #isAlive(): boolean {
    if (this.#state !== 'running' || this.#port === null || !this.#hubPk) return false
    if (this.#external) return true
    return this.#procs.isCoreAlive()
  }

  /** Non-throwing probe for an already-running external backend (updates status when found). */
  async probeExternal(): Promise<boolean> {
    if (this.#isAlive()) return true
    const ext = await probeExternalRunning(this.#dataDir, this.#preferredPort)
    if (!ext) return false
    this.#external = true
    this.#externalNodeConnected = ext.nodeConnected
    this.#port = ext.port
    this.#hubPk = ext.hubPk
    this.#procs.markRunning()
    this.#state = 'running'
    this.#error = undefined
    this.#emitStatus()
    return true
  }

  /** Start (or reuse running) local loopback Relay + Hub and wait until hub registers with relay. */
  async ensureStarted(): Promise<{ port: number; hubPk: string; relayUrl: string }> {
    if (this.#isAlive()) {
      if (!this.#external) {
        return { port: this.#port!, hubPk: this.#hubPk!, relayUrl: `ws://127.0.0.1:${this.#port!}/v1/peer` }
      }
      // Verify the external launchd/system backend is still answering before reusing cached handle
      const ext = await probeExternalRunning(this.#dataDir, this.#preferredPort)
      if (ext) {
        this.#port = ext.port
        this.#hubPk = ext.hubPk
        this.#externalNodeConnected = ext.nodeConnected
        return { port: ext.port, hubPk: ext.hubPk, relayUrl: `ws://127.0.0.1:${ext.port}/v1/peer` }
      }
      this.#external = false
      this.#externalNodeConnected = false
      this.#state = 'stopped'
      this.#port = null
    }
    if (this.#starting) return this.#starting
    this.#starting = this.#startInternal().finally(() => { this.#starting = null })
    return this.#starting
  }

  async #startInternal(): Promise<{ port: number; hubPk: string; relayUrl: string }> {
    this.#procs.prepareForStart()
    this.#state = 'starting'
    this.#error = undefined
    this.#emitStatus()

    try {
      this.#emitProgress('init')

      // Reuse already-running external backend (e.g. macOS launchd com.untread.{relay,hub,node}) without spawning duplicates
      const ext = await probeExternalRunning(this.#dataDir, this.#preferredPort)
      if (ext) {
        this.#external = true
        this.#externalNodeConnected = ext.nodeConnected
        this.#port = ext.port
        this.#hubPk = ext.hubPk
        this.#procs.markRunning()
        this.#state = 'running'
        this.#error = undefined
        this.#emitProgress('hub')
        this.#emitStatus()
        return { port: ext.port, hubPk: ext.hubPk, relayUrl: `ws://127.0.0.1:${ext.port}/v1/peer` }
      }
      this.#external = false
      this.#externalNodeConnected = false

      const runtimeRoot = this.#resolveRoot()
      ensureLocalHubDirs(this.#dataDir)

      const { hubPk } = ensureLocalHubKey(path.join(this.#dataDir, 'keys'))
      this.#hubPk = hubPk

      const relayPort = await pickFreePort(readSavedLocalHubMeta(this.#dataDir).port ?? this.#preferredPort)
      const proxyPort = await pickFreePort(DEFAULT_LOCAL_PROXY_PORT)
      const { relayYaml } = prepareLocalHubConfigs(this.#dataDir, hubPk, relayPort)

      // 1) Start loopback Relay + Hub
      const core = await this.#procs.startCore({
        runtimeRoot,
        relayYaml,
        relayPort,
        proxyPort,
        onProgress: (step) => this.#emitProgress(step),
      })
      if (core.hubPk) this.#hubPk = core.hubPk

      // 2) Initialize fresh KB sqlite once (fast ~150ms on empty mounts) and start built-in local node (PR #89)
      await this.#kb.ensureInitialDb(runtimeRoot, core.baseEnv)
      await this.#procs.startLocalNode(runtimeRoot, core.baseEnv)

      this.#port = relayPort
      this.#procs.markRunning()
      saveLocalHubMeta(this.#dataDir, relayPort)
      this.#state = 'running'
      this.#error = undefined
      this.#emitStatus()
      return { port: relayPort, hubPk: this.#hubPk!, relayUrl: `ws://127.0.0.1:${relayPort}/v1/peer` }
    } catch (e) {
      await this.#stopProcs()
      this.#state = 'error'
      this.#port = null
      this.#error = e instanceof Error ? e.message : '启动本机主节点失败'
      this.#emitStatus()
      throw e
    }
  }

  /** Start (or reuse) local hub and mint a single-use `untread://pair#v1…` link over hub-admin.sock. */
  async requestPairLink(): Promise<{ link: string; port: number; hubPk: string }> {
    const { port, hubPk } = await this.ensureStarted()
    this.#emitProgress('pair')
    const link = await mintPairLink(path.join(this.#dataDir, 'run'), 5000)
    return { link, port, hubPk }
  }

  async restart(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      this.#procs.resetCrashCount()
      if (this.#external) {
        // Only kickstart macOS launchd when this dataDir is explicitly managed by launchd;
        // otherwise detach and re-probe cleanly without killing unmanaged external processes.
        if (readSavedLocalHubMeta(this.#dataDir).managedBy === 'launchd') {
          await kickLaunchAgent('com.untread.hub')
          await kickLaunchAgent('com.untread.node')
          const deadline = Date.now() + 15_000
          while (Date.now() < deadline) {
            const ext = await probeExternalRunning(this.#dataDir, this.#preferredPort)
            if (ext) {
              this.#external = true
              this.#externalNodeConnected = ext.nodeConnected
              this.#port = ext.port
              this.#hubPk = ext.hubPk
              this.#state = 'running'
              this.#error = undefined
              this.#emitStatus()
              return { ok: true }
            }
            await new Promise((r) => setTimeout(r, 200))
          }
        }
        await this.stop()
        await this.ensureStarted()
        return { ok: true }
      }
      await this.stop()
      await this.ensureStarted()
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '重启本机主节点失败' }
    }
  }

  async #stopProcs(): Promise<void> {
    this.#procs.beginStopping()
    await this.#kb.stopInspector()
    await this.#procs.stopCoreProcs()
  }

  async stop(): Promise<{ ok: true }> {
    this.#procs.beginStopping()
    await this.#starting?.catch(() => {})
    if (this.#external) {
      // External launchd backend survives Electron quit/restart: detach only, never kill it.
      await this.#kb.stopInspector()
      this.#external = false
      this.#externalNodeConnected = false
      this.#state = 'stopped'
      this.#port = null
      this.#error = undefined
      this.#emitStatus()
      return { ok: true }
    }
    await this.#stopProcs()
    this.#state = 'stopped'
    this.#port = null
    this.#error = undefined
    this.#emitStatus()
    return { ok: true }
  }

  async #restartLocalNodeIfRunning(): Promise<void> {
    if (this.#procs.isStopping || this.#state !== 'running') return
    if (this.#external) {
      if (readSavedLocalHubMeta(this.#dataDir).managedBy === 'launchd') {
        await kickLaunchAgent('com.untread.node')
      }
      return
    }
    await this.#procs.restartLocalNodeIfEmbeddedRunning(() => this.#resolveRoot())
  }

  kbInfo(): LocalKbInfo {
    return this.#kb.kbInfo()
  }

  addKbMount(dirPath: string, domain = 'work:main'): Promise<{ ok: true; info: LocalKbInfo } | { ok: false; error: string }> {
    return this.#kb.addKbMount(dirPath, domain)
  }

  removeKbMount(dirPath: string): Promise<{ ok: true; info: LocalKbInfo } | { ok: false; error: string }> {
    return this.#kb.removeKbMount(dirPath)
  }

  ingestKbNow(): Promise<{ ok: true; summary: string } | { ok: false; error: string }> {
    return this.#kb.ingestKbNow()
  }

  openKbInspector(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    return this.#kb.openKbInspector()
  }

  /** Rename stopped `local-hub` dir to `local-hub.migrated-<timestamp>` as a read-only fallback backup. */
  archiveMigrated(now = new Date()): string {
    const backupDir = archiveMigratedDataDir(this.#dataDir, now)
    this.#hubPk = null
    this.#port = null
    this.#state = 'stopped'
    this.#error = undefined
    this.#emitStatus()
    return backupDir
  }
}
