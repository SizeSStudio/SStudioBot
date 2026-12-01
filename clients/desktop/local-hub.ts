// Built-in zero-VPS local Hub + loopback Relay manager for Electron main process (Wave 3).
// Runs `relay/src/main.ts` and `hub/src/main.ts` as child processes via Electron's embedded Node 24
// (`ELECTRON_RUN_AS_NODE=1`), with zero external Node dependency and zero imports from `hub/` or `relay/`.
// All secrets (`keys/hub.key`, `secrets.env`, `RELAY_TOKEN`, single-use pairing link) stay strictly in main process.
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeFrame, parseFrame, type Req, type Res } from '../../protocol/frames.ts'
import { encodeLen, FrameReader } from '../../protocol/lenframe.ts'
import { nodeDh } from '../../protocol/noise/node-crypto.ts'
import { b64u, fromB64u, PAIR_LINK_PREFIXES, UT_PAIR_LINK_PREFIX } from '../../protocol/pair.ts'
import type { LocalHubProgressStep, LocalHubState } from '../app/src/bridge.ts'

export const DEFAULT_LOCAL_RELAY_PORT = 17840
export const DEFAULT_LOCAL_PROXY_PORT = 17811

/** Ensure Finder-launched `.app` child processes can locate `lark-cli` and common Homebrew/user CLIs. */
export function augmentedPath(base = process.env.PATH, userHome = os.homedir()): string {
  const sep = path.delimiter
  const extras = [
    '/opt/ut/bin',
    '/opt/sbot/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(userHome, '.local', 'bin'),
    path.join(userHome, '.npm-global', 'bin'),
  ]
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of [...(base ? base.split(sep) : []), ...extras]) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out.join(sep)
}

/**
 * Pick the lark-cli home directory for local Hub:
 * 1. If local-hub already has its own `lark/.lark-cli/config.json`, keep using isolated `dataDir/lark`.
 * 2. Otherwise, if the host user already logged into `~/.lark-cli/config.json`, reuse `userHome` directly so
 *    macOS Keychain tokens and existing lark-cli auth work out of the box without re-scanning.
 * 3. Otherwise default to isolated `dataDir/lark`.
 */
export function resolveLocalLarkHome(
  dataDir: string,
  userHome = os.homedir(),
): { larkHome: string; reusedHostHome: boolean } {
  const isolated = path.join(dataDir, 'lark')
  if (existsSync(path.join(isolated, '.lark-cli', 'config.json'))) {
    return { larkHome: isolated, reusedHostHome: false }
  }
  if (existsSync(path.join(userHome, '.lark-cli', 'config.json'))) {
    return { larkHome: userHome, reusedHostHome: true }
  }
  return { larkHome: isolated, reusedHostHome: false }
}

const here = path.dirname(fileURLToPath(import.meta.url))

export type LocalHubOpts = {
  dataDir: string
  runtimeRoot?: string
  nodeExec?: string
  preferredPort?: number
  onStatus?: (st: LocalHubState) => void
  onProgress?: (step: LocalHubProgressStep) => void
}

const ASAR_SEGMENT_RE = /\.asar(?=$|[\\/])/

function hasRuntimeEntries(root: string): boolean {
  return (
    existsSync(path.join(root, 'hub', 'src', 'main.ts')) &&
    existsSync(path.join(root, 'relay', 'src', 'main.ts'))
  )
}

/** Resolve a real filesystem root (falling back to `.asar.unpacked` when inside an `.asar` archive). */
function toUnpackedRuntimeRoot(candidate: string): string | null {
  if (ASAR_SEGMENT_RE.test(candidate)) {
    const unpacked = candidate.replace(ASAR_SEGMENT_RE, '.asar.unpacked')
    return hasRuntimeEntries(unpacked) ? unpacked : null
  }
  return hasRuntimeEntries(candidate) ? candidate : null
}

/** Locate the real-directory runtime root containing `hub/src/main.ts` and `relay/src/main.ts` (repo or unpacked app). */
export function resolveRuntimeRoot(fromDir = here): string {
  const candidates = [
    path.resolve(fromDir, '../..'),
    path.resolve(fromDir, '../../..'),
  ]
  let sawAsar = false
  for (const root of candidates) {
    if (ASAR_SEGMENT_RE.test(root)) sawAsar = true
    const resolved = toUnpackedRuntimeRoot(root)
    if (resolved) return resolved
  }
  if (sawAsar) {
    throw new Error('内置本机主节点位于 app.asar 归档内，无法由独立子进程加载（请使用 --no-asar 打包或解包到 app.asar.unpacked）')
  }
  throw new Error('未找到内置本机主节点运行文件（hub/src/main.ts 或 relay/src/main.ts 缺失）')
}

/** Generate or read `<keysDir>/hub.key` in hub's exact `x25519:<b64u>\n` format (0600); returns public `hubPk` only. */
export function ensureLocalHubKey(keysDir: string): { hubPk: string } {
  mkdirSync(keysDir, { recursive: true, mode: 0o700 })
  const keyFile = path.join(keysDir, 'hub.key')
  if (!existsSync(keyFile)) {
    const kp = nodeDh.generateKeyPair()
    writeFileSync(keyFile, `x25519:${b64u(kp.secretKey)}\n`, { mode: 0o600, flag: 'wx' })
  }
  if (process.platform !== 'win32' && (statSync(keyFile).mode & 0o077)) {
    chmodSync(keyFile, 0o600)
  }
  const m = /^x25519:([A-Za-z0-9_-]{43})\s*$/.exec(readFileSync(keyFile, 'utf8'))
  if (!m) throw new Error('keys/hub.key 格式不正确')
  const pub = nodeDh.publicKey(fromB64u(m[1]!))
  return { hubPk: b64u(pub) }
}

/** Read existing `hubPk` without creating a key (null when absent or invalid). */
export function readExistingHubPk(dataDir: string): string | null {
  try {
    const keyFile = path.join(dataDir, 'keys', 'hub.key')
    if (!existsSync(keyFile)) return null
    const m = /^x25519:([A-Za-z0-9_-]{43})\s*$/.exec(readFileSync(keyFile, 'utf8'))
    if (!m) return null
    return b64u(nodeDh.publicKey(fromB64u(m[1]!)))
  } catch {
    return null
  }
}

/** Generate a fresh RELAY_TOKEN and atomically upsert only `RELAY_TOKEN=` in 0600 secrets.env (preserves all other keys). */
export function upsertRelayToken(secretsFile: string): { tokenHash: string } {
  mkdirSync(path.dirname(secretsFile), { recursive: true, mode: 0o700 })
  const token = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  let lines: string[] = []
  if (existsSync(secretsFile)) {
    lines = readFileSync(secretsFile, 'utf8').split(/\r?\n/).filter((l) => !/^\s*RELAY_TOKEN=/.test(l))
    while (lines.length && lines[lines.length - 1] === '') lines.pop()
  }
  lines.push(`RELAY_TOKEN="${token}"`)
  const tmp = `${secretsFile}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${lines.join('\n')}\n`, { mode: 0o600 })
  if (process.platform !== 'win32') chmodSync(tmp, 0o600)
  renameSync(tmp, secretsFile)
  return { tokenHash }
}

/** Update or insert the `relay:` section in console.yaml while preserving all other config fields intact. */
export function updateConsoleRelayYaml(existing: string | null, relayUrl: string): string {
  const relayBlock = `relay:\n  enabled: true\n  url: ${relayUrl}`
  if (!existing || !existing.trim()) {
    return `${relayBlock}\nmcp_open: false\nfcm:\n  enabled: false\n`
  }
  const lines = existing.split(/\r?\n/)
  const out: string[] = []
  let i = 0
  let replaced = false
  while (i < lines.length) {
    const line = lines[i]!
    if (/^relay\s*:/.test(line)) {
      out.push(relayBlock)
      replaced = true
      i++
      // Skip any indented child lines belonging to the existing `relay:` block
      while (i < lines.length && (/^\s+/.test(lines[i]!) || lines[i]!.trim() === '')) {
        if (lines[i]!.trim() === '' && i + 1 < lines.length && !/^\s+/.test(lines[i + 1]!)) break
        i++
      }
      continue
    }
    out.push(line)
    i++
  }
  if (!replaced) {
    while (out.length && out[out.length - 1] === '') out.pop()
    out.push(relayBlock)
  }
  return `${out.join('\n').replace(/\n*$/, '')}\n`
}

/** Find a free 127.0.0.1 TCP port, preferring `preferred` if available. */
export function pickFreePort(preferred?: number): Promise<number> {
  const tryBind = (port: number) =>
    new Promise<number | null>((resolve) => {
      const srv = net.createServer()
      srv.unref()
      srv.once('error', () => resolve(null))
      srv.listen(port, '127.0.0.1', () => {
        const addr = srv.address()
        const bound = addr && typeof addr === 'object' ? addr.port : null
        srv.close(() => resolve(bound))
      })
    })

  return (async () => {
    if (preferred && Number.isInteger(preferred) && preferred >= 1024 && preferred <= 65535) {
      const ok = await tryBind(preferred)
      if (ok !== null) return ok
    }
    const ephemeral = await tryBind(0)
    if (ephemeral === null) throw new Error('无法在本机 127.0.0.1 分配可用端口')
    return ephemeral
  })()
}

/** Check whether the local relay's loopback `/healthz` responds HTTP 200. */
function probeHealthz(port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.once('timeout', () => { req.destroy(); resolve(false) })
    req.once('error', () => resolve(false))
  })
}

const adminSockPath = (runDir: string) =>
  process.platform === 'win32' ? '\\\\.\\pipe\\sbot-hub-admin' : path.join(runDir, 'hub-admin.sock')

/** Send one length-prefixed JSON frame request over `hub-admin.sock` (protocol/lenframe.ts + protocol/frames.ts). */
export function adminSocketRequest(
  runDir: string,
  method: Req['method'],
  reqPath: string,
  body?: unknown,
  timeoutMs = 5000,
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(adminSockPath(runDir))
    const reader = new FrameReader()
    let settled = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    const timer = setTimeout(() => {
      done(() => { sock.destroy(); reject(new Error('hub-admin.sock 请求超时')) })
    }, timeoutMs)
    timer.unref()

    sock.once('error', (err) => done(() => reject(err)))
    sock.on('connect', () => {
      const req: Req = {
        t: 'req',
        id: 1,
        method,
        path: reqPath,
        ...(body === undefined ? {} : { body }),
        ...(method === 'GET' ? {} : { client_op_id: `local-${randomUUID()}` }),
      }
      sock.write(encodeLen(encodeFrame(req)))
    })
    sock.on('data', (chunk: Buffer) => {
      let texts: string[]
      try { texts = reader.push(chunk) } catch (e) { done(() => { sock.destroy(); reject(e) }); return }
      for (const text of texts) {
        const frame = parseFrame(text)
        if (frame?.t === 'res' && frame.id === 1) {
          done(() => { sock.end(); resolve(frame) })
          return
        }
      }
    })
    sock.once('close', () => done(() => reject(new Error('hub-admin.sock 连接提前关闭'))))
  })
}

/** List `<parent>/<name>.migrated-*` read-only backup directories (newest first). */
export function listMigratedBackups(dataDir: string): string[] {
  const parent = path.dirname(dataDir)
  const prefix = `${path.basename(dataDir)}.migrated-`
  try {
    if (!existsSync(parent)) return []
    return readdirSync(parent)
      .filter((name) => name.startsWith(prefix))
      .sort()
      .reverse()
      .map((name) => path.join(parent, name))
  } catch {
    return []
  }
}

export function hasLocalHubData(dataDir: string): boolean {
  return (
    existsSync(path.join(dataDir, 'keys', 'hub.key')) ||
    existsSync(path.join(dataDir, 'db', 'ut.db')) ||
    existsSync(path.join(dataDir, 'db', 'sbot.db'))
  )
}

function stopChild(child: ChildProcess | null, timeoutMs: number): Promise<void> {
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

function formatBackupStamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

export class LocalHubManager {
  readonly #dataDir: string
  readonly #runtimeRoot?: string
  readonly #nodeExec: string
  readonly #preferredPort: number
  readonly #onStatus?: (st: LocalHubState) => void
  readonly #onProgress?: (step: LocalHubProgressStep) => void

  #state: LocalHubState['state'] = 'stopped'
  #port: number | null = null
  #hubPk: string | null = null
  #error: string | undefined
  #relayProc: ChildProcess | null = null
  #hubProc: ChildProcess | null = null
  #starting: Promise<{ port: number; hubPk: string; relayUrl: string }> | null = null
  #stopping = false

  constructor(opts: LocalHubOpts) {
    this.#dataDir = path.resolve(opts.dataDir)
    this.#runtimeRoot = opts.runtimeRoot ? path.resolve(opts.runtimeRoot) : undefined
    this.#nodeExec = opts.nodeExec ?? process.execPath
    this.#preferredPort = opts.preferredPort ?? DEFAULT_LOCAL_RELAY_PORT
    this.#onStatus = opts.onStatus
    this.#onProgress = opts.onProgress
    this.#hubPk = readExistingHubPk(this.#dataDir)
  }

  get dataDir(): string {
    return this.#dataDir
  }

  status(): LocalHubState {
    const hubPk = this.#hubPk ?? readExistingHubPk(this.#dataDir)
    return {
      state: this.#state,
      dataDir: this.#dataDir,
      port: this.#port,
      hubPk,
      hasExistingData: hasLocalHubData(this.#dataDir),
      migratedBackups: listMigratedBackups(this.#dataDir),
      ...(this.#error ? { error: this.#error } : {}),
    }
  }

  #emitStatus() {
    this.#onStatus?.(this.status())
  }

  #emitProgress(step: LocalHubProgressStep) {
    this.#onProgress?.(step)
  }

  #readSavedPort(): number | undefined {
    try {
      const raw = JSON.parse(readFileSync(path.join(this.#dataDir, 'local-hub.json'), 'utf8')) as { port?: unknown }
      const p = Number(raw.port)
      return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : undefined
    } catch {
      return undefined
    }
  }

  #savePort(port: number) {
    try {
      const f = path.join(this.#dataDir, 'local-hub.json')
      writeFileSync(f, `${JSON.stringify({ port })}\n`, { mode: 0o600 })
    } catch { /* convenience only */ }
  }

  #isAlive(): boolean {
    return Boolean(
      this.#state === 'running' &&
      this.#port !== null &&
      this.#hubPk &&
      this.#relayProc && this.#relayProc.exitCode === null &&
      this.#hubProc && this.#hubProc.exitCode === null,
    )
  }

  /** Start (or reuse running) local loopback Relay + Hub and wait until hub registers with relay. */
  async ensureStarted(): Promise<{ port: number; hubPk: string; relayUrl: string }> {
    if (this.#isAlive()) {
      return { port: this.#port!, hubPk: this.#hubPk!, relayUrl: `ws://127.0.0.1:${this.#port!}/v1/peer` }
    }
    if (this.#starting) return this.#starting
    this.#starting = this.#startInternal().finally(() => { this.#starting = null })
    return this.#starting
  }

  async #startInternal(): Promise<{ port: number; hubPk: string; relayUrl: string }> {
    this.#stopping = false
    this.#state = 'starting'
    this.#error = undefined
    this.#emitStatus()

    try {
      this.#emitProgress('init')
      const runtimeRoot = this.#runtimeRoot
        ? (toUnpackedRuntimeRoot(this.#runtimeRoot) ?? (() => {
            if (ASAR_SEGMENT_RE.test(this.#runtimeRoot!)) {
              throw new Error('内置本机主节点位于 app.asar 归档内，无法由独立子进程加载（请使用 --no-asar 打包或解包到 app.asar.unpacked）')
            }
            return this.#runtimeRoot!
          })())
        : resolveRuntimeRoot()
      const relayEntry = path.join(runtimeRoot, 'relay', 'src', 'main.ts')
      const hubEntry = path.join(runtimeRoot, 'hub', 'src', 'main.ts')

      mkdirSync(this.#dataDir, { recursive: true, mode: 0o700 })
      if (process.platform !== 'win32') chmodSync(this.#dataDir, 0o700)
      for (const sub of ['config', 'agent-home', 'db', 'keys', 'run', 'node', 'pi', 'blobs', 'raw', 'logs', 'lark', 'backup-staging']) {
        mkdirSync(path.join(this.#dataDir, sub), { recursive: true, mode: 0o700 })
      }

      const { hubPk } = ensureLocalHubKey(path.join(this.#dataDir, 'keys'))
      this.#hubPk = hubPk

      const relayPort = await pickFreePort(this.#readSavedPort() ?? this.#preferredPort)
      const proxyPort = await pickFreePort(DEFAULT_LOCAL_PROXY_PORT)
      const { tokenHash } = upsertRelayToken(path.join(this.#dataDir, 'secrets.env'))

      const relayYaml = path.join(this.#dataDir, 'local-relay.yaml')
      writeFileSync(
        relayYaml,
        `listen: { host: 127.0.0.1, port: ${relayPort} }\nhubs:\n  - { hub_pk: "${hubPk}", token_hash: "${tokenHash}" }\n`,
        { mode: 0o600 },
      )

      const configDir = path.join(this.#dataDir, 'config')
      const channelsPath = path.join(configDir, 'channels.yaml')
      if (!existsSync(channelsPath)) {
        writeFileSync(channelsPath, 'feishu:\n  mode: shadow\n', { mode: 0o600 })
      }
      const consolePath = path.join(configDir, 'console.yaml')
      const existingConsole = existsSync(consolePath) ? readFileSync(consolePath, 'utf8') : null
      writeFileSync(consolePath, updateConsoleRelayYaml(existingConsole, `ws://127.0.0.1:${relayPort}/v1/hub`), { mode: 0o600 })

      // 1) Start loopback Relay
      this.#emitProgress('relay')
      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: augmentedPath(process.env.PATH),
        ELECTRON_RUN_AS_NODE: '1',
        NODE_ENV: 'production',
      }
      const relayErr: string[] = []
      let relaySpawnErr: Error | null = null
      const relayProc = spawn(this.#nodeExec, [relayEntry], {
        cwd: this.#dataDir,
        env: { ...baseEnv, UT_RELAY_CONFIG: relayYaml, RELAY_CONFIG: relayYaml },
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      this.#relayProc = relayProc
      relayProc.once('error', (err) => { relaySpawnErr = err })
      relayProc.stderr?.on('data', (b: Buffer) => {
        relayErr.push(b.toString('utf8'))
        if (relayErr.length > 20) relayErr.shift()
      })
      relayProc.once('exit', () => {
        if (this.#relayProc === relayProc) this.#relayProc = null
        if (!this.#stopping && this.#state === 'running') {
          this.#state = 'error'
          this.#error = '本地中继进程意外退出'
          this.#emitStatus()
        }
      })

      const relayDeadline = Date.now() + 12_000
      let relayUp = false
      while (Date.now() < relayDeadline) {
        if (relaySpawnErr) throw relaySpawnErr
        if (relayProc.exitCode !== null) {
          throw new Error(`本地中继启动失败（退出码 ${relayProc.exitCode}）`)
        }
        if (await probeHealthz(relayPort)) { relayUp = true; break }
        await new Promise((r) => setTimeout(r, 100))
      }
      if (!relayUp) throw new Error('本地中继启动超时（127.0.0.1 /healthz 无响应）')

      // 2) Start Hub pointing at UT_HOME = dataDir
      this.#emitProgress('hub')
      const { larkHome, reusedHostHome } = resolveLocalLarkHome(this.#dataDir)
      const hubErr: string[] = []
      let hubSpawnErr: Error | null = null
      const hubProc = spawn(this.#nodeExec, [hubEntry], {
        cwd: this.#dataDir,
        env: {
          ...baseEnv,
          UT_HOME: this.#dataDir,
          SBOT_HOME: this.#dataDir,
          UT_PORT: String(proxyPort),
          SBOT_PORT: String(proxyPort),
          UT_LARK_HOME: larkHome,
          SBOT_LARK_HOME: larkHome,
          ...(reusedHostHome ? { UT_LARK_REUSED_HOST: '1' } : {}),
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      this.#hubProc = hubProc
      hubProc.once('error', (err) => { hubSpawnErr = err })
      hubProc.stderr?.on('data', (b: Buffer) => {
        hubErr.push(b.toString('utf8'))
        if (hubErr.length > 30) hubErr.shift()
      })
      hubProc.once('exit', () => {
        if (this.#hubProc === hubProc) this.#hubProc = null
        if (!this.#stopping && this.#state === 'running') {
          this.#state = 'error'
          this.#error = '本地主节点进程意外退出'
          this.#emitStatus()
        }
      })

      const runDir = path.join(this.#dataDir, 'run')
      const hubDeadline = Date.now() + 25_000
      let connected = false
      while (Date.now() < hubDeadline) {
        if (hubSpawnErr) throw hubSpawnErr
        if (hubProc.exitCode !== null) {
          throw new Error(`本地主节点启动失败（退出码 ${hubProc.exitCode}）`)
        }
        try {
          const res = await adminSocketRequest(runDir, 'GET', '/api/v1/status', undefined, 1500)
          const st = res.body as { relay?: { connected?: boolean }; hub_pk?: string } | undefined
          if (res.status === 200 && st?.relay?.connected === true) {
            if (typeof st.hub_pk === 'string' && st.hub_pk.length > 0) this.#hubPk = st.hub_pk
            connected = true
            break
          }
        } catch {
          // hub still booting or admin socket not ready yet
        }
        await new Promise((r) => setTimeout(r, 150))
      }
      if (!connected) throw new Error('本地主节点启动超时（未能在 25 秒内连上本地中继）')

      this.#port = relayPort
      this.#savePort(relayPort)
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
    const res = await adminSocketRequest(path.join(this.#dataDir, 'run'), 'POST', '/api/v1/devices/invites', { role: 'client' }, 5000)
    if (res.status !== 200) {
      const msg = (res.body as { error?: string } | undefined)?.error ?? `status ${res.status}`
      throw new Error(`无法生成本机配对凭证（${msg}）`)
    }
    const body = res.body as { link?: unknown; code?: unknown }
    let link = typeof body?.code === 'string' && body.code.startsWith('v1.')
      ? `${UT_PAIR_LINK_PREFIX}${body.code}`
      : typeof body?.link === 'string'
        ? body.link
        : ''
    if (!PAIR_LINK_PREFIXES.some((p) => link.startsWith(p))) {
      throw new Error('本机主节点返回了无效的配对链接')
    }
    if (!link.startsWith(UT_PAIR_LINK_PREFIX)) {
      const code = link.slice(link.indexOf('#') + 1)
      link = `${UT_PAIR_LINK_PREFIX}${code}`
    }
    return { link, port, hubPk }
  }

  async restart(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.stop()
      await this.ensureStarted()
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '重启本机主节点失败' }
    }
  }

  async #stopProcs(): Promise<void> {
    this.#stopping = true
    const hub = this.#hubProc
    const relay = this.#relayProc
    this.#hubProc = null
    this.#relayProc = null
    await stopChild(hub, 5000)
    await stopChild(relay, 3000)
  }

  async stop(): Promise<{ ok: true }> {
    await this.#starting?.catch(() => {})
    await this.#stopProcs()
    this.#state = 'stopped'
    this.#port = null
    this.#error = undefined
    this.#emitStatus()
    return { ok: true }
  }

  /** Rename stopped `local-hub` dir to `local-hub.migrated-<timestamp>` as a read-only fallback backup. */
  archiveMigrated(now = new Date()): string {
    const backupDir = `${this.#dataDir}.migrated-${formatBackupStamp(now)}`
    if (existsSync(this.#dataDir)) {
      renameSync(this.#dataDir, backupDir)
    }
    this.#hubPk = null
    this.#port = null
    this.#state = 'stopped'
    this.#error = undefined
    this.#emitStatus()
    return backupDir
  }
}
