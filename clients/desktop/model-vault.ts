// Encrypted OS-keychain model provider & tier archive (Wave 4 / P0 hardened in Wave 5).
// Stores model endpoints, tier routing (including api / price / thinking_budget / daily_alert), and referenced
// API keys encrypted via Electron safeStorage (macOS Keychain / Windows DPAPI / Linux keyring) into
// `<userData>/model-vault.enc` (0600).
// Security invariants:
//   - Refuses plaintext fallback (`!canHoldKeys(backend)`).
//   - NEVER returns raw API keys to the renderer (no reveal IPC).
//   - Restore runs strictly inside Electron main process via `restoreToLocalHub()`, writing 0600 files atomically.
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  ModelTierPrice,
  SavedModelProfileSummary,
  SaveModelProfileReq,
} from '../shared/src/bridge.ts'
import { BackendRefused, canHoldKeys, type SafeStorageLike } from './keys.ts'

export const DEFAULT_PROFILE_ID = 'default'
const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/

export type CryptoBox = {
  encryptString(plain: string): Promise<Buffer>
  decryptString(buf: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>
}

export type StoredEndpoint = {
  name: string
  base_url: string
  auth: 'bearer' | 'x-api-key'
  key_ref: string
  api?: 'anthropic' | 'openai'
}

export type StoredTier = {
  endpoint: string
  model: string
  price?: ModelTierPrice
  thinking_budget?: number
  daily_alert?: number
}

type StoredProfile = {
  id: string
  label: string
  savedAt: number
  endpoints: StoredEndpoint[]
  tiers: Record<string, StoredTier>
  secrets: Record<string, string>
}

type VaultFileV1 = {
  version: 1
  profiles: StoredProfile[]
}

function isSafeStorage(x: CryptoBox | SafeStorageLike): x is SafeStorageLike {
  return 'encryptStringAsync' in x && typeof x.encryptStringAsync === 'function'
}

export function cryptoBoxFromSafeStorage(store: SafeStorageLike): CryptoBox {
  return {
    encryptString: (plain) => store.encryptStringAsync(plain),
    decryptString: (buf) => store.decryptStringAsync(buf),
  }
}

/** Strip YAML `#` comments outside single/double quotes and unquote a YAML scalar. */
function parseYamlScalar(raw: string): string {
  let inSingle = false
  let inDouble = false
  let end = raw.length
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
    } else if (ch === '"' && !inSingle && raw[i - 1] !== '\\') {
      inDouble = !inDouble
    } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(raw[i - 1]!))) {
      end = i
      break
    }
  }
  const s = raw.slice(0, end).trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s) as string } catch { return s.slice(1, -1) }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'")
  }
  return s
}

/** Split a YAML inline flow mapping `{ a: 1, b: "x, y" }` into key/value pairs (handles nested `{ ... }` values). */
function parseFlowMap(raw: string): Record<string, string> {
  const inner = raw.trim().replace(/^\{/, '').replace(/\}$/, '').trim()
  if (!inner) return {}
  const parts: string[] = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  let depth = 0
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') inDouble = !inDouble
    else if (!inSingle && !inDouble) {
      if (ch === '{' || ch === '[') depth++
      else if (ch === '}' || ch === ']') depth = Math.max(0, depth - 1)
    }
    if (ch === ',' && !inSingle && !inDouble && depth === 0) {
      parts.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur)
  const out: Record<string, string> = {}
  for (const part of parts) {
    const idx = part.indexOf(':')
    if (idx <= 0) continue
    const k = parseYamlScalar(part.slice(0, idx))
    const rawVal = part.slice(idx + 1).trim()
    const v = rawVal.startsWith('{') && rawVal.endsWith('}') ? rawVal : parseYamlScalar(rawVal)
    if (k) out[k] = v
  }
  return out
}

function parseOptionalNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim())
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function sanitizePrice(raw: unknown): ModelTierPrice | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const out: ModelTierPrice = {}
  const input = parseOptionalNumber(r.input)
  const output = parseOptionalNumber(r.output)
  const cacheRead = parseOptionalNumber(r.cache_read)
  const cacheWrite = parseOptionalNumber(r.cache_write)
  if (input !== undefined && input >= 0) out.input = input
  if (output !== undefined && output >= 0) out.output = output
  if (cacheRead !== undefined && cacheRead >= 0) out.cache_read = cacheRead
  if (cacheWrite !== undefined && cacheWrite >= 0) out.cache_write = cacheWrite
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Parse `endpoints:` and `tiers:` blocks from a Hub `models.yaml` file (zero external YAML deps),
 * faithfully preserving `api`, `price` (block or flow), `thinking_budget`, and `daily_alert`.
 */
export function parseModelsYaml(text: string): {
  endpoints: StoredEndpoint[]
  tiers: Record<string, StoredTier>
} {
  const endpointMaps: Record<string, Record<string, string>> = {}
  const tierMaps: Record<string, { fields: Record<string, string>; price: Record<string, string> }> = {}

  let section: 'endpoints' | 'tiers' | null = null
  let itemKey: string | null = null
  let itemIndent = -1
  let propIndent = -1
  let nestedProp: string | null = null

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length

    if (indent === 0) {
      const m = /^([^:\s][^:]*?)\s*:\s*(.*)$/.exec(trimmed)
      const topKey = m ? parseYamlScalar(m[1]!) : ''
      section = topKey === 'endpoints' || topKey === 'tiers' ? topKey : null
      itemKey = null
      itemIndent = -1
      propIndent = -1
      nestedProp = null
      continue
    }
    if (!section) continue

    const colonIdx = trimmed.indexOf(':')
    if (colonIdx <= 0) continue
    const key = parseYamlScalar(trimmed.slice(0, colonIdx))
    const rest = trimmed.slice(colonIdx + 1).trim()
    if (!key) continue

    if (itemKey === null || indent <= itemIndent) {
      itemKey = key
      itemIndent = indent
      propIndent = -1
      nestedProp = null
      if (section === 'endpoints') {
        endpointMaps[itemKey] ??= {}
        if (rest.startsWith('{') && rest.endsWith('}')) {
          Object.assign(endpointMaps[itemKey]!, parseFlowMap(rest))
        }
      } else {
        tierMaps[itemKey] ??= { fields: {}, price: {} }
        if (rest.startsWith('{') && rest.endsWith('}')) {
          const flow = parseFlowMap(rest)
          for (const [fk, fv] of Object.entries(flow)) {
            if (fk === 'price' && fv.startsWith('{') && fv.endsWith('}')) {
              Object.assign(tierMaps[itemKey]!.price, parseFlowMap(fv))
            } else {
              tierMaps[itemKey]!.fields[fk] = fv
            }
          }
        }
      }
      continue
    }

    if (propIndent === -1) propIndent = indent
    if (indent === propIndent) {
      nestedProp = null
      if (section === 'endpoints') {
        if (!rest) {
          nestedProp = key
        } else {
          endpointMaps[itemKey]![key] = parseYamlScalar(rest)
        }
      } else {
        if (key === 'price') {
          if (rest.startsWith('{') && rest.endsWith('}')) {
            Object.assign(tierMaps[itemKey]!.price, parseFlowMap(rest))
          } else {
            nestedProp = 'price'
          }
        } else if (!rest) {
          nestedProp = key
        } else {
          tierMaps[itemKey]!.fields[key] = parseYamlScalar(rest)
        }
      }
      continue
    }

    if (indent > propIndent && section === 'tiers' && nestedProp === 'price') {
      tierMaps[itemKey]!.price[key] = parseYamlScalar(rest)
    }
  }

  const endpoints: StoredEndpoint[] = []
  for (const [name, fields] of Object.entries(endpointMaps)) {
    const base_url = (fields.base_url ?? '').trim()
    const key_ref = (fields.key_ref ?? '').trim()
    const auth = fields.auth === 'x-api-key' ? 'x-api-key' : fields.auth === 'bearer' ? 'bearer' : null
    if (!name || !base_url || !key_ref || !auth) continue
    const api = fields.api === 'openai' ? 'openai' : fields.api === 'anthropic' ? 'anthropic' : undefined
    endpoints.push({ name, base_url, auth, key_ref, ...(api ? { api } : {}) })
  }

  const tiers: Record<string, StoredTier> = {}
  for (const [tierName, entry] of Object.entries(tierMaps)) {
    const endpoint = (entry.fields.endpoint ?? '').trim()
    const model = (entry.fields.model ?? '').trim()
    if (!tierName || !endpoint || !model) continue
    const price = sanitizePrice(entry.price)
    const thinkingBudget = parseOptionalNumber(entry.fields.thinking_budget)
    const dailyAlert = parseOptionalNumber(entry.fields.daily_alert)
    tiers[tierName] = {
      endpoint,
      model,
      ...(price ? { price } : {}),
      ...(thinkingBudget !== undefined ? { thinking_budget: thinkingBudget } : {}),
      ...(dailyAlert !== undefined ? { daily_alert: dailyAlert } : {}),
    }
  }

  return { endpoints, tiers }
}

/** Extract top-level YAML sections other than `endpoints` and `tiers` (such as `budgets` / `import`) verbatim. */
function extractNonModelSections(existingYaml: string | null): string {
  if (!existingYaml || !existingYaml.trim()) return ''
  const lines = existingYaml.split(/\r?\n/)
  const kept: string[] = []
  let skipping = false
  for (const line of lines) {
    const trimmed = line.trim()
    const indent = line.length - line.trimStart().length
    if (indent === 0 && trimmed && !trimmed.startsWith('#')) {
      const m = /^([^:\s][^:]*?)\s*:/.exec(trimmed)
      const topKey = m ? parseYamlScalar(m[1]!) : ''
      skipping = topKey === 'endpoints' || topKey === 'tiers'
    }
    if (!skipping) kept.push(line)
  }
  const text = kept.join('\n').trim()
  return text ? `${text}\n` : ''
}

function yamlStr(value: string): string {
  return JSON.stringify(value)
}

function yamlKey(key: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(key) ? key : JSON.stringify(key)
}

/** Serialize endpoints and tiers into valid Hub `models.yaml`, preserving `api`, `price`, `thinking_budget`, and extra sections. */
export function serializeModelsYaml(
  endpoints: StoredEndpoint[],
  tiers: Record<string, StoredTier>,
  existingYaml: string | null = null,
): string {
  const lines: string[] = ['endpoints:']
  for (const ep of endpoints) {
    lines.push(`  ${yamlKey(ep.name)}:`)
    lines.push(`    base_url: ${yamlStr(ep.base_url)}`)
    lines.push(`    auth: ${ep.auth}`)
    lines.push(`    key_ref: ${ep.key_ref}`)
    if (ep.api) lines.push(`    api: ${ep.api}`)
  }

  // Ensure Hub's required tiers (chat, work, light) exist whenever chat is present
  const effectiveTiers: Record<string, StoredTier> = { ...tiers }
  const fallbackTier = effectiveTiers.chat ?? Object.values(effectiveTiers)[0]
  if (fallbackTier) {
    for (const reqTier of ['chat', 'work', 'light']) {
      if (!effectiveTiers[reqTier]) effectiveTiers[reqTier] = { ...fallbackTier }
    }
  }

  lines.push('tiers:')
  const orderedNames = [
    ...['chat', 'work', 'light', 'expert', 'bulk'].filter((t) => t in effectiveTiers),
    ...Object.keys(effectiveTiers).filter((t) => !['chat', 'work', 'light', 'expert', 'bulk'].includes(t)),
  ]
  for (const name of orderedNames) {
    const t = effectiveTiers[name]!
    lines.push(`  ${yamlKey(name)}:`)
    lines.push(`    endpoint: ${yamlStr(t.endpoint)}`)
    lines.push(`    model: ${yamlStr(t.model)}`)
    if (t.thinking_budget !== undefined) lines.push(`    thinking_budget: ${t.thinking_budget}`)
    if (t.daily_alert !== undefined) lines.push(`    daily_alert: ${t.daily_alert}`)
    if (t.price && Object.keys(t.price).length > 0) {
      lines.push('    price:')
      if (t.price.input !== undefined) lines.push(`      input: ${t.price.input}`)
      if (t.price.output !== undefined) lines.push(`      output: ${t.price.output}`)
      if (t.price.cache_read !== undefined) lines.push(`      cache_read: ${t.price.cache_read}`)
      if (t.price.cache_write !== undefined) lines.push(`      cache_write: ${t.price.cache_write}`)
    }
  }

  const extra = extractNonModelSections(existingYaml)
  return `${lines.join('\n')}\n${extra}`
}

/** Parse `secrets.env` lines (`KEY=VALUE` / `export KEY="VALUE"`), matching Hub's `parseEnv`. */
export function parseSecretsEnv(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let v = m[2]!
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    if (v) out.set(m[1]!, v)
  }
  return out
}

/** Atomically upsert named secrets into `0600 secrets.env`, preserving RELAY_TOKEN and all unrelated lines. */
async function upsertSecretsEnvFile(secretsFile: string, updates: Array<{ name: string; value: string }>): Promise<void> {
  if (updates.length === 0) return
  await mkdir(path.dirname(secretsFile), { recursive: true, mode: 0o700 })
  const updateNames = new Set(updates.map((u) => u.name))
  let lines: string[] = []
  if (existsSync(secretsFile)) {
    const raw = await readFile(secretsFile, 'utf8')
    lines = raw.split(/\r?\n/).filter((l) => {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)
      return !m || !updateNames.has(m[1]!)
    })
    while (lines.length && lines[lines.length - 1] === '') lines.pop()
  }
  for (const { name, value } of updates) {
    if (!SECRET_NAME_RE.test(name) || !value) continue
    lines.push(`${name}="${value}"`)
  }
  const tmp = `${secretsFile}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, `${lines.join('\n')}\n`, { mode: 0o600 })
  if (process.platform !== 'win32') await chmod(tmp, 0o600)
  await rename(tmp, secretsFile)
}

function summarizeProfile(p: StoredProfile): SavedModelProfileSummary {
  return {
    id: p.id,
    label: p.label,
    savedAt: p.savedAt,
    endpoints: p.endpoints.map((ep) => ({
      name: ep.name,
      base_url: ep.base_url,
      auth: ep.auth,
      key_ref: ep.key_ref,
      ...(ep.api ? { api: ep.api } : {}),
      has_secret: Boolean(p.secrets[ep.key_ref]),
    })),
    tiers: Object.fromEntries(
      Object.entries(p.tiers).map(([k, t]) => [
        k,
        {
          endpoint: t.endpoint,
          model: t.model,
          ...(t.price ? { price: { ...t.price } } : {}),
          ...(t.thinking_budget !== undefined ? { thinking_budget: t.thinking_budget } : {}),
        },
      ]),
    ),
  }
}

export class ModelVault {
  readonly #file: string
  readonly #box: CryptoBox
  readonly #backend: string

  constructor(file: string, box: CryptoBox | SafeStorageLike, backend: string) {
    this.#file = file
    this.#box = isSafeStorage(box) ? cryptoBoxFromSafeStorage(box) : box
    this.#backend = backend
  }

  get file(): string {
    return this.#file
  }

  async #readVault(): Promise<VaultFileV1> {
    if (!existsSync(this.#file)) return { version: 1, profiles: [] }
    if (!canHoldKeys(this.#backend)) throw new BackendRefused(this.#backend)
    const cipher = await readFile(this.#file)
    const { result, shouldReEncrypt } = await this.#box.decryptString(cipher)
    const parsed = JSON.parse(result) as Partial<VaultFileV1>
    const profiles = Array.isArray(parsed?.profiles)
      ? parsed.profiles.filter((p): p is StoredProfile => Boolean(p && typeof p.id === 'string' && Array.isArray(p.endpoints)))
      : []
    const vault: VaultFileV1 = { version: 1, profiles }
    if (shouldReEncrypt) await this.#writeVault(vault)
    return vault
  }

  async #writeVault(vault: VaultFileV1): Promise<void> {
    if (!canHoldKeys(this.#backend)) throw new BackendRefused(this.#backend)
    await mkdir(path.dirname(this.#file), { recursive: true, mode: 0o700 })
    const cipher = await this.#box.encryptString(JSON.stringify(vault))
    const tmp = `${this.#file}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, cipher, { mode: 0o600 })
    if (process.platform !== 'win32') await chmod(tmp, 0o600)
    await rename(tmp, this.#file)
  }

  /** Return masked profile summaries only (never exposes raw API keys). */
  async list(): Promise<SavedModelProfileSummary[]> {
    if (!canHoldKeys(this.#backend) || !existsSync(this.#file)) return []
    try {
      const vault = await this.#readVault()
      return vault.profiles
        .slice()
        .sort((a, b) => b.savedAt - a.savedAt)
        .map(summarizeProfile)
    } catch {
      return []
    }
  }

  /**
   * Save/update the default encrypted model profile.
   * Empty `api_key` preserves existing stored secret for that `key_ref`; omitted `api`/`price`/`thinking_budget`
   * preserves existing metadata for matching endpoint/tier entries.
   */
  async save(
    req: SaveModelProfileReq,
  ): Promise<{ ok: true; summary: SavedModelProfileSummary } | { ok: false; error: string }> {
    if (!canHoldKeys(this.#backend)) return { ok: false, error: new BackendRefused(this.#backend).message }

    const rawEndpoints = Array.isArray(req?.endpoints) ? req.endpoints : []
    const incomingEndpoints: StoredEndpoint[] = []
    const incomingSecrets = new Map<string, string>()

    for (const ep of rawEndpoints) {
      const name = String(ep?.name ?? '').trim()
      const base_url = String(ep?.base_url ?? '').trim()
      const key_ref = String(ep?.key_ref ?? '').trim()
      const auth: 'bearer' | 'x-api-key' = ep?.auth === 'x-api-key' ? 'x-api-key' : 'bearer'
      const api = ep?.api === 'openai' ? 'openai' : ep?.api === 'anthropic' ? 'anthropic' : undefined
      if (!name || !base_url || !key_ref) continue
      incomingEndpoints.push({ name, base_url, auth, key_ref, ...(api ? { api } : {}) })
      const apiKey = typeof ep?.api_key === 'string' ? ep.api_key.trim() : ''
      if (apiKey) incomingSecrets.set(key_ref, apiKey)
    }

    if (incomingEndpoints.length === 0) {
      return { ok: false, error: '至少需要一个有效的模型接入点才能保存到本机档案库' }
    }

    try {
      let vault: VaultFileV1
      try {
        vault = await this.#readVault()
      } catch {
        vault = { version: 1, profiles: [] }
      }

      const existing = vault.profiles.find((p) => p.id === DEFAULT_PROFILE_ID)
      const prevEndpointsByName = new Map((existing?.endpoints ?? []).map((e) => [e.name, e]))
      const endpoints: StoredEndpoint[] = incomingEndpoints.map((ep) => {
        const prev = prevEndpointsByName.get(ep.name)
        const api = ep.api ?? prev?.api
        return { ...ep, ...(api ? { api } : {}) }
      })

      const tiers: Record<string, StoredTier> = {}
      if (req?.tiers && typeof req.tiers === 'object') {
        for (const [tier, cfg] of Object.entries(req.tiers)) {
          const t = String(tier).trim()
          const endpoint = String(cfg?.endpoint ?? '').trim()
          const model = String(cfg?.model ?? '').trim()
          if (!t || !endpoint || !model) continue
          const prevTier = existing?.tiers?.[t]
          const sameTarget = prevTier && prevTier.endpoint === endpoint && prevTier.model === model
          const price = sanitizePrice(cfg?.price) ?? (sameTarget ? prevTier?.price : undefined)
          const thinkingBudget =
            parseOptionalNumber(cfg?.thinking_budget) ?? (sameTarget ? prevTier?.thinking_budget : undefined)
          const dailyAlert = sameTarget ? prevTier?.daily_alert : undefined
          tiers[t] = {
            endpoint,
            model,
            ...(price ? { price } : {}),
            ...(thinkingBudget !== undefined ? { thinking_budget: thinkingBudget } : {}),
            ...(dailyAlert !== undefined ? { daily_alert: dailyAlert } : {}),
          }
        }
      }

      const prevSecrets: Record<string, string> = {}
      for (const p of vault.profiles) {
        if (p.secrets && typeof p.secrets === 'object') {
          Object.assign(prevSecrets, p.secrets)
        }
      }
      if (existing?.secrets) Object.assign(prevSecrets, existing.secrets)

      const nextSecrets: Record<string, string> = {}
      for (const ep of endpoints) {
        const fresh = incomingSecrets.get(ep.key_ref)
        if (fresh) {
          nextSecrets[ep.key_ref] = fresh
        } else if (prevSecrets[ep.key_ref]) {
          nextSecrets[ep.key_ref] = prevSecrets[ep.key_ref]!
        }
      }

      const labelRaw = typeof req?.label === 'string' ? req.label.trim() : ''
      const label = labelRaw || endpoints.map((e) => e.name).join(' + ')
      const profile: StoredProfile = {
        id: DEFAULT_PROFILE_ID,
        label,
        savedAt: Date.now(),
        endpoints,
        tiers,
        secrets: nextSecrets,
      }

      const rest = vault.profiles.filter((p) => p.id !== DEFAULT_PROFILE_ID)
      await this.#writeVault({ version: 1, profiles: [profile, ...rest] })
      return { ok: true, summary: summarizeProfile(profile) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '加密保存模型档案失败' }
    }
  }

  /**
   * Main-process-only restore directly into `<localHubDir>/secrets.env` (0600) and `<localHubDir>/config/models.yaml` (0600).
   * Plaintext API keys NEVER cross IPC or leave the main process.
   */
  async restoreToLocalHub(
    id: string,
    localHubDir: string,
  ): Promise<{ ok: true; endpointsCount: number } | { ok: false; error: string }> {
    if (!canHoldKeys(this.#backend)) return { ok: false, error: new BackendRefused(this.#backend).message }
    try {
      const vault = await this.#readVault()
      const targetId = String(id ?? '').trim() || DEFAULT_PROFILE_ID
      const profile = vault.profiles.find((p) => p.id === targetId)
      if (!profile) return { ok: false, error: '未找到对应的模型档案' }
      if (profile.endpoints.length === 0) return { ok: false, error: '该模型档案不含有效接入点' }

      const seenRefs = new Set<string>()
      const secretUpdates: Array<{ name: string; value: string }> = []
      for (const ep of profile.endpoints) {
        if (seenRefs.has(ep.key_ref)) continue
        seenRefs.add(ep.key_ref)
        const val = profile.secrets[ep.key_ref]
        if (val && SECRET_NAME_RE.test(ep.key_ref)) {
          secretUpdates.push({ name: ep.key_ref, value: val })
        }
      }

      const configDir = path.join(localHubDir, 'config')
      await mkdir(configDir, { recursive: true, mode: 0o700 })

      // 1) Atomically upsert secrets into 0600 secrets.env (preserving RELAY_TOKEN & unrelated secrets)
      await upsertSecretsEnvFile(path.join(localHubDir, 'secrets.env'), secretUpdates)

      // 2) Atomically write lossless 0600 config/models.yaml (preserving api / price / thinking_budget / budgets)
      const modelsPath = path.join(configDir, 'models.yaml')
      const existingYaml = existsSync(modelsPath) ? await readFile(modelsPath, 'utf8') : null
      const nextYaml = serializeModelsYaml(profile.endpoints, profile.tiers, existingYaml)
      const tmp = `${modelsPath}.${process.pid}.${Date.now()}.tmp`
      await writeFile(tmp, nextYaml, { mode: 0o600 })
      if (process.platform !== 'win32') await chmod(tmp, 0o600)
      await rename(tmp, modelsPath)

      return { ok: true, endpointsCount: profile.endpoints.length }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '恢复模型档案到本机主节点失败' }
    }
  }

  /** Delete a saved profile (and remove `model-vault.enc` when empty). */
  async remove(id: string): Promise<{ ok: true }> {
    if (!canHoldKeys(this.#backend) || !existsSync(this.#file)) return { ok: true }
    try {
      const vault = await this.#readVault()
      const targetId = String(id ?? '').trim() || DEFAULT_PROFILE_ID
      const remaining = vault.profiles.filter((p) => p.id !== targetId)
      if (remaining.length === 0) {
        await rm(this.#file, { force: true })
      } else {
        await this.#writeVault({ version: 1, profiles: remaining })
      }
    } catch {
      await rm(this.#file, { force: true }).catch(() => {})
    }
    return { ok: true }
  }

  /**
   * Silent one-time read-only snapshot from an existing `local-hub` directory when `model-vault.enc` does not exist yet.
   * Preserves `api`, `price`, `thinking_budget`, and `daily_alert`. Never modifies `local-hub` and never logs secrets.
   */
  async seedFromLocalHub(localHubDir: string): Promise<boolean> {
    if (!canHoldKeys(this.#backend) || existsSync(this.#file)) return false
    const modelsFile = path.join(localHubDir, 'config', 'models.yaml')
    const secretsFile = path.join(localHubDir, 'secrets.env')
    if (!existsSync(modelsFile)) return false

    try {
      const modelsYaml = await readFile(modelsFile, 'utf8')
      const { endpoints, tiers } = parseModelsYaml(modelsYaml)
      if (endpoints.length === 0) return false

      const secretMap = existsSync(secretsFile)
        ? parseSecretsEnv(await readFile(secretsFile, 'utf8'))
        : new Map<string, string>()

      let matchedSecrets = 0
      const secrets: Record<string, string> = {}
      for (const ep of endpoints) {
        const val = secretMap.get(ep.key_ref)
        if (val) {
          secrets[ep.key_ref] = val
          matchedSecrets++
        }
      }
      if (matchedSecrets === 0) return false

      const profile: StoredProfile = {
        id: DEFAULT_PROFILE_ID,
        label: endpoints.map((e) => e.name).join(' + '),
        savedAt: Date.now(),
        endpoints,
        tiers,
        secrets,
      }
      await this.#writeVault({ version: 1, profiles: [profile] })
      return true
    } catch {
      return false
    }
  }
}
