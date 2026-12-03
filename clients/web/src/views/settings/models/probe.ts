import type { ModelProbeReq, ModelProbeRes } from '../../../../../../protocol/api/itself.ts'
import { conn } from '../../../conn/client.ts'

export async function runModelProbe(body: ModelProbeReq): Promise<ModelProbeRes> {
  try {
    const res = await conn.request('POST', '/api/v1/models/probe', { body })
    if (res.status === 404 || res.status === 405) {
      return {
        ok: false,
        status: res.status,
        latency_ms: 0,
        path: null,
        models: [],
        error: `当前连接的主节点版本较旧（HTTP ${res.status}），尚未支持模型探测；请前往「设备、节点与配对」升级并重启主节点。`,
      }
    }
    if (res.status !== 200) {
      const msg = (res.body as { error?: string } | null)?.error
      return { ok: false, status: res.status, latency_ms: 0, path: null, models: [], error: msg || `主节点返回 HTTP ${res.status}` }
    }
    return res.body as ModelProbeRes
  } catch (e) {
    return {
      ok: false,
      status: null,
      latency_ms: 0,
      path: null,
      models: [],
      error: e instanceof Error ? e.message : '连接主节点失败',
    }
  }
}
