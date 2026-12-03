// Pure display helpers for local storage breakdown & safe cache pruning (#145).
import type { StoragePruneRes, StorageTier } from '../../../../protocol/api/status.ts'

export function storageTierMeta(tier: StorageTier): { label: string; tone: 'ok' | 'neutral' | 'warn' } {
  switch (tier) {
    case 'sovereign':
      return { label: '主权核心 · 迁 VPS 必带', tone: 'ok' }
    case 'archive':
      return { label: '本机加密备份', tone: 'neutral' }
    case 'reconstructible':
      return { label: '本机可重建索引/缓存', tone: 'warn' }
  }
}

export function fmtStorageBytes(n: number | undefined | null): string {
  if (n === undefined || n === null || !Number.isFinite(n) || n < 0) return '0 B'
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatPruneSummary(res: StoragePruneRes): string {
  return `已安全释放 ${fmtStorageBytes(res.freed_bytes)}（孤儿载荷 ${res.deleted.orphan_blobs} 个 · 临时残片与旧日志 ${res.deleted.stale_tmp_files} 个 · 过期会话附件 ${res.deleted.lane_attachments} 个）`
}
