// Mac setup bootstrap (W7 preparation): SSH is started only by Electron's main process.
// The renderer receives aggregate, structured results; it never sees command output, credentials or private keys.
import { spawn } from 'node:child_process'

export const EMPTY_CONFIRMATION = 'INITIALIZE EMPTY SSBOT INSTANCE'
const HOST_RE = /^(?!-)(?:[A-Za-z0-9._:@[\]-]+)$/
const DATA_ROOT = '/srv/data/sbot'
const LINK_ROOT = '/srv/sbot'

type Operation = 'preflight' | 'initialize'

export type BootstrapTarget = { host: string }
export type Preflight = {
  ok: boolean
  os: string
  node: string | null
  nodeMajor: number | null
  sudo: boolean
  systemd: boolean
  sbotUser: boolean
  data: 'absent' | 'present'
}
export type BootstrapError = { ok: false; error: string }
export type BootstrapResult = Preflight | BootstrapError

type RemoteResult = { code: number | null; stdout: string; stderr: string }

/** Host aliases only: SSH config does the address/key lookup. Never accept an option or shell syntax here. */
export function validateTarget(target: BootstrapTarget): void {
  if (!target || typeof target.host !== 'string' || !HOST_RE.test(target.host) || target.host.length > 253) {
    throw new Error('SSH 主机名不合法：请填 SSH config 里的主机别名或 user@host')
  }
}

/** No -i, password, agent forwarding, or insecure host-key option: use the user's normal ssh-agent/config. */
export function sshArgs(target: BootstrapTarget, op: Operation): string[] {
  validateTarget(target)
  return [
    '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15',
    '-o', 'LogLevel=ERROR', target.host, 'sh', '-s', '--', op,
  ]
}

/** Static stdin script. Values from the UI are never interpolated into it or into a shell command. */
export function remoteScript(op: Operation): string {
  if (op === 'preflight') return `#!/bin/sh
set -u
json_escape() { printf '%s' "$1" | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g; s/[[:cntrl:]]/ /g'; }
os=$(uname -s 2>/dev/null || printf unknown)
node_bin=''
for p in /opt/node/bin/node /usr/local/bin/node /usr/bin/node; do
  if [ -x "$p" ]; then node_bin=$p; break; fi
done
node_version=''
node_major=''
if [ -n "$node_bin" ]; then
  node_version=$($node_bin --version 2>/dev/null || true)
  node_major=$(printf '%s' "$node_version" | sed -n 's/^v\\([0-9][0-9]*\\).*$/\\1/p')
fi
sudo_ok=false
systemd=false
sbot_user=false
data=absent
sudo -n true >/dev/null 2>&1 && sudo_ok=true
command -v systemctl >/dev/null 2>&1 && systemd=true
id sbot >/dev/null 2>&1 && sbot_user=true
if [ -e '/srv/data/sbot' ] || [ -L '/srv/sbot' ]; then data=present; fi
printf '{"kind":"preflight","os":"%s","node":%s,"nodeMajor":%s,"sudo":%s,"systemd":%s,"sbotUser":%s,"data":"%s"}\n' \\
  "$(json_escape "$os")" "\${node_version:+\\\"$(json_escape "$node_version")\\\"}" "\${node_major:-null}" "$sudo_ok" "$systemd" "$sbot_user" "$data"
`
  return `#!/bin/sh
set -eu
[ "\${1:-}" = initialize ] || { echo denied >&2; exit 64; }
# Refuse rather than delete, replace, or follow a pre-existing instance link.
if [ -e '/srv/data/sbot' ] || [ -L '/srv/sbot' ]; then echo existing-instance >&2; exit 73; fi
sudo -n install -d -o sbot -g sbot -m 0700 '/srv/data/sbot'
sudo -n ln -s '/srv/data/sbot' '/srv/sbot'
sudo -n install -d -o sbot -g sbot -m 0700 '/srv/data/sbot/config' '/srv/data/sbot/agent-home' '/srv/data/sbot/db' '/srv/data/sbot/keys' '/srv/data/sbot/run' '/srv/data/sbot/node' '/srv/data/sbot/logs' '/srv/data/sbot/raw' '/srv/data/sbot/blobs'
printf '%s\n' initialized
`
}

/** Keep diagnostics generic: stderr can contain paths, host details or helper output. */
export function safeError(code: number | null, stderr: string): string {
  if (code === 255) return 'SSH 连接失败：请检查主机别名、网络和 known_hosts'
  if (code === 73 || /existing-instance/.test(stderr)) return '目标 VPS 已有 SStudioBot 实例，未做任何改动'
  if (/denied/.test(stderr)) return '远端拒绝了 setup 操作'
  return code == null ? 'SSH 进程未正常结束' : `远端 setup 失败（退出码 ${code}）`
}

function parsePreflight(stdout: string): Preflight {
  const line = stdout.split(/\r?\n/).map((x) => x.trim()).find((x) => x.startsWith('{'))
  if (!line) throw new Error('远端没有返回预检结果')
  const v = JSON.parse(line) as Record<string, unknown>
  if (v.kind !== 'preflight' || typeof v.os !== 'string' || typeof v.data !== 'string') throw new Error('预检结果格式不正确')
  const nodeMajor = typeof v.nodeMajor === 'number' ? v.nodeMajor : null
  return {
    ok: v.data === 'absent' && v.sudo === true && v.systemd === true && v.sbotUser === true && (nodeMajor ?? 0) >= 24,
    os: v.os, node: typeof v.node === 'string' ? v.node : null, nodeMajor,
    sudo: v.sudo === true, systemd: v.systemd === true, sbotUser: v.sbotUser === true,
    data: v.data === 'present' ? 'present' : 'absent',
  }
}

function runSsh(target: BootstrapTarget, op: Operation): Promise<RemoteResult> {
  return new Promise((resolve, reject) => {
    let child
    try { child = spawn('ssh', sshArgs(target, op), { stdio: ['pipe', 'pipe', 'pipe'] }) } catch (e) { reject(e); return }
    const out: Buffer[] = [], err: Buffer[] = []
    child.stdout.on('data', (b: Buffer) => out.push(b))
    child.stderr.on('data', (b: Buffer) => err.push(b))
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }))
    child.stdin.end(remoteScript(op))
  })
}

export async function preflight(target: BootstrapTarget): Promise<BootstrapResult> {
  try {
    const r = await runSsh(target, 'preflight')
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return parsePreflight(r.stdout)
  } catch { return { ok: false, error: 'SSH 进程无法启动' } }
}

export async function initializeEmpty(target: BootstrapTarget, confirmation: string): Promise<BootstrapResult> {
  try {
    validateTarget(target)
    if (confirmation !== EMPTY_CONFIRMATION) return { ok: false, error: `请输入完全一致的确认文字：${EMPTY_CONFIRMATION}` }
    const check = await preflight(target)
    if (!('data' in check) || !check.ok) return { ok: false, error: '预检未通过：目标不是可初始化的空 VPS' }
    const r = await runSsh(target, 'initialize')
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return { ok: true, os: 'initialized', node: null, nodeMajor: null, sudo: true, systemd: true, sbotUser: true, data: 'absent' }
  } catch { return { ok: false, error: 'SSH 进程无法启动' } }
}
