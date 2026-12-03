// Electron's renderer / plain browser device adapter: the private key and pairing file live in main process;
// this only calls the preload bridge. In a plain browser there is no bridge and no pairing.
import { bridge, type UtBridge } from '../bridge.ts'
import type { DeviceApi } from './types.ts'

function detectWebPlatform(userAgent?: string): DeviceApi['platform'] {
  const nav = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  return /Mac/.test(nav) ? 'macos' : /Win/.test(nav) ? 'windows' : /Linux/.test(nav) ? 'linux' : 'web'
}

const noBridge = () => Promise.reject(new Error('没有桌面 bridge：只有桌面 App 和安卓能配对'))

export function createWebDevice(b: UtBridge | undefined = bridge, userAgent?: string): DeviceApi {
  return {
    platform: detectWebPlatform(userAgent),
    canPair: !!b,
    publicKey: () => (b ? b.device.publicKey() : noBridge()),
    sign: (h, c, purpose) => (b ? b.device.sign(h, c, purpose) : noBridge()),
    keyInfo: async () => (b ? '主进程，safeStorage（系统钥匙串）' : '无（浏览器里不存密钥）'),
    pairing: async () => (b ? b.pair.current() : null),
    async beginPair(text) {
      if (!b) return { ok: false, error: '浏览器里不能配对：用桌面 App 或安卓' }
      const r = await b.pair.accept(text)
      return r.ok ? { ok: true, reloading: true } : r
    },
    pendingPair: async () => (b ? b.pair.pending() : null),
    savePairing: async (p) => { await b?.pair.save(p) },
    forget: async () => { await b?.pair.forget() },
    onLink(cb) {
      let on = true
      b?.pair.onLink((l) => { if (on) cb(l) })
      return () => { on = false }
    },
  }
}

export const webDevice: DeviceApi = createWebDevice(bridge)
