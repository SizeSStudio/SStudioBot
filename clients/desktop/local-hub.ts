// Built-in zero-VPS local Hub + loopback Relay manager for Electron main process (Wave 3).
// Runs `relay/src/main.ts` and `hub/src/main.ts` as child processes via Electron's embedded Node 24
// (`ELECTRON_RUN_AS_NODE=1`), with zero external Node dependency and zero imports from `hub/` or `relay/`.
// All secrets (`keys/hub.key`, `secrets.env`, `RELAY_TOKEN`, single-use pairing link) stay strictly in main process.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeFrame, parseFrame, type Req, type Res } from '../../protocol/frames.ts'
import { encodeLen, FrameReader } from '../../protocol/lenframe.ts'
import { nodeDh } from '../../protocol/noise/node-crypto.ts'
import { b64u, fromB64u, PAIR_LINK_PREFIXES, UT_PAIR_LINK_PREFIX } from '../../protocol/pair.ts'
import type { LocalHubProgressStep, LocalHubState, LocalKbInfo, LocalKbMount } from '../shared/src/bridge.ts'

export const DEFAULT_LOCAL_RELAY_PORT = 17840
export const DEFAULT_LOCAL_PROXY_PORT = 17811
export const DEFAULT_LOCAL_KB_INSPECTOR_PORT = 17842
const MAX_CRASH_RETRIES = 3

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
  userHome?: string
  preferredPort?: number
  onStatus?: (st: LocalHubState) => void
  onProgress?: (step: LocalHubProgressStep) => void
}

const DEFAULT_KB_EXCLUDE_PATTERNS = [
  '/(?:\\.git|node_modules|\\.venv|venv|site-packages|__pycache__|\\.next|\\.nuxt|\\.expo|dist|build|target|Pods|DerivedData|vendor|\\.obsidian|\\.cache|\\.Trash|\\.system_generated|wiki-view)/',
  'inspector(?:-snapshot)?\\.html$',
  '/(?:me|cases|self|secrets|\\.ssh|\\.aws)/',
  '(?:\\.env|secrets\\.env|id_rsa|\\.pem$|\\.key$|\\.resolved$|package-lock\\.json|pnpm-lock\\.yaml)',
  '(?:bank\\s*statement|balance_transaction|账单|帳單|地址证明|身份证|护照|简历|resume|birth|bazi)',
  '(?:^|/)LICENSE(?:\\.md|\\.txt)?$',
]

function expandTildePath(p: string, userHome: string): string {
  if (p === '~') return userHome
  if (p.startsWith('~/')) return path.join(userHome, p.slice(2))
  return p
}

function resolveKbPathField(value: string, configDir: string, userHome: string): string {
  const expanded = expandTildePath(value, userHome)
  return path.isAbsolute(expanded) ? expanded : path.resolve(configDir, expanded)
}

/** Resolve host-side KB config path, preferring `~/.config/ut/kb.json`, `~/.config/sbot/kb.json`, else `<dataDir>/kb.json`. */
export function resolveLocalKbConfigPath(dataDir: string, userHome = os.homedir()): string {
  const utCfg = path.join(userHome, '.config', 'ut', 'kb.json')
  if (existsSync(utCfg)) return utCfg
  const sbotCfg = path.join(userHome, '.config', 'sbot', 'kb.json')
  if (existsSync(sbotCfg)) return sbotCfg
  return path.join(dataDir, 'kb.json')
}

/** Ensure a valid minimal KB config file exists (never overwrites existing host or local config). */
export function ensureLocalKbConfig(dataDir: string, userHome = os.homedir()): string {
  const cfgPath = resolveLocalKbConfigPath(dataDir, userHome)
  if (existsSync(cfgPath)) return cfgPath

  const kbDir = path.join(dataDir, 'kb')
  mkdirSync(kbDir, { recursive: true, mode: 0o700 })
  const minimal = {
    dbPath: path.join(kbDir, 'kb.sqlite'),
    snapshotHtmlPath: path.join(kbDir, 'inspector.html'),
    mcpLogPath: path.join(kbDir, 'mcp-usage.jsonl'),
    wikiViewDir: path.join(kbDir, 'wiki-view'),
    watchDirs: [] as string[],
    sessionLookbackDays: 30,
    maxFileBytes: 35_000_000,
    seedEntities: [
      {
        id: 'ent:domain:work',
        kind: 'domain',
        domain: 'work:main',
        name: 'Workspace',
        summary: 'Local UnTread workspace knowledge base',
      },
    ],
    routingRules: {
      defaultWorkDomain: 'work:main',
      domainLabels: {
        'work:main': 'Work',
        'work:untread': 'UnTread',
        'study:ai': 'AI Research',
        'study:personal': 'Personal',
        'ref:external': 'Reference',
        'archive:legacy': 'Archive',
      },
    },
    excludePatterns: DEFAULT_KB_EXCLUDE_PATTERNS,
    repoRoots: [] as Array<{ path: string; domain: string; org: string }>,
    wikiMounts: [] as Array<{ id: string; path: string; defaultDomain: string; category?: string }>,
    folderMounts: [] as Array<{
      id: string
      path: string
      domain: string
      category: string
      maxDepth: number
      extensions: string[]
    }>,
    agentLogSources: [] as Array<{ kind: string; path: string }>,
    onlineSources: [
      {
        id: 'untread-ledger',
        name: 'UnTread Ledger (Work Matters & Decided Approvals only)',
        script: './plugins/untread-ledger.mjs',
        enabled: true,
        timeoutMs: 10_000,
      },
    ],
  }
  const tmp = `${cfgPath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(minimal, null, 2)}\n`, { mode: 0o600 })
  if (process.platform !== 'win32') chmodSync(tmp, 0o600)
  renameSync(tmp, cfgPath)
  return cfgPath
}

function redactLogText(text: string): string {
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/gi, '[redacted]')
    .replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD))\s*=\s*["']?[^\s"']+["']?/gi, '$1=[redacted]')
}

function probeHttpOk(port: number, reqPath = '/', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.once('timeout', () => { req.destroy(); resolve(false) })
    req.once('error', () => resolve(false))
  })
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
  readonly #userHome: string
  readonly #preferredPort: number
  readonly #onStatus?: (st: LocalHubState) => void
  readonly #onProgress?: (step: LocalHubProgressStep) => void

  #state: LocalHubState['state'] = 'stopped'
  #port: number | null = null
  #hubPk: string | null = null
  #error: string | undefined
  #external = false
  #externalNodeConnected = false
  #relayProc: ChildProcess | null = null
  #hubProc: ChildProcess | null = null
  #nodeProc: ChildProcess | null = null
  #inspectorProc: ChildProcess | null = null
  #inspectorPort: number | null = null
  #starting: Promise<{ port: number; hubPk: string; relayUrl: string }> | null = null
  #stopping = false
  #crashCount = 0
  #nodeCrashCount = 0
  #startedAt = 0
  #restartTimer: ReturnType<typeof setTimeout> | null = null
  #nodeRestartTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: LocalHubOpts) {
    this.#dataDir = path.resolve(opts.dataDir)
    this.#runtimeRoot = opts.runtimeRoot ? path.resolve(opts.runtimeRoot) : undefined
    this.#nodeExec = opts.nodeExec ?? process.execPath
    this.#userHome = opts.userHome ? path.resolve(opts.userHome) : os.homedir()
    this.#preferredPort = opts.preferredPort ?? DEFAULT_LOCAL_RELAY_PORT
    this.#onStatus = opts.onStatus
    this.#onProgress = opts.onProgress
    this.#hubPk = readExistingHubPk(this.#dataDir)
  }

  get dataDir(): string {
    return this.#dataDir
  }

  #resolveRoot(): string {
    if (this.#runtimeRoot) {
      const resolved = toUnpackedRuntimeRoot(this.#runtimeRoot)
      if (resolved) return resolved
      if (ASAR_SEGMENT_RE.test(this.#runtimeRoot)) {
        throw new Error('内置本机主节点位于 app.asar 归档内，无法由独立子进程加载（请使用 --no-asar 打包或解包到 app.asar.unpacked）')
      }
      return this.#runtimeRoot
    }
    return resolveRuntimeRoot()
  }

  #baseChildEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      PATH: augmentedPath(process.env.PATH, this.#userHome),
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
    }
  }

  #hubDbPath(): string {
    const utDb = path.join(this.#dataDir, 'db', 'ut.db')
    const sbotDb = path.join(this.#dataDir, 'db', 'sbot.db')
    return existsSync(utDb) ? utDb : existsSync(sbotDb) ? sbotDb : utDb
  }

  #appendLog(tag: string, raw: string) {
    try {
      const logsDir = path.join(this.#dataDir, 'logs')
      mkdirSync(logsDir, { recursive: true, mode: 0o700 })
      const logFile = path.join(logsDir, 'local-hub.log')
      const cleaned = redactLogText(raw).replace(/\s+/g, ' ').trim().slice(0, 400)
      if (!cleaned) return
      const line = `[${new Date().toISOString()}] [${tag}] ${cleaned}\n`
      appendFileSync(logFile, line, { mode: 0o600 })
    } catch { /* non-fatal logging */ }
  }

  #clearTimers() {
    if (this.#restartTimer) { clearTimeout(this.#restartTimer); this.#restartTimer = null }
    if (this.#nodeRestartTimer) { clearTimeout(this.#nodeRestartTimer); this.#nodeRestartTimer = null }
  }

  #scheduleCrashRecovery(reason: string) {
    if (this.#stopping || this.#restartTimer) return
    if (Date.now() - this.#startedAt > 60_000) this.#crashCount = 0
    this.#crashCount++
    this.#appendLog('recovery', `${reason} (attempt ${this.#crashCount}/${MAX_CRASH_RETRIES})`)
    if (this.#crashCount > MAX_CRASH_RETRIES) {
      this.#state = 'error'
      this.#error = `${reason}（自动重启 ${MAX_CRASH_RETRIES} 次失败）`
      this.#emitStatus()
      return
    }
    const delayMs = 1500 * Math.pow(2, this.#crashCount - 1)
    this.#state = 'starting'
    this.#error = `${reason}，${Math.round(delayMs / 1000)} 秒后自动恢复…`
    this.#emitStatus()
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null
      if (this.#stopping) return
      void (async () => {
        await this.#stopCoreProcs()
        if (this.#stopping) return
        try {
          await this.ensureStarted()
        } catch (e) {
          this.#appendLog('recovery', e instanceof Error ? e.message : String(e))
        }
      })()
    }, delayMs)
    this.#restartTimer.unref()
  }

  #spawnLocalNode(runtimeRoot: string, baseEnv: NodeJS.ProcessEnv): ChildProcess | null {
    const nodeEntry = path.join(runtimeRoot, 'node', 'src', 'main.ts')
    if (!existsSync(nodeEntry)) return null

    const nodeStateDir = path.join(this.#dataDir, 'node', 'state')
    const nodeConfigDir = path.join(this.#dataDir, 'node', 'config')
    mkdirSync(nodeStateDir, { recursive: true, mode: 0o700 })
    mkdirSync(nodeConfigDir, { recursive: true, mode: 0o700 })

    const kbConfigPath = ensureLocalKbConfig(this.#dataDir, this.#userHome)
    const sock = path.join(this.#dataDir, 'node', 'hub.sock')
    const nodeProc = spawn(this.#nodeExec, [nodeEntry], {
      cwd: this.#dataDir,
      env: {
        ...baseEnv,
        UT_HOME: this.#dataDir,
        SBOT_HOME: this.#dataDir,
        UT_NODE_SOCK: sock,
        SBOT_NODE_SOCK: sock,
        UT_NODE_LOCAL_SOCKET: sock,
        UT_NODE_STATE: nodeStateDir,
        SBOT_NODE_STATE: nodeStateDir,
        UT_NODE_CONFIG: nodeConfigDir,
        SBOT_NODE_CONFIG: nodeConfigDir,
        UNTREAD_KB_CONFIG: kbConfigPath,
        UNTREAD_DB_PATH: this.#hubDbPath(),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.#nodeProc = nodeProc
    nodeProc.once('error', (err) => {
      this.#appendLog('node', `spawn error: ${err.message}`)
    })
    nodeProc.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8')
      if (/error|fail|exception|crash/i.test(s)) this.#appendLog('node', s)
    })
    nodeProc.once('exit', (code, signal) => {
      const wasCurrent = this.#nodeProc === nodeProc
      if (wasCurrent) this.#nodeProc = null
      if (wasCurrent && !this.#stopping && this.#state === 'running' && this.#hubProc && this.#hubProc.exitCode === null) {
        this.#nodeCrashCount++
        this.#appendLog('node', `exited unexpectedly (code=${code ?? 'null'}, sig=${signal ?? 'null'}, retry=${this.#nodeCrashCount}/${MAX_CRASH_RETRIES})`)
        if (this.#nodeCrashCount <= MAX_CRASH_RETRIES && !this.#nodeRestartTimer) {
          const delayMs = 1500 * Math.pow(2, this.#nodeCrashCount - 1)
          this.#nodeRestartTimer = setTimeout(() => {
            this.#nodeRestartTimer = null
            if (this.#stopping || this.#state !== 'running' || this.#nodeProc) return
            this.#spawnLocalNode(runtimeRoot, this.#baseChildEnv())
          }, delayMs)
          this.#nodeRestartTimer.unref()
        }
      }
    })
    return nodeProc
  }

  status(): LocalHubState {
    const hubPk = this.#hubPk ?? readExistingHubPk(this.#dataDir)
    const managedBy: LocalHubState['managedBy'] =
      this.#state === 'running'
        ? (this.#external ? 'launchd' : 'embedded')
        : this.#readSavedMeta().managedBy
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

  #emitStatus() {
    this.#onStatus?.(this.status())
  }

  #emitProgress(step: LocalHubProgressStep) {
    this.#onProgress?.(step)
  }

  #readSavedMeta(): { port?: number; managedBy?: 'embedded' | 'launchd' } {
    try {
      const raw = JSON.parse(readFileSync(path.join(this.#dataDir, 'local-hub.json'), 'utf8')) as {
        port?: unknown
        managedBy?: unknown
      }
      const p = Number(raw.port)
      const port = Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : undefined
      const managedBy = raw.managedBy === 'launchd' || raw.managedBy === 'embedded' ? raw.managedBy : undefined
      return { port, managedBy }
    } catch {
      return {}
    }
  }

  #readSavedPort(): number | undefined {
    return this.#readSavedMeta().port
  }

  #readRelayYamlPort(): number | undefined {
    try {
      const raw = readFileSync(path.join(this.#dataDir, 'local-relay.yaml'), 'utf8')
      const m = /port:\s*(\d+)/.exec(raw)
      if (!m) return undefined
      const p = Number(m[1])
      return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : undefined
    } catch {
      return undefined
    }
  }

  #savePort(port: number, managedBy: 'embedded' | 'launchd' = 'embedded') {
    try {
      const f = path.join(this.#dataDir, 'local-hub.json')
      writeFileSync(f, `${JSON.stringify({ port, managedBy })}\n`, { mode: 0o600 })
    } catch { /* convenience only */ }
  }

  /**
   * Detect an already-running external local backend (e.g. macOS launchd user services com.untread.{relay,hub,node})
   * serving this exact dataDir so the desktop app attaches cleanly instead of spawning a duplicate Hub.
   */
  async #probeExternalRunning(): Promise<{ port: number; hubPk: string; nodeConnected: boolean } | null> {
    const runDir = path.join(this.#dataDir, 'run')
    const sockFile = adminSockPath(runDir)
    if (process.platform !== 'win32' && !existsSync(sockFile)) return null

    let hubPk = readExistingHubPk(this.#dataDir)
    try {
      const res = await adminSocketRequest(runDir, 'GET', '/api/v1/status', undefined, 1200)
      const st = res.body as { relay?: { connected?: boolean }; hub_pk?: string } | undefined
      if (res.status !== 200 || st?.relay?.connected !== true) return null
      if (typeof st.hub_pk === 'string' && st.hub_pk.length > 0) {
        if (hubPk && hubPk !== st.hub_pk) return null
        hubPk = st.hub_pk
      }
      if (!hubPk) return null
    } catch {
      return null
    }

    const candidates = [
      this.#readSavedPort(),
      this.#readRelayYamlPort(),
      this.#preferredPort > 0 ? this.#preferredPort : undefined,
      DEFAULT_LOCAL_RELAY_PORT,
    ].filter((p, idx, arr): p is number => typeof p === 'number' && p >= 1024 && p <= 65535 && arr.indexOf(p) === idx)

    let relayPort: number | null = null
    for (const port of candidates) {
      if (await probeHealthz(port, 700)) {
        relayPort = port
        break
      }
    }
    if (relayPort === null) return null

    let nodeConnected = false
    try {
      const kbRes = await adminSocketRequest(runDir, 'GET', '/api/v1/memory/kb-status', undefined, 800)
      const kbBody = kbRes.body as { connected?: boolean; nodeId?: string | null; kb?: unknown } | undefined
      nodeConnected = kbRes.status === 200 && Boolean(kbBody?.connected === true || (kbBody?.nodeId === 'local' && kbBody?.kb != null))
    } catch { /* non-fatal */ }

    return { port: relayPort, hubPk, nodeConnected }
  }

  /** Non-throwing probe for an already-running external backend (updates status when found). */
  async probeExternal(): Promise<boolean> {
    if (this.#isAlive()) return true
    const ext = await this.#probeExternalRunning()
    if (!ext) return false
    this.#external = true
    this.#externalNodeConnected = ext.nodeConnected
    this.#port = ext.port
    this.#hubPk = ext.hubPk
    this.#startedAt = Date.now()
    this.#state = 'running'
    this.#error = undefined
    this.#emitStatus()
    return true
  }

  #isAlive(): boolean {
    if (this.#state !== 'running' || this.#port === null || !this.#hubPk) return false
    if (this.#external) return true
    return Boolean(
      this.#relayProc && this.#relayProc.exitCode === null &&
      this.#hubProc && this.#hubProc.exitCode === null,
    )
  }

  /** Start (or reuse running) local loopback Relay + Hub and wait until hub registers with relay. */
  async ensureStarted(): Promise<{ port: number; hubPk: string; relayUrl: string }> {
    if (this.#isAlive()) {
      if (!this.#external) {
        return { port: this.#port!, hubPk: this.#hubPk!, relayUrl: `ws://127.0.0.1:${this.#port!}/v1/peer` }
      }
      // Verify the external launchd/system backend is still answering before reusing cached handle
      const ext = await this.#probeExternalRunning()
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
    this.#clearTimers()
    this.#stopping = false
    this.#state = 'starting'
    this.#error = undefined
    this.#emitStatus()

    try {
      this.#emitProgress('init')

      // Reuse already-running external backend (e.g. macOS launchd com.untread.{relay,hub,node}) without spawning duplicates
      const ext = await this.#probeExternalRunning()
      if (ext) {
        this.#external = true
        this.#externalNodeConnected = ext.nodeConnected
        this.#port = ext.port
        this.#hubPk = ext.hubPk
        this.#startedAt = Date.now()
        this.#state = 'running'
        this.#error = undefined
        this.#emitProgress('hub')
        this.#emitStatus()
        return { port: ext.port, hubPk: ext.hubPk, relayUrl: `ws://127.0.0.1:${ext.port}/v1/peer` }
      }
      this.#external = false
      this.#externalNodeConnected = false

      const runtimeRoot = this.#resolveRoot()
      const relayEntry = path.join(runtimeRoot, 'relay', 'src', 'main.ts')
      const hubEntry = path.join(runtimeRoot, 'hub', 'src', 'main.ts')

      mkdirSync(this.#dataDir, { recursive: true, mode: 0o700 })
      if (process.platform !== 'win32') chmodSync(this.#dataDir, 0o700)
      for (const sub of ['config', 'agent-home', 'db', 'keys', 'run', 'node', 'pi', 'blobs', 'raw', 'logs', 'lark', 'kb', 'backup-staging']) {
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
      const baseEnv = this.#baseChildEnv()
      const relayErr: string[] = []
      let relaySpawnErr: Error | null = null
      const relayProc = spawn(this.#nodeExec, [relayEntry], {
        cwd: this.#dataDir,
        env: { ...baseEnv, UT_RELAY_CONFIG: relayYaml, RELAY_CONFIG: relayYaml },
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      this.#relayProc = relayProc
      relayProc.once('error', (err) => {
        relaySpawnErr = err
        this.#appendLog('relay', `spawn error: ${err.message}`)
      })
      relayProc.stderr?.on('data', (b: Buffer) => {
        const s = b.toString('utf8')
        relayErr.push(s)
        if (relayErr.length > 20) relayErr.shift()
        if (/error|fail|exception/i.test(s)) this.#appendLog('relay', s)
      })
      relayProc.once('exit', (code, signal) => {
        if (this.#relayProc === relayProc) this.#relayProc = null
        if (!this.#stopping && this.#state === 'running') {
          this.#appendLog('relay', `exited unexpectedly (code=${code ?? 'null'}, sig=${signal ?? 'null'})`)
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
        if (await probeHealthz(relayPort)) { relayUp = true; break }
        await new Promise((r) => setTimeout(r, 100))
      }
      if (!relayUp) throw new Error('本地中继启动超时（127.0.0.1 /healthz 无响应）')

      // 2) Start Hub pointing at UT_HOME = dataDir
      this.#emitProgress('hub')
      const { larkHome, reusedHostHome } = resolveLocalLarkHome(this.#dataDir, this.#userHome)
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
      hubProc.once('error', (err) => {
        hubSpawnErr = err
        this.#appendLog('hub', `spawn error: ${err.message}`)
      })
      hubProc.stderr?.on('data', (b: Buffer) => {
        const s = b.toString('utf8')
        hubErr.push(s)
        if (hubErr.length > 30) hubErr.shift()
        if (/error|fail|exception/i.test(s)) this.#appendLog('hub', s)
      })
      hubProc.once('exit', (code, signal) => {
        if (this.#hubProc === hubProc) this.#hubProc = null
        if (!this.#stopping && this.#state === 'running') {
          this.#appendLog('hub', `exited unexpectedly (code=${code ?? 'null'}, sig=${signal ?? 'null'})`)
          this.#scheduleCrashRecovery('本地主节点进程意外退出')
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

      // 3) Initialize fresh KB sqlite once (fast ~150ms on empty mounts) and start built-in local node (PR #89)
      const kbCfg = ensureLocalKbConfig(this.#dataDir, this.#userHome)
      const kbInfoBefore = this.kbInfo()
      const kbCli = path.join(runtimeRoot, 'kb', 'src', 'cli.ts')
      if (!existsSync(kbInfoBefore.dbPath) && existsSync(kbCli)) {
        await new Promise<void>((resolve) => {
          const initChild = spawn(this.#nodeExec, [kbCli, '--config', kbCfg, 'ingest', '--skip-online'], {
            cwd: this.#dataDir,
            env: { ...baseEnv, UNTREAD_KB_CONFIG: kbCfg, UNTREAD_DB_PATH: this.#hubDbPath() },
            stdio: ['ignore', 'ignore', 'pipe'],
          })
          const t = setTimeout(() => { try { initChild.kill('SIGTERM') } catch { /* ignore */ }; resolve() }, 10_000)
          t.unref()
          initChild.once('error', () => { clearTimeout(t); resolve() })
          initChild.once('exit', () => { clearTimeout(t); resolve() })
        })
      }

      this.#nodeCrashCount = 0
      const nodeProc = this.#spawnLocalNode(runtimeRoot, baseEnv)
      if (nodeProc) {
        const kbDeadline = Date.now() + 5_000
        while (Date.now() < kbDeadline) {
          if (nodeProc.exitCode !== null) break
          try {
            const kbRes = await adminSocketRequest(runDir, 'GET', '/api/v1/memory/kb-status', undefined, 1000)
            const kbBody = kbRes.body as { connected?: boolean; nodeId?: string | null; kb?: unknown } | undefined
            if (kbRes.status === 200 && (kbBody?.connected === true || (kbBody?.nodeId === 'local' && kbBody?.kb != null))) break
          } catch { /* node still registering */ }
          await new Promise((r) => setTimeout(r, 150))
        }
      }

      this.#port = relayPort
      this.#startedAt = Date.now()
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

  async #kickLaunchAgent(label: string): Promise<boolean> {
    if (process.platform !== 'darwin' || typeof process.getuid !== 'function') return false
    const domain = `gui/${process.getuid()}`
    return new Promise((resolve) => {
      execFile('launchctl', ['kickstart', '-k', `${domain}/${label}`], { timeout: 5000 }, (err) => {
        resolve(!err)
      })
    })
  }

  async restart(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      this.#crashCount = 0
      if (this.#external) {
        // Only kickstart macOS launchd when this dataDir is explicitly managed by launchd;
        // otherwise detach and re-probe cleanly without killing unmanaged external processes.
        if (this.#readSavedMeta().managedBy === 'launchd') {
          await this.#kickLaunchAgent('com.untread.hub')
          await this.#kickLaunchAgent('com.untread.node')
          const deadline = Date.now() + 15_000
          while (Date.now() < deadline) {
            const ext = await this.#probeExternalRunning()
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

  async #stopCoreProcs(): Promise<void> {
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

  async #stopProcs(): Promise<void> {
    this.#stopping = true
    this.#clearTimers()
    const inspector = this.#inspectorProc
    this.#inspectorProc = null
    this.#inspectorPort = null
    await stopChild(inspector, 2500)
    await this.#stopCoreProcs()
  }

  async stop(): Promise<{ ok: true }> {
    this.#stopping = true
    this.#clearTimers()
    await this.#starting?.catch(() => {})
    if (this.#external) {
      // External launchd backend survives Electron quit/restart: detach only, never kill it.
      const inspector = this.#inspectorProc
      this.#inspectorProc = null
      this.#inspectorPort = null
      await stopChild(inspector, 2500)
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

  // ── Built-in federated Knowledge Base management (PR #89) ────────────────────────────────────────────────────

  #readKbConfigRaw(): { configPath: string; json: Record<string, unknown> } {
    const configPath = ensureLocalKbConfig(this.#dataDir, this.#userHome)
    try {
      const json = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>
      return { configPath, json: json && typeof json === 'object' ? json : {} }
    } catch {
      return { configPath, json: {} }
    }
  }

  #writeKbConfigRaw(configPath: string, json: Record<string, unknown>) {
    mkdirSync(path.dirname(configPath), { recursive: true, mode: 0o700 })
    const tmp = `${configPath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 })
    if (process.platform !== 'win32') chmodSync(tmp, 0o600)
    renameSync(tmp, configPath)
  }

  async #restartLocalNodeIfRunning() {
    if (this.#stopping || this.#state !== 'running') return
    if (this.#external) {
      if (this.#readSavedMeta().managedBy === 'launchd') {
        await this.#kickLaunchAgent('com.untread.node')
      }
      return
    }
    if (!this.#hubProc || this.#hubProc.exitCode !== null) return
    if (this.#nodeRestartTimer) { clearTimeout(this.#nodeRestartTimer); this.#nodeRestartTimer = null }
    const prev = this.#nodeProc
    this.#nodeProc = null
    if (prev) await stopChild(prev, 3500)
    if (this.#stopping || this.#state !== 'running') return
    try {
      const runtimeRoot = this.#resolveRoot()
      this.#nodeCrashCount = 0
      this.#spawnLocalNode(runtimeRoot, this.#baseChildEnv())
    } catch { /* non-fatal */ }
  }

  kbInfo(): LocalKbInfo {
    const { configPath, json } = this.#readKbConfigRaw()
    const configDir = path.dirname(configPath)
    const mounts: LocalKbMount[] = []
    const seen = new Set<string>()
    const addMountEntry = (rawPath: unknown, domain: unknown, category: string) => {
      if (typeof rawPath !== 'string' || !rawPath.trim()) return
      const normalized = expandTildePath(rawPath.trim(), this.#userHome)
      if (seen.has(normalized)) return
      seen.add(normalized)
      mounts.push({
        path: rawPath.trim(),
        domain: typeof domain === 'string' && domain.trim() ? domain.trim() : 'work:main',
        category,
      })
    }
    if (Array.isArray(json.repoRoots)) {
      for (const r of json.repoRoots as Array<Record<string, unknown>>) {
        addMountEntry(r?.path, r?.domain, 'repo_doc')
      }
    }
    if (Array.isArray(json.wikiMounts)) {
      for (const w of json.wikiMounts as Array<Record<string, unknown>>) {
        addMountEntry(w?.path, w?.defaultDomain, typeof w?.category === 'string' ? w.category : 'wiki_note')
      }
    }
    if (Array.isArray(json.folderMounts)) {
      for (const f of json.folderMounts as Array<Record<string, unknown>>) {
        addMountEntry(f?.path, f?.domain, typeof f?.category === 'string' ? f.category : 'office_doc')
      }
    }

    const dbPath = resolveKbPathField(
      typeof json.dbPath === 'string' && json.dbPath.trim() ? json.dbPath.trim() : './kb/kb.sqlite',
      configDir,
      this.#userHome,
    )
    let hasInspector = false
    try {
      hasInspector = existsSync(path.join(this.#resolveRoot(), 'kb', 'ui', 'inspector.html'))
    } catch {
      hasInspector = false
    }
    return {
      configPath,
      nodeRunning: Boolean((this.#nodeProc && this.#nodeProc.exitCode === null) || (this.#external && this.#externalNodeConnected)),
      mounts,
      dbPath,
      hasInspector,
    }
  }

  async addKbMount(dirPath: string, domain = 'work:main'): Promise<{ ok: true; info: LocalKbInfo } | { ok: false; error: string }> {
    const resolvedDir = path.resolve(expandTildePath(String(dirPath ?? '').trim(), this.#userHome))
    if (!resolvedDir || !existsSync(resolvedDir)) {
      return { ok: false, error: '所选目录不存在' }
    }
    try {
      if (!statSync(resolvedDir).isDirectory()) return { ok: false, error: '请选择文件夹而非单个文件' }
    } catch {
      return { ok: false, error: '无法读取所选目录' }
    }

    const safeDomain = String(domain || 'work:main').trim() || 'work:main'
    const { configPath, json } = this.#readKbConfigRaw()
    const norm = (p: unknown) => (typeof p === 'string' ? path.resolve(expandTildePath(p.trim(), this.#userHome)) : '')

    const repoRoots = Array.isArray(json.repoRoots) ? [...(json.repoRoots as Array<Record<string, unknown>>)] : []
    const wikiMounts = Array.isArray(json.wikiMounts) ? [...(json.wikiMounts as Array<Record<string, unknown>>)] : []
    const folderMounts = Array.isArray(json.folderMounts) ? [...(json.folderMounts as Array<Record<string, unknown>>)] : []
    const watchDirs = Array.isArray(json.watchDirs) ? [...(json.watchDirs as string[])] : []

    const alreadyMounted =
      repoRoots.some((r) => norm(r?.path) === resolvedDir) ||
      wikiMounts.some((w) => norm(w?.path) === resolvedDir) ||
      folderMounts.some((f) => norm(f?.path) === resolvedDir)

    if (!alreadyMounted) {
      if (existsSync(path.join(resolvedDir, '.git'))) {
        repoRoots.push({ path: resolvedDir, domain: safeDomain, org: path.basename(resolvedDir) || 'repo' })
      } else {
        const slug = (path.basename(resolvedDir) || 'folder')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'folder'
        const id = `${slug}-${Date.now().toString(36)}`
        folderMounts.push({
          id,
          path: resolvedDir,
          domain: safeDomain,
          category: 'office_doc',
          maxDepth: 4,
          extensions: ['.md', '.txt', '.pdf', '.docx', '.xlsx', '.pptx', '.csv', '.html'],
        })
      }
    }
    if (!watchDirs.some((w) => norm(w) === resolvedDir)) {
      watchDirs.push(resolvedDir)
    }

    json.repoRoots = repoRoots
    json.wikiMounts = wikiMounts
    json.folderMounts = folderMounts
    json.watchDirs = watchDirs
    this.#writeKbConfigRaw(configPath, json)
    await this.#restartLocalNodeIfRunning()
    return { ok: true, info: this.kbInfo() }
  }

  async removeKbMount(dirPath: string): Promise<{ ok: true; info: LocalKbInfo } | { ok: false; error: string }> {
    const raw = String(dirPath ?? '').trim()
    if (!raw) return { ok: false, error: '未指定要移除的目录' }
    const targetNorm = path.resolve(expandTildePath(raw, this.#userHome))
    const norm = (p: unknown) => (typeof p === 'string' ? path.resolve(expandTildePath(p.trim(), this.#userHome)) : '')

    const { configPath, json } = this.#readKbConfigRaw()
    if (Array.isArray(json.repoRoots)) {
      json.repoRoots = (json.repoRoots as Array<Record<string, unknown>>).filter((r) => norm(r?.path) !== targetNorm && r?.path !== raw)
    }
    if (Array.isArray(json.wikiMounts)) {
      json.wikiMounts = (json.wikiMounts as Array<Record<string, unknown>>).filter((w) => norm(w?.path) !== targetNorm && w?.path !== raw)
    }
    if (Array.isArray(json.folderMounts)) {
      json.folderMounts = (json.folderMounts as Array<Record<string, unknown>>).filter((f) => norm(f?.path) !== targetNorm && f?.path !== raw)
    }
    if (Array.isArray(json.watchDirs)) {
      json.watchDirs = (json.watchDirs as string[]).filter((w) => norm(w) !== targetNorm && w !== raw)
    }
    this.#writeKbConfigRaw(configPath, json)
    await this.#restartLocalNodeIfRunning()
    return { ok: true, info: this.kbInfo() }
  }

  async ingestKbNow(): Promise<{ ok: true; summary: string } | { ok: false; error: string }> {
    let runtimeRoot: string
    try {
      runtimeRoot = this.#resolveRoot()
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '未找到内置知识库运行时' }
    }
    const kbCli = path.join(runtimeRoot, 'kb', 'src', 'cli.ts')
    if (!existsSync(kbCli)) return { ok: false, error: '当前包未包含内置知识库引擎 (kb/src/cli.ts)' }

    const configPath = ensureLocalKbConfig(this.#dataDir, this.#userHome)
    mkdirSync(this.#dataDir, { recursive: true, mode: 0o700 })

    return new Promise((resolve) => {
      const stdout: string[] = []
      const stderr: string[] = []
      const child = spawn(this.#nodeExec, [kbCli, '--config', configPath, 'ingest', '--export-ui'], {
        cwd: this.#dataDir,
        env: {
          ...this.#baseChildEnv(),
          UNTREAD_KB_CONFIG: configPath,
          UNTREAD_DB_PATH: this.#hubDbPath(),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM') } catch { /* ignore */ }
      }, 120_000)
      timer.unref()

      child.stdout?.on('data', (b: Buffer) => stdout.push(b.toString('utf8')))
      child.stderr?.on('data', (b: Buffer) => stderr.push(b.toString('utf8')))
      child.once('error', (err) => {
        clearTimeout(timer)
        resolve({ ok: false, error: `扫描失败：${err.message}` })
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        if (code !== 0) {
          const msg = redactLogText(stderr.join('') || stdout.join('')).trim().slice(0, 260)
          this.#appendLog('kb-ingest', msg || `exit ${code}`)
          resolve({ ok: false, error: msg || `知识库扫描退出码 ${code ?? 'unknown'}` })
          return
        }
        const lines = stdout
          .join('')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => /^(?:Elapsed:|Entities:|Events:)/.test(l))
        const summary = lines.join(' | ') || '知识库扫描已完成'
        void this.#restartLocalNodeIfRunning().finally(() => {
          resolve({ ok: true, summary })
        })
      })
    })
  }

  async openKbInspector(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    if (this.#inspectorProc && this.#inspectorProc.exitCode === null && this.#inspectorPort !== null) {
      if (await probeHttpOk(this.#inspectorPort, '/')) {
        return { ok: true, url: `http://127.0.0.1:${this.#inspectorPort}` }
      }
      await stopChild(this.#inspectorProc, 2000)
      this.#inspectorProc = null
      this.#inspectorPort = null
    }

    let runtimeRoot: string
    try {
      runtimeRoot = this.#resolveRoot()
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '未找到内置知识库运行时' }
    }
    const kbCli = path.join(runtimeRoot, 'kb', 'src', 'cli.ts')
    if (!existsSync(kbCli)) return { ok: false, error: '当前包未包含内置知识库总控台 (kb/src/cli.ts)' }

    const configPath = ensureLocalKbConfig(this.#dataDir, this.#userHome)
    const port = await pickFreePort(DEFAULT_LOCAL_KB_INSPECTOR_PORT)
    let spawnErr: Error | null = null
    const proc = spawn(this.#nodeExec, [kbCli, '--config', configPath, 'serve', String(port), '--no-watch'], {
      cwd: this.#dataDir,
      env: {
        ...this.#baseChildEnv(),
        UNTREAD_KB_CONFIG: configPath,
        UNTREAD_DB_PATH: this.#hubDbPath(),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.#inspectorProc = proc
    this.#inspectorPort = port
    proc.once('error', (err) => {
      spawnErr = err
      this.#appendLog('kb-inspector', `spawn error: ${err.message}`)
    })
    proc.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8')
      if (/error|fail|exception/i.test(s)) this.#appendLog('kb-inspector', s)
    })
    proc.once('exit', () => {
      if (this.#inspectorProc === proc) {
        this.#inspectorProc = null
        this.#inspectorPort = null
      }
    })

    const deadline = Date.now() + 8_000
    while (Date.now() < deadline) {
      if (spawnErr) return { ok: false, error: `启动知识库总控台失败：${(spawnErr as Error).message}` }
      if (proc.exitCode !== null) return { ok: false, error: `知识库总控台提前退出（退出码 ${proc.exitCode}）` }
      if (await probeHttpOk(port, '/')) return { ok: true, url: `http://127.0.0.1:${port}` }
      await new Promise((r) => setTimeout(r, 120))
    }
    await stopChild(proc, 2000)
    if (this.#inspectorProc === proc) {
      this.#inspectorProc = null
      this.#inspectorPort = null
    }
    return { ok: false, error: '启动知识库总控台超时' }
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
