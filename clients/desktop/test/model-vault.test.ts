// Encrypted OS-keychain model provider & tier archive tests (clients/desktop/model-vault.ts, Wave 5 P0 hardened). Fictional data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_PROFILE_ID,
  ModelVault,
  parseModelsYaml,
  serializeModelsYaml,
  type CryptoBox,
} from '../model-vault.ts'

/** In-memory AES-256-GCM CryptoBox test double so ciphertext on disk is genuinely encrypted (zero plaintext). */
function mockCryptoBox(): CryptoBox {
  const key = randomBytes(32)
  return {
    async encryptString(plain: string): Promise<Buffer> {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return Buffer.concat([iv, tag, enc])
    },
    async decryptString(buf: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> {
      const iv = buf.subarray(0, 12)
      const tag = buf.subarray(12, 28)
      const enc = buf.subarray(28)
      const dec = createDecipheriv('aes-256-gcm', key, iv)
      dec.setAuthTag(tag)
      const result = Buffer.concat([dec.update(enc), dec.final()]).toString('utf8')
      return { result, shouldReEncrypt: false }
    },
  }
}

test('ModelVault encrypts at 0600 without plaintext, never exposes revealForRestore, preserves api/price/secret, restores atomically to local-hub', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ut-mv-'))
  try {
    const file = path.join(root, 'model-vault.enc')
    const vault = new ModelVault(file, mockCryptoBox(), 'keychain')
    const secretVal = 'demo-fictional-provider-token-alpha-9001'

    // P0 invariant: no plaintext reveal API exists on ModelVault
    assert.equal('revealForRestore' in vault, false)
    assert.deepEqual(await vault.list(), [])

    const saved = await vault.save({
      endpoints: [
        {
          name: 'anthropic',
          base_url: 'https://api.example.invalid/anthropic',
          auth: 'x-api-key',
          key_ref: 'ANTHROPIC_API_KEY',
          api: 'anthropic',
          api_key: secretVal,
        },
      ],
      tiers: {
        chat: {
          endpoint: 'anthropic',
          model: 'claude-sonnet-4-5',
          price: { input: 3, output: 15, cache_read: 0.3 },
          thinking_budget: 4096,
        },
        light: { endpoint: 'anthropic', model: 'claude-haiku-4-5', price: { input: 0.8, output: 4 } },
      },
    })
    assert.equal(saved.ok, true)
    assert.equal(saved.summary.id, DEFAULT_PROFILE_ID)
    assert.equal(saved.summary.endpoints[0]?.has_secret, true)
    assert.equal(saved.summary.endpoints[0]?.api, 'anthropic')
    assert.deepEqual(saved.summary.tiers.chat?.price, { input: 3, output: 15, cache_read: 0.3 })
    assert.equal(saved.summary.tiers.chat?.thinking_budget, 4096)

    // File must be 0600 and contain zero plaintext secret or URL
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const rawDisk = readFileSync(file).toString('utf8')
    assert.equal(rawDisk.includes(secretVal), false)
    assert.equal(rawDisk.includes('api.example.invalid'), false)

    // list() returns masked summary only (no api_key / secrets)
    const listed = await vault.list()
    assert.equal(listed.length, 1)
    assert.equal(JSON.stringify(listed).includes(secretVal), false)
    assert.equal(listed[0]?.endpoints[0]?.has_secret, true)

    // Updating without re-entering api_key, api, or price preserves existing encrypted secret & metadata
    const updated = await vault.save({
      label: 'My Models',
      endpoints: [
        {
          name: 'anthropic',
          base_url: 'https://api.example.invalid/anthropic',
          auth: 'x-api-key',
          key_ref: 'ANTHROPIC_API_KEY',
        },
      ],
      tiers: {
        chat: { endpoint: 'anthropic', model: 'claude-sonnet-4-5' },
        work: { endpoint: 'anthropic', model: 'claude-sonnet-4-5' },
        light: { endpoint: 'anthropic', model: 'claude-haiku-4-5' },
      },
    })
    assert.equal(updated.ok, true)
    assert.equal(updated.summary.label, 'My Models')
    assert.equal(updated.summary.endpoints[0]?.has_secret, true)
    assert.equal(updated.summary.endpoints[0]?.api, 'anthropic')
    assert.deepEqual(updated.summary.tiers.chat?.price, { input: 3, output: 15, cache_read: 0.3 })
    assert.equal(updated.summary.tiers.chat?.thinking_budget, 4096)
    assert.equal((await vault.list()).length, 1, 'default slot updates in place without duplicates')

    // restoreToLocalHub writes 0600 secrets.env (preserving RELAY_TOKEN) and lossless 0600 models.yaml without returning secrets
    const targetHub = path.join(root, 'target-hub')
    mkdirSync(path.join(targetHub, 'config'), { recursive: true })
    writeFileSync(path.join(targetHub, 'secrets.env'), 'RELAY_TOKEN="keep-relay-token-001"\nOTHER_SECRET="keep-other"\n', { mode: 0o600 })
    writeFileSync(path.join(targetHub, 'config', 'models.yaml'), 'budgets:\n  daily_cost: 8\n', { mode: 0o600 })

    const restored = await vault.restoreToLocalHub(DEFAULT_PROFILE_ID, targetHub)
    assert.deepEqual(restored, { ok: true, endpointsCount: 1 })
    assert.equal(JSON.stringify(restored).includes(secretVal), false)

    const secretsFile = path.join(targetHub, 'secrets.env')
    const modelsFile = path.join(targetHub, 'config', 'models.yaml')
    assert.equal(statSync(secretsFile).mode & 0o777, 0o600)
    assert.equal(statSync(modelsFile).mode & 0o777, 0o600)
    const secretsText = readFileSync(secretsFile, 'utf8')
    assert.match(secretsText, /^RELAY_TOKEN="keep-relay-token-001"$/m)
    assert.match(secretsText, /^OTHER_SECRET="keep-other"$/m)
    assert.match(secretsText, new RegExp(`^ANTHROPIC_API_KEY="${secretVal}"$`, 'm'))

    const restoredYaml = readFileSync(modelsFile, 'utf8')
    assert.match(restoredYaml, /budgets:\n  daily_cost: 8/)
    const reparsed = parseModelsYaml(restoredYaml)
    assert.equal(reparsed.endpoints[0]?.api, 'anthropic')
    assert.deepEqual(reparsed.tiers.chat?.price, { input: 3, output: 15, cache_read: 0.3 })
    assert.equal(reparsed.tiers.chat?.thinking_budget, 4096)

    // remove deletes the profile and cleans up model-vault.enc
    const rmRes = await vault.remove(DEFAULT_PROFILE_ID)
    assert.equal(rmRes.ok, true)
    assert.equal(existsSync(file), false)
    assert.deepEqual(await vault.list(), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ModelVault refuses plaintext backend (basic_text / unavailable) and writes nothing', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ut-mv-refuse-'))
  try {
    const file = path.join(root, 'model-vault.enc')
    const vault = new ModelVault(file, mockCryptoBox(), 'basic_text')
    const res = await vault.save({
      endpoints: [
        { name: 'ep', base_url: 'https://api.example.invalid', auth: 'bearer', key_ref: 'DEMO_KEY', api_key: 'demo-val-123' },
      ],
      tiers: {},
    })
    assert.equal(res.ok, false)
    assert.equal(existsSync(file), false)
    assert.deepEqual(await vault.list(), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('seedFromLocalHub snapshots models.yaml (including api/price/thinking_budget) + secrets.env read-only once and round-trips cleanly', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ut-mv-seed-'))
  try {
    const localHub = path.join(root, 'local-hub')
    mkdirSync(path.join(localHub, 'config'), { recursive: true })
    const modelsText = [
      '# Local hub models',
      'endpoints:',
      '  relay-gw:',
      '    base_url: "https://gw.example.invalid/v1" # inline comment',
      '    auth: bearer',
      '    api: openai',
      '    key_ref: GATEWAY_API_KEY',
      '    headers:',
      '      auth: should-not-override',
      '  claude-direct: { base_url: "https://claude.example.invalid", auth: x-api-key, api: anthropic, key_ref: CLAUDE_API_KEY }',
      'tiers:',
      '  chat:',
      '    endpoint: relay-gw',
      '    model: "model-alpha/v1"',
      '    thinking_budget: 2048',
      '    price:',
      '      input: 1.5',
      '      output: 6',
      '  light: { endpoint: claude-direct, model: model-lite, price: { input: 0.4, output: 2 } }',
      'budgets:',
      '  daily_cost: 5',
      '',
    ].join('\n')
    const secretsText = 'RELAY_TOKEN="ignored-relay-token"\nGATEWAY_API_KEY="demo-gw-secret-01"\nexport CLAUDE_API_KEY=\'demo-cl-secret-02\'\n'
    const modelsFile = path.join(localHub, 'config', 'models.yaml')
    const secretsFile = path.join(localHub, 'secrets.env')
    writeFileSync(modelsFile, modelsText, { mode: 0o600 })
    writeFileSync(secretsFile, secretsText, { mode: 0o600 })

    // Verify parseModelsYaml + serializeModelsYaml preserve api, price (block & flow), and thinking_budget
    const parsed = parseModelsYaml(modelsText)
    assert.equal(parsed.endpoints.length, 2)
    assert.deepEqual(parsed.endpoints[0], {
      name: 'relay-gw',
      base_url: 'https://gw.example.invalid/v1',
      auth: 'bearer',
      api: 'openai',
      key_ref: 'GATEWAY_API_KEY',
    })
    assert.deepEqual(parsed.endpoints[1], {
      name: 'claude-direct',
      base_url: 'https://claude.example.invalid',
      auth: 'x-api-key',
      api: 'anthropic',
      key_ref: 'CLAUDE_API_KEY',
    })
    assert.deepEqual(parsed.tiers.chat, {
      endpoint: 'relay-gw',
      model: 'model-alpha/v1',
      thinking_budget: 2048,
      price: { input: 1.5, output: 6 },
    })
    assert.deepEqual(parsed.tiers.light, {
      endpoint: 'claude-direct',
      model: 'model-lite',
      price: { input: 0.4, output: 2 },
    })

    const roundTrip = parseModelsYaml(serializeModelsYaml(parsed.endpoints, parsed.tiers, modelsText))
    assert.deepEqual(roundTrip.endpoints, parsed.endpoints)
    assert.deepEqual(roundTrip.tiers.chat, parsed.tiers.chat)
    assert.deepEqual(roundTrip.tiers.light, parsed.tiers.light)
    assert.ok(roundTrip.tiers.work, 'missing required work tier auto-filled from chat')

    const file = path.join(root, 'model-vault.enc')
    const vault = new ModelVault(file, mockCryptoBox(), 'keychain')

    assert.equal(await vault.seedFromLocalHub(localHub), true)
    // local-hub files are untouched
    assert.equal(readFileSync(modelsFile, 'utf8'), modelsText)
    assert.equal(readFileSync(secretsFile, 'utf8'), secretsText)

    // Restore into a brand-new local-hub and verify both keys + api/price survive intact
    const restoredHub = path.join(root, 'restored-hub')
    const r = await vault.restoreToLocalHub(DEFAULT_PROFILE_ID, restoredHub)
    assert.deepEqual(r, { ok: true, endpointsCount: 2 })
    const restoredSecrets = readFileSync(path.join(restoredHub, 'secrets.env'), 'utf8')
    assert.match(restoredSecrets, /^GATEWAY_API_KEY="demo-gw-secret-01"$/m)
    assert.match(restoredSecrets, /^CLAUDE_API_KEY="demo-cl-secret-02"$/m)
    assert.doesNotMatch(restoredSecrets, /ignored-relay-token/)
    const restoredModels = parseModelsYaml(readFileSync(path.join(restoredHub, 'config', 'models.yaml'), 'utf8'))
    assert.equal(restoredModels.endpoints[0]?.api, 'openai')
    assert.deepEqual(restoredModels.tiers.chat?.price, { input: 1.5, output: 6 })

    // Second call is a no-op once model-vault.enc exists
    assert.equal(await vault.seedFromLocalHub(localHub), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
