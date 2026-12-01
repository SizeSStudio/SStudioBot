// Encrypted OS-keychain model provider & tier archive tests (clients/desktop/model-vault.ts, Wave 4). Fictional data.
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

test('ModelVault encrypts at 0600 without plaintext, masks list(), preserves secret on empty api_key, reveals and removes', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ut-mv-'))
  try {
    const file = path.join(root, 'model-vault.enc')
    const vault = new ModelVault(file, mockCryptoBox(), 'keychain')
    const secretVal = 'demo-fictional-provider-token-alpha-9001'

    assert.deepEqual(await vault.list(), [])

    const saved = await vault.save({
      endpoints: [
        {
          name: 'anthropic',
          base_url: 'https://api.example.invalid/anthropic',
          auth: 'x-api-key',
          key_ref: 'ANTHROPIC_API_KEY',
          api_key: secretVal,
        },
      ],
      tiers: {
        chat: { endpoint: 'anthropic', model: 'claude-sonnet-4-5' },
        light: { endpoint: 'anthropic', model: 'claude-haiku-4-5' },
      },
    })
    assert.equal(saved.ok, true)
    assert.equal(saved.summary.id, DEFAULT_PROFILE_ID)
    assert.equal(saved.summary.endpoints[0]?.has_secret, true)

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

    // Updating tiers without re-entering api_key preserves the previously encrypted secret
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
        chat: { endpoint: 'anthropic', model: 'claude-opus-4-1' },
        work: { endpoint: 'anthropic', model: 'claude-sonnet-4-5' },
      },
    })
    assert.equal(updated.ok, true)
    assert.equal(updated.summary.label, 'My Models')
    assert.equal(updated.summary.endpoints[0]?.has_secret, true)
    assert.equal((await vault.list()).length, 1, 'default slot updates in place without duplicates')

    // revealForRestore returns full endpoints, tiers, and preserved secret
    const revealed = await vault.revealForRestore(DEFAULT_PROFILE_ID)
    assert.equal(revealed.ok, true)
    assert.equal(revealed.payload.tiers.chat?.model, 'claude-opus-4-1')
    assert.deepEqual(revealed.payload.secrets, [{ name: 'ANTHROPIC_API_KEY', value: secretVal }])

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

test('seedFromLocalHub snapshots models.yaml + secrets.env read-only once and never overwrites existing vault', async () => {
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
      '    key_ref: GATEWAY_API_KEY',
      '    headers:',
      '      auth: should-not-override',
      '  claude-direct: { base_url: "https://claude.example.invalid", auth: x-api-key, key_ref: CLAUDE_API_KEY }',
      'tiers:',
      '  chat:',
      '    endpoint: relay-gw',
      '    model: "model-alpha/v1"',
      '  light: { endpoint: claude-direct, model: model-lite }',
      'budgets:',
      '  daily_cost: 5',
      '',
    ].join('\n')
    const secretsText = 'RELAY_TOKEN="ignored-relay-token"\nGATEWAY_API_KEY="demo-gw-secret-01"\nexport CLAUDE_API_KEY=\'demo-cl-secret-02\'\n'
    const modelsFile = path.join(localHub, 'config', 'models.yaml')
    const secretsFile = path.join(localHub, 'secrets.env')
    writeFileSync(modelsFile, modelsText, { mode: 0o600 })
    writeFileSync(secretsFile, secretsText, { mode: 0o600 })

    // Verify parseModelsYaml handles both block & flow maps and ignores deeper nested sub-maps
    const parsed = parseModelsYaml(modelsText)
    assert.equal(parsed.endpoints.length, 2)
    assert.deepEqual(parsed.endpoints[0], {
      name: 'relay-gw',
      base_url: 'https://gw.example.invalid/v1',
      auth: 'bearer',
      key_ref: 'GATEWAY_API_KEY',
    })
    assert.deepEqual(parsed.endpoints[1], {
      name: 'claude-direct',
      base_url: 'https://claude.example.invalid',
      auth: 'x-api-key',
      key_ref: 'CLAUDE_API_KEY',
    })
    assert.deepEqual(parsed.tiers, {
      chat: { endpoint: 'relay-gw', model: 'model-alpha/v1' },
      light: { endpoint: 'claude-direct', model: 'model-lite' },
    })

    const file = path.join(root, 'model-vault.enc')
    const vault = new ModelVault(file, mockCryptoBox(), 'keychain')

    assert.equal(await vault.seedFromLocalHub(localHub), true)
    // local-hub files are untouched
    assert.equal(readFileSync(modelsFile, 'utf8'), modelsText)
    assert.equal(readFileSync(secretsFile, 'utf8'), secretsText)

    const revealed = await vault.revealForRestore(DEFAULT_PROFILE_ID)
    assert.equal(revealed.ok, true)
    assert.equal(revealed.payload.endpoints.length, 2)
    assert.deepEqual(revealed.payload.secrets, [
      { name: 'GATEWAY_API_KEY', value: 'demo-gw-secret-01' },
      { name: 'CLAUDE_API_KEY', value: 'demo-cl-secret-02' },
    ])

    // Second call is a no-op once model-vault.enc exists
    assert.equal(await vault.seedFromLocalHub(localHub), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
