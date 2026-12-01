// Encrypted OS-keychain model provider & tier archive (Wave 4).
// Stores model endpoints, tier routing, and referenced API keys encrypted via Electron safeStorage
// (macOS Keychain / Windows DPAPI / Linux keyring) into `<userData>/model-vault.enc` (0600).
// Refuses plaintext fallback (`!canHoldKeys(backend)`), never logs secrets, and returns masked summaries by default.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  RestorableModelPayload,
  SavedModelProfileSummary,
  SaveModelProfileReq,
} from '../app/src/bridge.ts'
import { BackendRefused, canHoldKeys, type SafeStorageLike } from './keys.ts'

export const DEFAULT_PROFILE_ID = 'default'
const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/

export type CryptoBox = {
  encryptString(plain: string): Promise<Buffer>
  decryptString(buf: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>
}

type StoredEndpoint = {
  name: string
  base_url: string
  auth: 'bearer' | 'x-api-key'
  key_ref: string
}

type StoredProfile = {
  id: string
  label: string
  savedAt: number
  endpoints: StoredEndpoint[]
  tiers: Record<string, { endpoint: string; model: string }>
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

/** Split a YAML inline flow mapping `{ a: 1, b: "x, y" }` into key/value pairs. */
function parseFlowMap(raw: string): Record<string, string> {
  const inner = raw.trim().replace(/^\{/, '').replace(/\}$/, '').trim()
  if (!inner) return {}
  const parts: string[] = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') inDouble = !inDouble
    if (ch === ',' && !inSingle && !inDouble) {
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
    const v = parseYamlScalar(part.slice(idx + 1))
    if (k) out[k] = v
  }
  return out
}

/** Parse top-level `endpoints:` and `tiers:` blocks from a Hub `models.yaml` file (zero external YAML deps). */
export function parseModelsYaml(text: string): {
  endpoints: StoredEndpoint[]
  tiers: Record<string, { endpoint: string; model: string }>
} {
  const sections: Record<'endpoints' | 'tiers', Record<string, Record<string, string>>> = {
    endpoints: {},
    tiers: {},
  }
  let section: 'endpoints' | 'tiers' | null = null
  let itemKey: string | null = null
  let itemIndent = -1
  let propIndent = -1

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
      sections[section][itemKey] ??= {}
      if (rest.startsWith('{') && rest.endsWith('}')) {
        Object.assign(sections[section][itemKey]!, parseFlowMap(rest))
      }
      continue
    }

    // Direct child property inside current endpoint / tier entry (ignore deeper nested sub-maps)
    if (propIndent === -1) propIndent = indent
    if (itemKey && indent === propIndent) {
      sections[section][itemKey]![key] = parseYamlScalar(rest)
    }
  }

  const endpoints: StoredEndpoint[] = []
  for (const [name, fields] of Object.entries(sections.endpoints)) {
    const base_url = (fields.base_url ?? '').trim()
    const key_ref = (fields.key_ref ?? '').trim()
    const auth = fields.auth === 'x-api-key' ? 'x-api-key' : fields.auth === 'bearer' ? 'bearer' : null
    if (!name || !base_url || !key_ref || !auth) continue
    endpoints.push({ name, base_url, auth, key_ref })
  }

  const tiers: Record<string, { endpoint: string; model: string }> = {}
  for (const [tierName, fields] of Object.entries(sections.tiers)) {
    const endpoint = (fields.endpoint ?? '').trim()
    const model = (fields.model ?? '').trim()
    if (!tierName || !endpoint || !model) continue
    tiers[tierName] = { endpoint, model }
  }

  return { endpoints, tiers }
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
      has_secret: Boolean(p.secrets[ep.key_ref]),
    })),
    tiers: { ...p.tiers },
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

  /** Save/update the default encrypted model profile; empty `api_key` preserves existing stored secret for that `key_ref`. */
  async save(
    req: SaveModelProfileReq,
  ): Promise<{ ok: true; summary: SavedModelProfileSummary } | { ok: false; error: string }> {
    if (!canHoldKeys(this.#backend)) return { ok: false, error: new BackendRefused(this.#backend).message }

    const rawEndpoints = Array.isArray(req?.endpoints) ? req.endpoints : []
    const endpoints: StoredEndpoint[] = []
    const incomingSecrets = new Map<string, string>()

    for (const ep of rawEndpoints) {
      const name = String(ep?.name ?? '').trim()
      const base_url = String(ep?.base_url ?? '').trim()
      const key_ref = String(ep?.key_ref ?? '').trim()
      const auth: 'bearer' | 'x-api-key' = ep?.auth === 'x-api-key' ? 'x-api-key' : 'bearer'
      if (!name || !base_url || !key_ref) continue
      endpoints.push({ name, base_url, auth, key_ref })
      const apiKey = typeof ep?.api_key === 'string' ? ep.api_key.trim() : ''
      if (apiKey) incomingSecrets.set(key_ref, apiKey)
    }

    if (endpoints.length === 0) {
      return { ok: false, error: '至少需要一个有效的模型接入点才能保存到本机档案库' }
    }

    const tiers: Record<string, { endpoint: string; model: string }> = {}
    if (req?.tiers && typeof req.tiers === 'object') {
      for (const [tier, cfg] of Object.entries(req.tiers)) {
        const t = String(tier).trim()
        const endpoint = String(cfg?.endpoint ?? '').trim()
        const model = String(cfg?.model ?? '').trim()
        if (t && endpoint && model) tiers[t] = { endpoint, model }
      }
    }

    try {
      let vault: VaultFileV1
      try {
        vault = await this.#readVault()
      } catch {
        vault = { version: 1, profiles: [] }
      }

      const existing = vault.profiles.find((p) => p.id === DEFAULT_PROFILE_ID)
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

  /** Decrypt and return endpoints, tiers, and secrets for an explicit user-triggered one-click restore. */
  async revealForRestore(
    id: string,
  ): Promise<{ ok: true; payload: RestorableModelPayload } | { ok: false; error: string }> {
    if (!canHoldKeys(this.#backend)) return { ok: false, error: new BackendRefused(this.#backend).message }
    try {
      const vault = await this.#readVault()
      const targetId = String(id ?? '').trim() || DEFAULT_PROFILE_ID
      const profile = vault.profiles.find((p) => p.id === targetId)
      if (!profile) return { ok: false, error: '未找到对应的模型档案' }

      const seenRefs = new Set<string>()
      const secrets: Array<{ name: string; value: string }> = []
      for (const ep of profile.endpoints) {
        if (seenRefs.has(ep.key_ref)) continue
        seenRefs.add(ep.key_ref)
        const val = profile.secrets[ep.key_ref]
        if (val && SECRET_NAME_RE.test(ep.key_ref)) {
          secrets.push({ name: ep.key_ref, value: val })
        }
      }

      return {
        ok: true,
        payload: {
          endpoints: profile.endpoints.map((ep) => ({ ...ep })),
          tiers: { ...profile.tiers },
          secrets,
        },
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '读取加密模型档案失败' }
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
   * Never modifies `local-hub` and never logs secret values.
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
      const reqEndpoints = endpoints.map((ep) => {
        const val = secretMap.get(ep.key_ref)
        if (val) matchedSecrets++
        return val ? { ...ep, api_key: val } : { ...ep }
      })
      if (matchedSecrets === 0) return false

      const res = await this.save({
        endpoints: reqEndpoints,
        tiers,
      })
      return res.ok
    } catch {
      return false
    }
  }
}
