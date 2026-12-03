import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { UtBridge } from '../src/bridge.ts'
import type { Pairing, SocketLike } from '../src/conn/machine.ts'
import { readPairCode } from '../src/conn/pairCode.ts'
import { createClientRuntime, type StorageLike } from '../src/conn/runtime.ts'
import type { DeviceApi } from '../src/device/types.ts'
import { createWebDevice } from '../src/device/web.ts'
import { getAt, setAt } from '../src/w5/form.ts'

function makeMemoryStorage(): StorageLike & { dump(): Record<string, string> } {
  const m = new Map<string, string>()
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, v) },
    removeItem: (k) => { m.delete(k) },
    dump: () => Object.fromEntries(m.entries()),
  }
}

function makeFakeSocket(): SocketLike {
  return {
    binaryType: 'arraybuffer',
    send() {},
    close() {},
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  }
}

function makeFakeDevice(overrides: Partial<DeviceApi> = {}): DeviceApi {
  let saved: Pairing | null = null
  return {
    platform: 'macos',
    canPair: true,
    publicKey: async () => 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    sign: async () => 'sig',
    keyInfo: async () => 'test-key',
    pairing: async () => saved,
    beginPair: async () => ({ ok: true, reloading: true }),
    pendingPair: async () => null,
    savePairing: async (p) => { saved = p },
    forget: async () => { saved = null },
    onLink: () => () => {},
    ...overrides,
  }
}

describe('clients/shared zero-framework runtime', () => {
  it('createWebDevice degrades cleanly without bridge and forwards calls with bridge', async () => {
    const plain = createWebDevice(undefined, 'Mozilla/5.0 (Macintosh)')
    assert.equal(plain.platform, 'macos')
    assert.equal(plain.canPair, false)
    assert.equal(await plain.pairing(), null)
    const r = await plain.beginPair('untread://pair#v1')
    assert.equal(r.ok, false)
    await assert.rejects(() => plain.publicKey())

    let saved: Pairing | null = null
    const hook: { linkCb: ((l: string) => void) | null } = { linkCb: null }
    const fakeBridge: UtBridge = {
      device: {
        publicKey: async () => 'pk-123',
        sign: async (_h, _c, purpose) => `signed:${purpose}`,
      },
      pair: {
        accept: async (link) => (link.startsWith('untread://') ? { ok: true } : { ok: false, error: 'bad' }),
        pending: async () => null,
        cancel: async () => {},
        save: async (p) => { saved = p },
        current: async () => saved,
        forget: async () => { saved = null },
        onLink: (cb) => { hook.linkCb = cb },
      },
      link: { open: async () => true },
    }
    const wired = createWebDevice(fakeBridge, 'Mozilla/5.0 (Windows NT 10.0)')
    assert.equal(wired.platform, 'windows')
    assert.equal(wired.canPair, true)
    assert.equal(await wired.publicKey(), 'pk-123')
    assert.equal(await wired.sign('h', 'c', 'auth'), 'signed:auth')
    const accepted = await wired.beginPair('untread://pair#v1')
    assert.deepEqual(accepted, { ok: true, reloading: true })

    const seen: string[] = []
    const off = wired.onLink((l) => seen.push(l))
    hook.linkCb?.('untread://pair#one')
    off()
    hook.linkCb?.('untread://pair#two')
    assert.deepEqual(seen, ['untread://pair#one'])
  })

  it('createClientRuntime tracks pairing subscription, sessionStorage pair name, unpair cleanup, and reviewFeishuGroups', async () => {
    const storage = makeMemoryStorage()
    const openedUrls: string[] = []
    let forgotten = false
    const storedPairing: Pairing = {
      hub_pk: 'hub-pk-test',
      relay: 'wss://relay.localhost/v1/peer',
      device_id: 'dev-1',
      role: 'client',
    }
    const rt = createClientRuntime({
      device: makeFakeDevice({
        pairing: async () => storedPairing,
        forget: async () => { forgotten = true },
      }),
      setupCrypto: () => 'test-crypto',
      openSocket: (url) => {
        openedUrls.push(url)
        return makeFakeSocket()
      },
      getSessionStorage: () => storage,
    })

    assert.equal(rt.cryptoBackend, 'test-crypto')
    assert.equal(rt.defaultName(), 'Mac 桌面')

    let pairingNotified = 0
    const unsub = rt.subscribePairing(() => { pairingNotified += 1 })
    await rt.boot()
    assert.deepEqual(rt.getPairing(), storedPairing)
    assert.equal(pairingNotified, 1)
    assert.equal(openedUrls.length, 1)

    // pair() saves custom name to sessionStorage
    const pr = await rt.pair('untread://pair#dummy', '  测试 Mac  ')
    assert.deepEqual(pr, { ok: true })
    assert.equal(storage.getItem('ut.pair-name'), '测试 Mac')

    // reviewFeishuGroups handles offline/non-200 errors cleanly
    const rev = await rt.reviewFeishuGroups('always')
    assert.equal(rev.ok, false)

    // unpair() stops conn, clears pairing and notifies subscriber
    await rt.unpair()
    assert.equal(forgotten, true)
    assert.equal(rt.getPairing(), null)
    assert.equal(pairingNotified, 2)
    unsub()
  })

  it('pairCode and w5/form helpers work directly from clients/shared/src', () => {
    const bad = readPairCode('not-a-pair-code')
    assert.equal(bad.ok, false)
    const next = setAt({ a: { b: 1 } }, ['a', 'c'], 'ok')
    assert.equal(getAt(next, ['a', 'c']), 'ok')
    assert.equal(getAt(next, ['a', 'b']), 1)
  })
})
