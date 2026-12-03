// Bootstrap, directory initialization, key/secret management, runtime-root resolution,
// saved metadata, logging, and migrated backup helpers for the built-in local Hub.
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nodeDh } from '../../protocol/noise/node-crypto.ts'
import { b64u, fromB64u } from '../../protocol/pair.ts'

export const DEFAULT_LOCAL_RELAY_PORT = 17840
export const DEFAULT_LOCAL_PROXY_PORT = 17811

export const LOCAL_HUB_SUBDIRS = [
  'config',
  'agent-home',
  'db',
  'keys',
  'run',
  'node',
  'pi',
  'blobs',
  'raw',
  'logs',
  'lark',
  'kb',
  'backup-staging',
] as const

export type SavedLocalHubMeta = {
  port?: number
  managedBy?: 'embedded' | 'launchd'
}

const here = path.dirname(fileURLToPath(import.meta.url))
const ASAR_SEGMENT_RE = /\.asar(?=$|[\\/])/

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

/** Build the base environment passed to embedded Node 24 child processes. */
export function buildBaseChildEnv(
  userHome = os.homedir(),
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    PATH: augmentedPath(baseEnv.PATH, userHome),
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
  }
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

/** Strip common token/key/password patterns before writing diagnostic log lines. */
export function redactLogText(text: string): string {
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/gi, '[redacted]')
    .replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD))\s*=\s*["']?[^\s"']+["']?/gi, '$1=[redacted]')
}

/** Append a single redacted, length-capped diagnostic line into `<dataDir>/logs/local-hub.log`. */
export function appendLocalHubLog(dataDir: string, tag: string, raw: string): void {
  try {
    const logsDir = path.join(dataDir, 'logs')
    mkdirSync(logsDir, { recursive: true, mode: 0o700 })
    const logFile = path.join(logsDir, 'local-hub.log')
    const cleaned = redactLogText(raw).replace(/\s+/g, ' ').trim().slice(0, 400)
    if (!cleaned) return
    const line = `[${new Date().toISOString()}] [${tag}] ${cleaned}\n`
    appendFileSync(logFile, line, { mode: 0o600 })
  } catch { /* non-fatal logging */ }
}

function hasRuntimeEntries(root: string): boolean {
  return (
    existsSync(path.join(root, 'hub', 'src', 'main.ts')) &&
    existsSync(path.join(root, 'relay', 'src', 'main.ts'))
  )
}

/** Resolve a real filesystem root (falling back to `.asar.unpacked` when inside an `.asar` archive). */
export function toUnpackedRuntimeRoot(candidate: string): string | null {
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

/** Resolve either an explicitly configured runtime root or auto-detect from the current desktop module directory. */
export function resolveConfiguredRuntimeRoot(runtimeRoot?: string): string {
  if (runtimeRoot) {
    const resolved = toUnpackedRuntimeRoot(runtimeRoot)
    if (resolved) return resolved
    if (ASAR_SEGMENT_RE.test(runtimeRoot)) {
      throw new Error('内置本机主节点位于 app.asar 归档内，无法由独立子进程加载（请使用 --no-asar 打包或解包到 app.asar.unpacked）')
    }
    return runtimeRoot
  }
  return resolveRuntimeRoot()
}

/** Pick the active Hub SQLite path (`db/ut.db`, falling back to legacy `db/sbot.db`). */
export function resolveHubDbPath(dataDir: string): string {
  const utDb = path.join(dataDir, 'db', 'ut.db')
  const sbotDb = path.join(dataDir, 'db', 'sbot.db')
  return existsSync(utDb) ? utDb : existsSync(sbotDb) ? sbotDb : utDb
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

/** Create the local-hub root and required subdirectories with strict 0700 permissions. */
export function ensureLocalHubDirs(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') chmodSync(dataDir, 0o700)
  for (const sub of LOCAL_HUB_SUBDIRS) {
    mkdirSync(path.join(dataDir, sub), { recursive: true, mode: 0o700 })
  }
}

/** Write/update `secrets.env`, `local-relay.yaml`, default `channels.yaml`, and `console.yaml` for a loopback start. */
export function prepareLocalHubConfigs(
  dataDir: string,
  hubPk: string,
  relayPort: number,
): { relayYaml: string; tokenHash: string } {
  const { tokenHash } = upsertRelayToken(path.join(dataDir, 'secrets.env'))
  const relayYaml = path.join(dataDir, 'local-relay.yaml')
  writeFileSync(
    relayYaml,
    `listen: { host: 127.0.0.1, port: ${relayPort} }\nhubs:\n  - { hub_pk: "${hubPk}", token_hash: "${tokenHash}" }\n`,
    { mode: 0o600 },
  )

  const configDir = path.join(dataDir, 'config')
  const channelsPath = path.join(configDir, 'channels.yaml')
  if (!existsSync(channelsPath)) {
    writeFileSync(channelsPath, 'feishu:\n  mode: shadow\n', { mode: 0o600 })
  }
  const consolePath = path.join(configDir, 'console.yaml')
  const existingConsole = existsSync(consolePath) ? readFileSync(consolePath, 'utf8') : null
  writeFileSync(consolePath, updateConsoleRelayYaml(existingConsole, `ws://127.0.0.1:${relayPort}/v1/hub`), { mode: 0o600 })
  return { relayYaml, tokenHash }
}

/** Read saved port and management mode from `<dataDir>/local-hub.json`. */
export function readSavedLocalHubMeta(dataDir: string): SavedLocalHubMeta {
  try {
    const raw = JSON.parse(readFileSync(path.join(dataDir, 'local-hub.json'), 'utf8')) as {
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

/** Parse configured port from `<dataDir>/local-relay.yaml` if present and valid. */
export function readRelayYamlPort(dataDir: string): number | undefined {
  try {
    const raw = readFileSync(path.join(dataDir, 'local-relay.yaml'), 'utf8')
    const m = /port:\s*(\d+)/.exec(raw)
    if (!m) return undefined
    const p = Number(m[1])
    return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : undefined
  } catch {
    return undefined
  }
}

/** Persist the last active local relay port and manager type into `<dataDir>/local-hub.json`. */
export function saveLocalHubMeta(
  dataDir: string,
  port: number,
  managedBy: 'embedded' | 'launchd' = 'embedded',
): void {
  try {
    const f = path.join(dataDir, 'local-hub.json')
    writeFileSync(f, `${JSON.stringify({ port, managedBy })}\n`, { mode: 0o600 })
  } catch { /* convenience only */ }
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

/** Check whether `dataDir` already holds an initialized local Hub identity or database. */
export function hasLocalHubData(dataDir: string): boolean {
  return (
    existsSync(path.join(dataDir, 'keys', 'hub.key')) ||
    existsSync(path.join(dataDir, 'db', 'ut.db')) ||
    existsSync(path.join(dataDir, 'db', 'sbot.db'))
  )
}

/** Format `YYYYMMDD-HHMMSS` timestamp suffix for migrated backup directories. */
export function formatBackupStamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** Rename stopped `dataDir` to `<dataDir>.migrated-<timestamp>` as a read-only fallback backup. */
export function archiveMigratedDataDir(dataDir: string, now = new Date()): string {
  const backupDir = `${dataDir}.migrated-${formatBackupStamp(now)}`
  if (existsSync(dataDir)) {
    renameSync(dataDir, backupDir)
  }
  return backupDir
}
