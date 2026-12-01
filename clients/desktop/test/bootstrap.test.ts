import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EMPTY_CONFIRMATION, HUB_DATA_ROOT, parsePreflight, parseProvisioned, remoteScript, safeError, sshArgs, validateTarget } from '../bootstrap.ts'

test('ssh command uses strict host keys and no credential or insecure options', () => {
  for (const op of ['preflight', 'initialize', 'provision', 'pair', 'upgrade', 'restart'] as const) {
    const a = sshArgs({ host: 'setup-host' }, op)
    assert.deepEqual(a.slice(0, 10), ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'LogLevel=ERROR', 'setup-host'])
    assert.deepEqual(a.slice(10), ['sh', '-s', '--', op])
    assert.doesNotMatch(a.join(' '), /StrictHostKeyChecking=no|-i|ForwardAgent|password|identity/i)
  }
})

test('host input cannot become an ssh option or shell syntax', () => {
  for (const host of ['-oProxyCommand=bad', 'box;touch /tmp/x', 'box\ncat ~/.ssh/id_ed25519', 'box secret']) {
    assert.throws(() => validateTarget({ host }), /主机名不合法/)
  }
  assert.doesNotThrow(() => validateTarget({ host: 'setup-host' }))
})

test('remote scripts guard existing instances, keep relay loopback-only, and never print RELAY_TOKEN', () => {
  const pre = remoteScript('preflight')
  const init = remoteScript('initialize')
  const prov = remoteScript('provision')
  const pair = remoteScript('pair')
  assert.equal(HUB_DATA_ROOT, '/srv/data/sbot-hub')
  assert.match(pre, /\/srv\/data\/sbot-hub/)
  assert.match(pre, /node_json=null/)
  assert.match(init, /existing-instance/)
  assert.doesNotMatch(init, /rm\s+-rf|secrets\.env|id_ed25519|StrictHostKeyChecking=no/)

  assert.match(prov, /existing-instance/)
  assert.match(prov, /deploy\/hub\/install\.sh" --fresh/)
  assert.match(prov, /deploy\/relay\/install\.sh/)
  assert.match(prov, /listen: \{ host: 127\.0\.0\.1, port: 7840 \}/)
  assert.match(prov, /url: ws:\/\/127\.0\.0\.1:7840\/v1\/hub/)
  assert.match(prov, /mcp_open: false/)
  assert.match(prov, /enabled: false/)
  assert.doesNotMatch(prov, /rm\s+-rf\s+\/srv|StrictHostKeyChecking=no|id_ed25519/)
  assert.match(pair, /sudo -n "\$cli" pair/)
  assert.match(remoteScript('upgrade'), /ut-deploy|sbot-deploy/)
  assert.match(remoteScript('restart'), /systemctl restart/)
})

test('parsePreflight handles missing Node (null), empty ready Linux VPS, and existing instances', () => {
  const noNode = parsePreflight('{"kind":"preflight","os":"Linux","node":null,"nodeMajor":null,"git":true,"curl":true,"openssl":true,"sudo":true,"systemd":true,"sbotUser":false,"sbotHGroup":false,"hubActive":false,"relayActive":false,"data":"absent"}\n')
  assert.equal(noNode.ok, false)
  assert.equal(noNode.node, null)

  const ready = parsePreflight('{"kind":"preflight","os":"Linux","node":"v24.13.0","nodeMajor":24,"git":true,"curl":true,"openssl":true,"sudo":true,"systemd":true,"sbotUser":false,"sbotHGroup":false,"hubActive":false,"relayActive":false,"data":"absent"}\n')
  assert.equal(ready.ok, true)
  assert.equal(ready.data, 'absent')

  const running = parsePreflight('{"kind":"preflight","os":"Linux","node":"v24.13.0","nodeMajor":24,"git":true,"curl":true,"openssl":true,"sudo":true,"systemd":true,"sbotUser":true,"sbotHGroup":true,"hubActive":true,"relayActive":true,"data":"hub_only"}\n')
  assert.equal(running.ok, false)
  assert.equal(running.data, 'hub_only')
  assert.equal(running.hubActive, true)
  assert.equal(running.relayActive, true)
})

test('parseProvisioned extracts only valid pairing links and rejects junk', () => {
  const link = parseProvisioned('STEP:clone\nSTEP:pair\n{"kind":"provisioned","pairLink":"sstudiobot://pair#v1.abcDEF_123-"}\n')
  assert.equal(link, 'sstudiobot://pair#v1.abcDEF_123-')
  const utLink = parseProvisioned('{"kind":"provisioned","pairLink":"untread://pair#v1.abcDEF_123-"}\n')
  assert.equal(utLink, 'untread://pair#v1.abcDEF_123-')
  assert.throws(() => parseProvisioned('{"kind":"provisioned","pairLink":"https://evil.example"}'))
  assert.throws(() => parseProvisioned('no json here'))
})

test('typed confirmation is explicit and diagnostics are redacted', () => {
  assert.equal(EMPTY_CONFIRMATION, 'INITIALIZE EMPTY SSBOT INSTANCE')
  assert.match(safeError(255, 'ssh: user@host password=secret'), /SSH 连接失败/)
  assert.doesNotMatch(safeError(255, 'ssh: user@host password=secret'), /secret|user@host/)
  assert.match(safeError(73, 'existing-instance'), /已有 UnTread \/ SStudioBot 实例/)
  assert.match(safeError(74, 'missing-hub-installer'), /deploy\/hub\/install\.sh/)
})

test('every remoteScript and nested sh -c block passes POSIX sh -n syntax validation', () => {
  for (const op of ['preflight', 'initialize', 'provision', 'pair', 'upgrade', 'restart'] as const) {
    const script = remoteScript(op)
    const outer = spawnSync('/bin/sh', ['-n'], { input: script, encoding: 'utf8' })
    assert.equal(outer.status, 0, `${op} outer sh -n failed: ${outer.stderr}`)
    for (const m of script.matchAll(/sh -eu -c '([^']+)'/g)) {
      const inner = spawnSync('/bin/sh', ['-n'], { input: m[1], encoding: 'utf8' })
      assert.equal(inner.status, 0, `${op} inner sh -n failed: ${inner.stderr}`)
    }
  }
})
