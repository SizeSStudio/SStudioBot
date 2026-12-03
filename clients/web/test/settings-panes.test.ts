// Unit & static contract tests for #151 compatible facade splits of ModelsPane & ConnectorsPane + MCP registry entry.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  summarizeMcpRegistry,
} from '../src/views/settings/connectors/helpers.ts'
import {
  buildModelVaultPayload,
  filterDiscoveredModels,
  formatBudgetVal,
  pickSmartInitialModels,
} from '../src/views/settings/models/helpers.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const FORBIDDEN_TERM = '\u4e3b\u4eba'

function collectModuleFiles(entryRel: string, dirRel: string): Array<{ name: string; src: string }> {
  const out: Array<{ name: string; src: string }> = [
    { name: entryRel, src: readFileSync(path.join(webRoot, entryRel), 'utf8') },
  ]
  const absDir = path.join(webRoot, dirRel)
  for (const ent of readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.isFile() && /\.(ts|tsx)$/.test(ent.name)) {
      const rel = path.join(dirRel, ent.name)
      out.push({ name: rel, src: readFileSync(path.join(webRoot, rel), 'utf8') })
    }
  }
  return out
}

describe('ModelsPane pure helpers (models/helpers.ts)', () => {
  it('formatBudgetVal formats null, primitives, arrays, and maps cleanly', () => {
    assert.equal(formatBudgetVal(undefined), '未设上限')
    assert.equal(formatBudgetVal(null), '未设上限')
    assert.equal(formatBudgetVal(12.5), '12.5')
    assert.equal(formatBudgetVal([1, 2]), '1, 2')
    assert.equal(formatBudgetVal({}), '默认')
    assert.equal(formatBudgetVal({ chat: 5, work: 10 }), 'chat: 5 · work: 10')
  })

  it('pickSmartInitialModels selects main and light models from upstream catalog without clobbering valid picks', () => {
    const models = [
      { id: 'vendor-base-v1' },
      { id: 'claude-sonnet-4-5' },
      { id: 'claude-haiku-4-5' },
    ]
    assert.deepEqual(pickSmartInitialModels(models, '', ''), {
      defaultModel: 'claude-sonnet-4-5',
      lightModel: 'claude-haiku-4-5',
    })
    assert.deepEqual(pickSmartInitialModels(models, 'claude-sonnet-4-5', 'vendor-base-v1'), {
      defaultModel: 'claude-sonnet-4-5',
      lightModel: 'vendor-base-v1',
    })
    assert.deepEqual(pickSmartInitialModels([], 'keep-a', 'keep-b'), {
      defaultModel: 'keep-a',
      lightModel: 'keep-b',
    })
  })

  it('filterDiscoveredModels filters by id and display name case-insensitively', () => {
    const list = [
      { id: 'gemini-2.5-pro', name: 'Gemini Pro' },
      { id: 'deepseek-chat', name: 'DeepSeek V3' },
    ]
    assert.equal(filterDiscoveredModels(list, '').length, 2)
    assert.deepEqual(filterDiscoveredModels(list, 'v3').map((m) => m.id), ['deepseek-chat'])
    assert.deepEqual(filterDiscoveredModels(list, 'PRO').map((m) => m.id), ['gemini-2.5-pro'])
  })

  it('buildModelVaultPayload returns null when no endpoints exist and attaches only the matching newly written secret', () => {
    assert.equal(buildModelVaultPayload({ endpoints: {}, tiers: {} }), null)
    const payload = buildModelVaultPayload(
      {
        endpoints: {
          main: { base_url: 'https://api.example.invalid', auth: 'x-api-key', key_ref: 'MAIN_API_KEY' },
          backup: { base_url: 'https://b.example.invalid', auth: 'bearer', key_ref: 'BACKUP_KEY' },
        },
        tiers: {
          chat: { endpoint: 'main', model: 'm-1', thinking_budget: 2048 },
          empty: { endpoint: '', model: '' },
        },
      },
      { keyRef: 'MAIN_API_KEY', apiKey: 'sk-test-fake' },
    )
    assert.ok(payload)
    assert.equal(payload.label, 'main · 1 档')
    assert.equal(payload.endpoints.length, 2)
    assert.equal(payload.endpoints[0]?.api_key, 'sk-test-fake')
    assert.equal(payload.endpoints[1]?.api_key, undefined)
    assert.deepEqual(payload.tiers, {
      chat: { endpoint: 'main', model: 'm-1', thinking_budget: 2048 },
    })
  })
})

describe('ConnectorsPane MCP registry summary (connectors/helpers.ts)', () => {
  it('returns safe defaults for empty or malformed mcp.yaml values', () => {
    const empty = summarizeMcpRegistry(null)
    assert.equal(empty.injectUntread, true)
    assert.equal(empty.conflictPolicy, 'untread')
    assert.equal(empty.softToolLimit, 40)
    assert.equal(empty.totalCount, 0)
    assert.equal(empty.enabledCount, 0)
    assert.equal(empty.estimatedTools, 18)
    assert.equal(empty.overSoftLimit, false)
    assert.deepEqual(empty.servers, [])
  })

  it('counts enabled/disabled servers, write_capable, conflict_policy, and soft_tool_limit warning accurately', () => {
    const summary = summarizeMcpRegistry({
      inject_untread: true,
      conflict_policy: 'native',
      soft_tool_limit: 25,
      servers: [
        { id: 'github-work', enabled: true, group: 'code', transport: 'stdio', write_capable: true, estimated_tools: 12 },
        { id: 'calendar-ro', enabled: false, group: 'calendar', transport: 'http', write_capable: false, estimated_tools: 6 },
        { id: '   ', enabled: true },
        null,
      ],
    })
    assert.equal(summary.injectUntread, true)
    assert.equal(summary.conflictPolicy, 'native')
    assert.equal(summary.softToolLimit, 25)
    assert.equal(summary.totalCount, 2)
    assert.equal(summary.enabledCount, 1)
    assert.equal(summary.writeCapableCount, 1)
    assert.equal(summary.estimatedTools, 30)
    assert.equal(summary.overSoftLimit, true)
    assert.deepEqual(
      summary.servers.map((s) => ({ id: s.id, enabled: s.enabled, group: s.group, transport: s.transport })),
      [
        { id: 'github-work', enabled: true, group: 'code', transport: 'stdio' },
        { id: 'calendar-ro', enabled: false, group: 'calendar', transport: 'http' },
      ],
    )
  })
})

describe('Compatible facade contracts, testids, MCP entry, and security guards (#151)', () => {
  const modelsFiles = collectModuleFiles('src/views/settings/ModelsPane.tsx', 'src/views/settings/models')
  const connectorsFiles = collectModuleFiles('src/views/settings/ConnectorsPane.tsx', 'src/views/settings/connectors')
  const modelsAll = modelsFiles.map((f) => f.src).join('\n')
  const connectorsAll = connectorsFiles.map((f) => f.src).join('\n')

  it('preserves ModelsPane & ConnectorsPane facade exports and prop signatures', () => {
    const modelsFacade = modelsFiles[0]!.src
    const connectorsFacade = connectorsFiles[0]!.src
    assert.match(modelsFacade, /export function ModelsPane\s*\(\s*\{[\s\S]*onJumpSecret[\s\S]*onJumpConfig/)
    assert.match(connectorsFacade, /export function ConnectorsPane\s*\(\s*\{[\s\S]*onJumpSecret[\s\S]*onJumpConfig/)
    assert.ok(modelsFiles.length >= 5, 'ModelsPane should be split into cohesive submodules under models/')
    assert.ok(connectorsFiles.length >= 5, 'ConnectorsPane should be split into cohesive submodules under connectors/')
  })

  it('preserves all required ModelsPane data-testid contracts across models facade & submodules', () => {
    for (const token of [
      'add-provider-btn',
      'harness-selector-card',
      'save-harness-btn',
      'executor-routing-card',
      'lens-executor-blocked-banner',
      'save-executors-btn',
      'executor-probe-grid',
      'model-vault-restore-card',
      'model-vault-restore-btn',
      'model-vault-saved-bar',
      'probe-endpoint-',
      'edit-tier-',
      'provider-preset-',
      'provider-url-input',
      'provider-key-input',
      'modal-test-provider-btn',
      'modal-probe-ok',
      'modal-probe-err',
      'save-provider-btn',
      'widen-ack-confirm',
    ]) {
      assert.equal(modelsAll.includes(token), true, `ModelsPane module tree missing ${token}`)
    }
  })

  it('preserves all ConnectorsPane data-testid contracts and wires the MCP registry entry card', () => {
    for (const token of [
      'add-source-btn',
      'configure-feishu-btn',
      'manage-feishu-groups',
      'feishu-lark-detected-card',
      'feishu-sync-lark-btn',
      'feishu-sync-ack-confirm',
      'feishu-observer-card',
      'connectors-feishu-review-always',
      'connectors-feishu-review-mention',
      'connectors-sources-form',
      'sources-form-reset',
      'sources-form-save',
      'edit-source-',
      'delete-source-',
      'feishu-modal-lark-card',
      'feishu-modal-sync-lark-btn',
      'feishu-modal-sync-ack-confirm',
      'feishu-reuse-panel',
      'feishu-qr-panel',
      'feishu-qr-start',
      'feishu-qr-apply',
      'feishu-qr-ack-confirm',
      // #151 & S3: Unified MCP tool registry entry
      'connectors-mcp-section',
      'connectors-mcp-card',
      'connectors-mcp-jump-btn',
      'connectors-mcp-server-list',
    ]) {
      assert.equal(connectorsAll.includes(token), true, `ConnectorsPane module tree missing ${token}`)
    }
    assert.equal(
      connectorsAll.includes("/api/v1/config/mcp.yaml/form"),
      true,
      'ConnectorsPane should load /api/v1/config/mcp.yaml/form for MCP registry overview',
    )
    assert.equal(
      connectorsAll.includes("onJumpConfig('mcp.yaml')"),
      true,
      'ConnectorsPane MCP entry card must jump to mcp.yaml via onJumpConfig',
    )
  })

  it('enforces zero raw HTML sinks, zero remote image tags, zero clients/app refs, and PD-02 naming', () => {
    const appRefRe = new RegExp(`${['app', 'src'].join('/')}|${['@ut-clients', 'app'].join('/')}|\\.\\./${'app'}`)
    for (const file of [...modelsFiles, ...connectorsFiles]) {
      assert.equal(file.src.includes('dangerouslySetInnerHTML'), false, `${file.name} must not use dangerouslySetInnerHTML`)
      assert.equal(file.src.includes('.innerHTML'), false, `${file.name} must not touch .innerHTML`)
      assert.equal(/<img\b[^>]*https?:\/\//i.test(file.src), false, `${file.name} must not load remote images`)
      assert.equal(file.src.includes(FORBIDDEN_TERM), false, `${file.name} violates PD-02 naming`)
      assert.equal(appRefRe.test(file.src), false, `${file.name} must not reference clients/app`)
    }
  })
})
