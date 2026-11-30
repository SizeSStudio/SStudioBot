import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_RELAY_PORT, ManagedTunnel, readTunnelConfig, tunnelArgs } from '../tunnel.ts'

test('tunnelArgs binds strictly to loopback with hardened SSH options', () => {
  const args = tunnelArgs({ host: 'setup-host', localPort: DEFAULT_RELAY_PORT, remotePort: DEFAULT_RELAY_PORT })
  assert.ok(args.includes('-N'))
  assert.ok(args.includes('StrictHostKeyChecking=yes'))
  assert.ok(args.includes('BatchMode=yes'))
  assert.ok(args.includes('ExitOnForwardFailure=yes'))
  assert.ok(args.includes('127.0.0.1:7840:127.0.0.1:7840'))
  assert.equal(args.at(-1), 'setup-host')
  assert.doesNotMatch(args.join(' '), /StrictHostKeyChecking=no|-i|ForwardAgent|0\.0\.0\.0|password/i)
})

test('tunnelArgs rejects bad hosts and privileged/invalid ports', () => {
  assert.throws(() => tunnelArgs({ host: '-oProxyCommand=evil', localPort: 7840, remotePort: 7840 }))
  assert.throws(() => tunnelArgs({ host: 'setup-host', localPort: 80, remotePort: 7840 }))
  assert.throws(() => tunnelArgs({ host: 'setup-host', localPort: 7840, remotePort: 70000 }))
})

test('readTunnelConfig reads valid loopback config and rejects malformed/unsafe files', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sbot-tunnel-'))
  const good = path.join(dir, 'good.json')
  writeFileSync(good, JSON.stringify({ host: 'setup-host', localPort: 7840, remotePort: 7840 }))
  assert.deepEqual(readTunnelConfig(good), { host: 'setup-host', localPort: 7840, remotePort: 7840 })

  const badHost = path.join(dir, 'bad-host.json')
  writeFileSync(badHost, JSON.stringify({ host: '-oEvil=1', localPort: 7840, remotePort: 7840 }))
  assert.equal(readTunnelConfig(badHost), null)

  const badPort = path.join(dir, 'bad-port.json')
  writeFileSync(badPort, JSON.stringify({ host: 'setup-host', localPort: 22, remotePort: 7840 }))
  assert.equal(readTunnelConfig(badPort), null)

  const t = new ManagedTunnel(good)
  assert.deepEqual(t.config(), { host: 'setup-host', localPort: 7840, remotePort: 7840 })
  assert.equal(t.status().state, 'off')
  t.stop(true)
  assert.equal(readTunnelConfig(good), null)
})
