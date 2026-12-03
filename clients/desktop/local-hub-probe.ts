// Admin-socket RPC, port selection, HTTP health probes, launchd control,
// external local backend detection, and pair-link minting for LocalHubManager.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { encodeFrame, parseFrame, type Req, type Res } from '../../protocol/frames.ts'
import { encodeLen, FrameReader } from '../../protocol/lenframe.ts'
import { PAIR_LINK_PREFIXES, UT_PAIR_LINK_PREFIX } from '../../protocol/pair.ts'
import {
  DEFAULT_LOCAL_RELAY_PORT,
  readExistingHubPk,
  readRelayYamlPort,
  readSavedLocalHubMeta,
} from './local-hub-bootstrap.ts'

export type ExternalBackendProbe = {
  port: number
  hubPk: string
  nodeConnected: boolean
}

/** Find a free 127.0.0.1 TCP port, preferring `preferred` if available. */
export function pickFreePort(preferred?: number): Promise<number> {
  const tryBind = (port: number) =>
    new Promise<number | null>((resolve) => {
      const srv = net.createServer()
      srv.unref()
      srv.once('error', () => resolve(null))
      srv.listen(port, '127.0.0.1', () => {
        const addr = srv.address()
        const bound = addr && typeof addr === 'object' ? addr.port : null
        srv.close(() => resolve(bound))
      })
    })

  return (async () => {
    if (preferred && Number.isInteger(preferred) && preferred >= 1024 && preferred <= 65535) {
      const ok = await tryBind(preferred)
      if (ok !== null) return ok
    }
    const ephemeral = await tryBind(0)
    if (ephemeral === null) throw new Error('无法在本机 127.0.0.1 分配可用端口')
    return ephemeral
  })()
}

/** Check whether a loopback HTTP endpoint responds with HTTP 200. */
export function probeHttpOk(port: number, reqPath = '/', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.once('timeout', () => { req.destroy(); resolve(false) })
    req.once('error', () => resolve(false))
  })
}

/** Check whether the local relay's loopback `/healthz` responds HTTP 200. */
export function probeHealthz(port: number, timeoutMs = 800): Promise<boolean> {
  return probeHttpOk(port, '/healthz', timeoutMs)
}

export function adminSockPath(runDir: string): string {
  return process.platform === 'win32' ? '\\\\.\\pipe\\sbot-hub-admin' : path.join(runDir, 'hub-admin.sock')
}

/** Send one length-prefixed JSON frame request over `hub-admin.sock` (protocol/lenframe.ts + protocol/frames.ts). */
export function adminSocketRequest(
  runDir: string,
  method: Req['method'],
  reqPath: string,
  body?: unknown,
  timeoutMs = 5000,
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(adminSockPath(runDir))
    const reader = new FrameReader()
    let settled = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    const timer = setTimeout(() => {
      done(() => { sock.destroy(); reject(new Error('hub-admin.sock 请求超时')) })
    }, timeoutMs)
    timer.unref()

    sock.once('error', (err) => done(() => reject(err)))
    sock.on('connect', () => {
      const req: Req = {
        t: 'req',
        id: 1,
        method,
        path: reqPath,
        ...(body === undefined ? {} : { body }),
        ...(method === 'GET' ? {} : { client_op_id: `local-${randomUUID()}` }),
      }
      sock.write(encodeLen(encodeFrame(req)))
    })
    sock.on('data', (chunk: Buffer) => {
      let texts: string[]
      try { texts = reader.push(chunk) } catch (e) { done(() => { sock.destroy(); reject(e) }); return }
      for (const text of texts) {
        const frame = parseFrame(text)
        if (frame?.t === 'res' && frame.id === 1) {
          done(() => { sock.end(); resolve(frame) })
          return
        }
      }
    })
    sock.once('close', () => done(() => reject(new Error('hub-admin.sock 连接提前关闭'))))
  })
}

/** Check whether the local KB node has registered on the running Hub via `hub-admin.sock`. */
export async function probeLocalNodeConnected(runDir: string, timeoutMs = 800): Promise<boolean> {
  try {
    const kbRes = await adminSocketRequest(runDir, 'GET', '/api/v1/memory/kb-status', undefined, timeoutMs)
    const kbBody = kbRes.body as { connected?: boolean; nodeId?: string | null; kb?: unknown } | undefined
    return kbRes.status === 200 && Boolean(kbBody?.connected === true || (kbBody?.nodeId === 'local' && kbBody?.kb != null))
  } catch {
    return false
  }
}

/** Build ordered, deduplicated loopback relay port candidates for probing an existing backend. */
export function collectRelayPortCandidates(dataDir: string, preferredPort: number): number[] {
  return [
    readSavedLocalHubMeta(dataDir).port,
    readRelayYamlPort(dataDir),
    preferredPort > 0 ? preferredPort : undefined,
    DEFAULT_LOCAL_RELAY_PORT,
  ].filter((p, idx, arr): p is number => typeof p === 'number' && p >= 1024 && p <= 65535 && arr.indexOf(p) === idx)
}

/**
 * Detect an already-running external local backend (e.g. macOS launchd user services com.untread.{relay,hub,node})
 * serving this exact dataDir so the desktop app attaches cleanly instead of spawning a duplicate Hub.
 */
export async function probeExternalRunning(
  dataDir: string,
  preferredPort: number,
): Promise<ExternalBackendProbe | null> {
  const runDir = path.join(dataDir, 'run')
  const sockFile = adminSockPath(runDir)
  if (process.platform !== 'win32' && !existsSync(sockFile)) return null

  let hubPk = readExistingHubPk(dataDir)
  try {
    const res = await adminSocketRequest(runDir, 'GET', '/api/v1/status', undefined, 1200)
    const st = res.body as { relay?: { connected?: boolean }; hub_pk?: string } | undefined
    if (res.status !== 200 || st?.relay?.connected !== true) return null
    if (typeof st.hub_pk === 'string' && st.hub_pk.length > 0) {
      if (hubPk && hubPk !== st.hub_pk) return null
      hubPk = st.hub_pk
    }
    if (!hubPk) return null
  } catch {
    return null
  }

  const candidates = collectRelayPortCandidates(dataDir, preferredPort)
  let relayPort: number | null = null
  for (const port of candidates) {
    if (await probeHealthz(port, 700)) {
      relayPort = port
      break
    }
  }
  if (relayPort === null) return null

  const nodeConnected = await probeLocalNodeConnected(runDir, 800)
  return { port: relayPort, hubPk, nodeConnected }
}

/** Kickstart a macOS user LaunchAgent in the current GUI domain (`launchctl kickstart -k`). */
export async function kickLaunchAgent(label: string): Promise<boolean> {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') return false
  const domain = `gui/${process.getuid()}`
  return new Promise((resolve) => {
    execFile('launchctl', ['kickstart', '-k', `${domain}/${label}`], { timeout: 5000 }, (err) => {
      resolve(!err)
    })
  })
}

/** Normalize a hub `/api/v1/devices/invites` response body into a canonical `untread://pair#…` link. */
export function normalizePairInviteResponse(body: unknown): string {
  const rec = body as { link?: unknown; code?: unknown } | undefined
  let link = typeof rec?.code === 'string' && rec.code.startsWith('v1.')
    ? `${UT_PAIR_LINK_PREFIX}${rec.code}`
    : typeof rec?.link === 'string'
      ? rec.link
      : ''
  if (!PAIR_LINK_PREFIXES.some((p) => link.startsWith(p))) {
    throw new Error('本机主节点返回了无效的配对链接')
  }
  if (!link.startsWith(UT_PAIR_LINK_PREFIX)) {
    const code = link.slice(link.indexOf('#') + 1)
    link = `${UT_PAIR_LINK_PREFIX}${code}`
  }
  return link
}

/** Mint a single-use `untread://pair#v1…` link over `hub-admin.sock`. */
export async function mintPairLink(runDir: string, timeoutMs = 5000): Promise<string> {
  const res = await adminSocketRequest(runDir, 'POST', '/api/v1/devices/invites', { role: 'client' }, timeoutMs)
  if (res.status !== 200) {
    const msg = (res.body as { error?: string } | undefined)?.error ?? `status ${res.status}`
    throw new Error(`无法生成本机配对凭证（${msg}）`)
  }
  return normalizePairInviteResponse(res.body)
}
