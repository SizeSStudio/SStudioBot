// Built-in federated Knowledge Base configuration, mount management,
// on-demand ingest execution, and Inspector child-process lifecycle.
import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { LocalKbInfo, LocalKbMount } from '../shared/src/bridge.ts'
import {
  appendLocalHubLog,
  buildBaseChildEnv,
  redactLogText,
  resolveHubDbPath,
} from './local-hub-bootstrap.ts'
import { pickFreePort, probeHttpOk } from './local-hub-probe.ts'
import { stopChild } from './local-hub-process.ts'

export const DEFAULT_LOCAL_KB_INSPECTOR_PORT = 17842

const DEFAULT_KB_EXCLUDE_PATTERNS = [
  '/(?:\\.git|node_modules|\\.venv|venv|site-packages|__pycache__|\\.next|\\.nuxt|\\.expo|dist|build|target|Pods|DerivedData|vendor|\\.obsidian|\\.cache|\\.Trash|\\.system_generated|wiki-view)/',
  'inspector(?:-snapshot)?\\.html$',
  '/(?:me|cases|self|secrets|\\.ssh|\\.aws)/',
  '(?:\\.env|secrets\\.env|id_rsa|\\.pem$|\\.key$|\\.resolved$|package-lock\\.json|pnpm-lock\\.yaml)',
  '(?:bank\\s*statement|balance_transaction|账单|帳單|地址证明|身份证|护照|简历|resume|birth|bazi)',
  '(?:^|/)LICENSE(?:\\.md|\\.txt)?$',
]

export function expandTildePath(p: string, userHome: string): string {
  if (p === '~') return userHome
  if (p.startsWith('~/')) return path.join(userHome, p.slice(2))
  return p
}

export function resolveKbPathField(value: string, configDir: string, userHome: string): string {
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

/** Extract deduplicated mount entries from parsed `kb.json` content. */
export function extractKbMounts(json: Record<string, unknown>, userHome: string): LocalKbMount[] {
  const mounts: LocalKbMount[] = []
  const seen = new Set<string>()
  const addMountEntry = (rawPath: unknown, domain: unknown, category: string) => {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return
    const normalized = expandTildePath(rawPath.trim(), userHome)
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
  return mounts
}

/** Parse concise summary lines from `kb/src/cli.ts ingest` stdout. */
export function parseKbIngestSummary(stdout: string): string {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(?:Elapsed:|Entities:|Events:)/.test(l))
  return lines.join(' | ') || '知识库扫描已完成'
}

export type LocalKbControllerOpts = {
  dataDir: string
  userHome: string
  nodeExec: string
  resolveRoot: () => string
  isNodeRunning: () => boolean
  restartLocalNodeIfRunning: () => Promise<void>
}

export class LocalKbController {
  readonly #opts: LocalKbControllerOpts
  #inspectorProc: ChildProcess | null = null
  #inspectorPort: number | null = null

  constructor(opts: LocalKbControllerOpts) {
    this.#opts = opts
  }

  #readKbConfigRaw(): { configPath: string; json: Record<string, unknown> } {
    const configPath = ensureLocalKbConfig(this.#opts.dataDir, this.#opts.userHome)
    try {
      const json = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>
      return { configPath, json: json && typeof json === 'object' ? json : {} }
    } catch {
      return { configPath, json: {} }
    }
  }

  #writeKbConfigRaw(configPath: string, json: Record<string, unknown>): void {
    mkdirSync(path.dirname(configPath), { recursive: true, mode: 0o700 })
    const tmp = `${configPath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 })
    if (process.platform !== 'win32') chmodSync(tmp, 0o600)
    renameSync(tmp, configPath)
  }

  kbInfo(): LocalKbInfo {
    const { configPath, json } = this.#readKbConfigRaw()
    const configDir = path.dirname(configPath)
    const mounts = extractKbMounts(json, this.#opts.userHome)
    const dbPath = resolveKbPathField(
      typeof json.dbPath === 'string' && json.dbPath.trim() ? json.dbPath.trim() : './kb/kb.sqlite',
      configDir,
      this.#opts.userHome,
    )
    let hasInspector = false
    try {
      hasInspector = existsSync(path.join(this.#opts.resolveRoot(), 'kb', 'ui', 'inspector.html'))
    } catch {
      hasInspector = false
    }
    return {
      configPath,
      nodeRunning: this.#opts.isNodeRunning(),
      mounts,
      dbPath,
      hasInspector,
    }
  }

  /** Initialize a fresh KB SQLite database once on first startup (fast on empty mounts). */
  async ensureInitialDb(runtimeRoot: string, baseEnv: NodeJS.ProcessEnv): Promise<string> {
    const kbCfg = ensureLocalKbConfig(this.#opts.dataDir, this.#opts.userHome)
    const kbInfoBefore = this.kbInfo()
    const kbCli = path.join(runtimeRoot, 'kb', 'src', 'cli.ts')
    if (!existsSync(kbInfoBefore.dbPath) && existsSync(kbCli)) {
      await new Promise<void>((resolve) => {
        const initChild = spawn(this.#opts.nodeExec, [kbCli, '--config', kbCfg, 'ingest', '--skip-online'], {
          cwd: this.#opts.dataDir,
          env: { ...baseEnv, UNTREAD_KB_CONFIG: kbCfg, UNTREAD_DB_PATH: resolveHubDbPath(this.#opts.dataDir) },
          stdio: ['ignore', 'ignore', 'pipe'],
        })
        const t = setTimeout(() => { try { initChild.kill('SIGTERM') } catch { /* ignore */ }; resolve() }, 10_000)
        t.unref()
        initChild.once('error', () => { clearTimeout(t); resolve() })
        initChild.once('exit', () => { clearTimeout(t); resolve() })
      })
    }
    return kbCfg
  }

  async addKbMount(dirPath: string, domain = 'work:main'): Promise<{ ok: true; info: LocalKbInfo } | { ok: false; error: string }> {
    const resolvedDir = path.resolve(expandTildePath(String(dirPath ?? '').trim(), this.#opts.userHome))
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
    const norm = (p: unknown) => (typeof p === 'string' ? path.resolve(expandTildePath(p.trim(), this.#opts.userHome)) : '')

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
    await this.#opts.restartLocalNodeIfRunning()
    return { ok: true, info: this.kbInfo() }
  }

  async removeKbMount(dirPath: string): Promise<{ ok: true; info: LocalKbInfo } | { ok: false; error: string }> {
    const raw = String(dirPath ?? '').trim()
    if (!raw) return { ok: false, error: '未指定要移除的目录' }
    const targetNorm = path.resolve(expandTildePath(raw, this.#opts.userHome))
    const norm = (p: unknown) => (typeof p === 'string' ? path.resolve(expandTildePath(p.trim(), this.#opts.userHome)) : '')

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
    await this.#opts.restartLocalNodeIfRunning()
    return { ok: true, info: this.kbInfo() }
  }

  async ingestKbNow(): Promise<{ ok: true; summary: string } | { ok: false; error: string }> {
    let runtimeRoot: string
    try {
      runtimeRoot = this.#opts.resolveRoot()
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '未找到内置知识库运行时' }
    }
    const kbCli = path.join(runtimeRoot, 'kb', 'src', 'cli.ts')
    if (!existsSync(kbCli)) return { ok: false, error: '当前包未包含内置知识库引擎 (kb/src/cli.ts)' }

    const configPath = ensureLocalKbConfig(this.#opts.dataDir, this.#opts.userHome)
    mkdirSync(this.#opts.dataDir, { recursive: true, mode: 0o700 })

    return new Promise((resolve) => {
      const stdout: string[] = []
      const stderr: string[] = []
      const child = spawn(this.#opts.nodeExec, [kbCli, '--config', configPath, 'ingest', '--export-ui'], {
        cwd: this.#opts.dataDir,
        env: {
          ...buildBaseChildEnv(this.#opts.userHome),
          UNTREAD_KB_CONFIG: configPath,
          UNTREAD_DB_PATH: resolveHubDbPath(this.#opts.dataDir),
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
          appendLocalHubLog(this.#opts.dataDir, 'kb-ingest', msg || `exit ${code}`)
          resolve({ ok: false, error: msg || `知识库扫描退出码 ${code ?? 'unknown'}` })
          return
        }
        const summary = parseKbIngestSummary(stdout.join(''))
        void this.#opts.restartLocalNodeIfRunning().finally(() => {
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
      runtimeRoot = this.#opts.resolveRoot()
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '未找到内置知识库运行时' }
    }
    const kbCli = path.join(runtimeRoot, 'kb', 'src', 'cli.ts')
    if (!existsSync(kbCli)) return { ok: false, error: '当前包未包含内置知识库总控台 (kb/src/cli.ts)' }

    const configPath = ensureLocalKbConfig(this.#opts.dataDir, this.#opts.userHome)
    const port = await pickFreePort(DEFAULT_LOCAL_KB_INSPECTOR_PORT)
    let spawnErr: Error | null = null
    const proc = spawn(this.#opts.nodeExec, [kbCli, '--config', configPath, 'serve', String(port), '--no-watch'], {
      cwd: this.#opts.dataDir,
      env: {
        ...buildBaseChildEnv(this.#opts.userHome),
        UNTREAD_KB_CONFIG: configPath,
        UNTREAD_DB_PATH: resolveHubDbPath(this.#opts.dataDir),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.#inspectorProc = proc
    this.#inspectorPort = port
    proc.once('error', (err) => {
      spawnErr = err
      appendLocalHubLog(this.#opts.dataDir, 'kb-inspector', `spawn error: ${err.message}`)
    })
    proc.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8')
      if (/error|fail|exception/i.test(s)) appendLocalHubLog(this.#opts.dataDir, 'kb-inspector', s)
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

  async stopInspector(): Promise<void> {
    const inspector = this.#inspectorProc
    this.#inspectorProc = null
    this.#inspectorPort = null
    await stopChild(inspector, 2500)
  }
}
