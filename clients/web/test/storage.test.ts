// Unit & static render-safety tests for #145 StatusPane local storage breakdown & safe cache pruning card.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { StoragePruneRes } from '../../../protocol/api/status.ts'
import { fmtStorageBytes, formatPruneSummary, storageTierMeta } from '../src/lib/storage.ts'

const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
const sharedSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../shared/src')
const FORBIDDEN_TERM = '\u4e3b\u4eba'

test('storage display helpers format byte tiers, labels, and prune summary cleanly', () => {
  assert.equal(fmtStorageBytes(0), '0 B')
  assert.equal(fmtStorageBytes(512), '512 B')
  assert.equal(fmtStorageBytes(2048), '2.0 KB')
  assert.equal(fmtStorageBytes(5 * 1024 * 1024), '5.0 MB')
  assert.equal(fmtStorageBytes(2 * 1024 * 1024 * 1024), '2.00 GB')

  assert.deepEqual(storageTierMeta('sovereign'), { label: '主权核心 · 迁 VPS 必带', tone: 'ok' })
  assert.deepEqual(storageTierMeta('archive'), { label: '本机加密备份', tone: 'neutral' })
  assert.deepEqual(storageTierMeta('reconstructible'), { label: '本机可重建索引/缓存', tone: 'warn' })

  const sampleRes: StoragePruneRes = {
    pruned_at: 1700000000000,
    freed_bytes: 12 * 1024 * 1024,
    deleted: {
      orphan_blobs: 3,
      stale_tmp_files: 2,
      expired_backups: 1,
      lane_attachments: 4,
      kb_parse_cache_rows: 15,
    },
    storage: {
      measured_at: 1700000000000,
      total_bytes: 100,
      sovereign_bytes: 40,
      reconstructible_bytes: 40,
      archive_bytes: 20,
      reclaimable_bytes: 0,
      items: [],
      kb_parse_cache: { available: true, rows: 0, est_bytes: 0 },
    },
  }
  assert.equal(
    formatPruneSummary(sampleRes),
    '已安全释放 12.0 MB（孤儿载荷 3 个 · 临时残片与旧日志 2 个 · 过期会话附件 4 个）',
  )
})

test('StatusPane wires storage card testids, /api/v1/system/storage, pruneStorage action, and zero raw HTML / remote URLs / clients/app imports', () => {
  const statusSrc = readFileSync(path.join(webSrc, 'views/settings/system/StatusPane.tsx'), 'utf8')
  const storageLibSrc = readFileSync(path.join(webSrc, 'lib/storage.ts'), 'utf8')
  const w5ActionsSrc = readFileSync(path.join(sharedSrc, 'w5/actions.ts'), 'utf8')

  // Required data-testid hooks from Carbon's spec
  assert.ok(statusSrc.includes('data-testid="storage-card"'))
  assert.ok(statusSrc.includes('data-testid="storage-sovereign-summary"'))
  assert.ok(statusSrc.includes('data-testid="storage-reconstructible-summary"'))
  assert.ok(statusSrc.includes('data-testid="storage-prune-btn"'))
  assert.ok(statusSrc.includes('data-testid="storage-prune-result"'))
  assert.ok(statusSrc.includes('data-testid={`storage-row-${item.key}`}'))

  // API & w5 action wiring (through clients/shared, 0 clients/app cross-imports)
  assert.ok(statusSrc.includes("useHubGet<StorageRes>('/api/v1/system/storage')"))
  assert.ok(statusSrc.includes("from '../../../conn/client.ts'"))
  assert.equal(/clients\/app|app\/src/.test(statusSrc), false, 'StatusPane must not import from clients/app')
  assert.ok(statusSrc.includes('w5.pruneStorage()'))
  assert.ok(w5ActionsSrc.includes('pruneStorage()'))
  assert.ok(w5ActionsSrc.includes('/api/v1/system/storage/prune'))

  // Render safety & PD-02 checks
  for (const [name, src] of [
    ['StatusPane.tsx', statusSrc],
    ['storage.ts', storageLibSrc],
  ] as const) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<a[\s>]/.test(src), false, `${name} must not render raw <a>`)
    assert.equal(/<img[\s>]/.test(src), false, `${name} must not render raw <img>`)
    assert.equal(/https?:\/\//.test(src), false, `${name} must not embed remote URLs`)
    assert.equal(src.includes(FORBIDDEN_TERM), false, `${name} must follow PD-02 tone`)
  }
})
