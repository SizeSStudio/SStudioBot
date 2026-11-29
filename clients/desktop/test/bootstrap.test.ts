import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_CONFIRMATION, remoteScript, safeError, sshArgs, validateTarget } from '../bootstrap.ts'

test('ssh command uses strict host keys and no credential or insecure options', () => {
  const a = sshArgs({ host: 'green' }, 'preflight')
  assert.deepEqual(a.slice(0, 10), ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'LogLevel=ERROR', 'green'])
  assert.deepEqual(a.slice(10), ['sh', '-s', '--', 'preflight'])
  assert.doesNotMatch(a.join(' '), /StrictHostKeyChecking=no|-i|ForwardAgent|password|identity/i)
  assert.equal(a.at(-1), 'preflight')
})

test('host input cannot become an ssh option or shell syntax', () => {
  for (const host of ['-oProxyCommand=bad', 'green;touch /tmp/x', 'green\ncat ~/.ssh/id_ed25519', 'green secret']) {
    assert.throws(() => validateTarget({ host }), /主机名不合法/)
  }
  assert.doesNotThrow(() => validateTarget({ host: 'user@green.example' }))
})

test('remote scripts contain fixed paths and no UI value interpolation', () => {
  const pre = remoteScript('preflight')
  const init = remoteScript('initialize')
  assert.match(pre, /\/srv\/data\/sbot/)
  assert.match(init, /existing-instance/)
  assert.match(init, /install -d/)
  assert.doesNotMatch(init, /rm\s+-rf|secrets\.env|id_ed25519|StrictHostKeyChecking=no/)
})

test('typed confirmation is explicit and diagnostics are redacted', () => {
  assert.equal(EMPTY_CONFIRMATION, 'INITIALIZE EMPTY SSBOT INSTANCE')
  assert.match(safeError(255, 'ssh: user@host password=secret'), /SSH 连接失败/)
  assert.doesNotMatch(safeError(255, 'ssh: user@host password=secret'), /secret|user@host/)
  assert.match(safeError(73, 'existing-instance'), /已有 SStudioBot 实例/)
})
