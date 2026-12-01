// Mac setup bootstrap (W7): SSH is started only by Electron's main process.
// The renderer receives aggregate, structured results and coarse progress milestones;
// it never sees raw command output, credentials, RELAY_TOKEN or private keys.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { ProgressStep } from '../app/src/bridge.ts'

export const EMPTY_CONFIRMATION = 'INITIALIZE EMPTY SSBOT INSTANCE'
export const UT_EMPTY_CONFIRMATION = 'INITIALIZE EMPTY UNTREAD INSTANCE'
export const isValidEmptyConfirmation = (c: string) => c === UT_EMPTY_CONFIRMATION || c === EMPTY_CONFIRMATION
export const HUB_DATA_ROOT = '/srv/data/ut-hub'
const LEGACY_HUB_DATA_ROOT = '/srv/data/sbot-hub'
const LEGACY_DATA_ROOT = '/srv/data/sbot'
const LEGACY_LINK_ROOT = '/srv/sbot'
const REPO_URL = 'https://github.com/SizeSStudio/SStudioBot.git'
const HOST_RE = /^(?!-)(?:[A-Za-z0-9._:@[\]-]+)$/

export type Operation =
  | 'preflight' | 'initialize' | 'provision' | 'pair' | 'upgrade' | 'restart'
  | 'migrate-prepare' | 'migrate-finalize'
export type { ProgressStep }
export type MigrateResult = { ok: true; hubPk: string } | BootstrapError

export type BootstrapTarget = { host: string }
export type Preflight = {
  ok: boolean
  os: string
  node: string | null
  nodeMajor: number | null
  git: boolean
  curl: boolean
  openssl: boolean
  sudo: boolean
  systemd: boolean
  sbotUser: boolean
  sbotHGroup: boolean
  hubActive: boolean
  relayActive: boolean
  data: 'absent' | 'hub_only' | 'present'
}
export type BootstrapError = { ok: false; error: string }
export type BootstrapResult = Preflight | BootstrapError
export type ProvisionInternalResult = { ok: true; pairLink: string } | BootstrapError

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
if [ -n "$node_version" ]; then
  node_json="\\"$(json_escape "$node_version")\\""
else
  node_json=null
fi
git_ok=false; command -v git >/dev/null 2>&1 && git_ok=true
curl_ok=false; command -v curl >/dev/null 2>&1 && curl_ok=true
ssl_ok=false; command -v openssl >/dev/null 2>&1 && ssl_ok=true
sudo_ok=false; sudo -n true >/dev/null 2>&1 && sudo_ok=true
systemd=false; command -v systemctl >/dev/null 2>&1 && systemd=true
sbot_user=false; (id ut >/dev/null 2>&1 || id sbot >/dev/null 2>&1) && sbot_user=true
sbot_h_group=false; (getent group ut-h >/dev/null 2>&1 || getent group sbot-h >/dev/null 2>&1) && sbot_h_group=true
hub_active=false; (systemctl is-active -q ut-hub.service >/dev/null 2>&1 || systemctl is-active -q sbot-hub.service >/dev/null 2>&1) && hub_active=true
relay_active=false; (systemctl is-active -q ut-relay.service >/dev/null 2>&1 || systemctl is-active -q sbot-relay.service >/dev/null 2>&1) && relay_active=true
has_hub=0; if [ -e '${HUB_DATA_ROOT}' ] || [ -e '${LEGACY_HUB_DATA_ROOT}' ]; then has_hub=1; fi
has_legacy=0; if [ -e '${LEGACY_DATA_ROOT}' ] || [ -L '${LEGACY_LINK_ROOT}' ]; then has_legacy=1; fi
data=absent
if [ "$has_legacy" = 1 ]; then data=present
elif [ "$has_hub" = 1 ]; then data=hub_only
fi
printf '{"kind":"preflight","os":"%s","node":%s,"nodeMajor":%s,"git":%s,"curl":%s,"openssl":%s,"sudo":%s,"systemd":%s,"sbotUser":%s,"sbotHGroup":%s,"hubActive":%s,"relayActive":%s,"data":"%s"}\\n' \\
  "$(json_escape "$os")" "$node_json" "\${node_major:-null}" "$git_ok" "$curl_ok" "$ssl_ok" "$sudo_ok" "$systemd" "$sbot_user" "$sbot_h_group" "$hub_active" "$relay_active" "$data"
`

  if (op === 'initialize') return `#!/bin/sh
set -eu
[ "\${1:-}" = initialize ] || { echo denied >&2; exit 64; }
# Refuse rather than delete, replace, or follow any pre-existing hub or legacy core instance.
if [ -e '${HUB_DATA_ROOT}' ] || [ -e '${LEGACY_HUB_DATA_ROOT}' ] || [ -e '${LEGACY_DATA_ROOT}' ] || [ -L '${LEGACY_LINK_ROOT}' ]; then echo existing-instance >&2; exit 73; fi
sudo -n sh -eu -c 'getent group ut >/dev/null || groupadd --system ut; id ut >/dev/null 2>&1 || useradd --system --gid ut --home-dir ${HUB_DATA_ROOT} --no-create-home --shell /usr/sbin/nologin ut; getent group ut-h >/dev/null || groupadd --system ut-h'
sudo -n install -d -o ut -g ut-h -m 0710 '${HUB_DATA_ROOT}'
sudo -n install -d -o ut -g ut-h -m 0750 '${HUB_DATA_ROOT}/node'
sudo -n install -d -o ut -g ut -m 0700 '${HUB_DATA_ROOT}/config' '${HUB_DATA_ROOT}/agent-home' '${HUB_DATA_ROOT}/db' '${HUB_DATA_ROOT}/keys' '${HUB_DATA_ROOT}/run' '${HUB_DATA_ROOT}/pi' '${HUB_DATA_ROOT}/backup-staging' '${HUB_DATA_ROOT}/logs' '${HUB_DATA_ROOT}/raw' '${HUB_DATA_ROOT}/blobs' '${HUB_DATA_ROOT}/lark'
printf '%s\\n' initialized
`

  if (op === 'pair') return `#!/bin/sh
set -eu
[ "\${1:-}" = pair ] || { echo denied >&2; exit 64; }
printf 'STEP:pair\\n'
cli=''
if command -v ut >/dev/null 2>&1; then cli=ut
elif command -v sbot >/dev/null 2>&1; then cli=sbot
else echo no-cli >&2; exit 76; fi
pair_link=$(sudo -n "$cli" pair | grep -Eo '(untread|sstudiobot)://pair#v1\\.[A-Za-z0-9_-]+' | head -n 1)
[ -n "$pair_link" ] || { echo no-pair-link >&2; exit 76; }
printf '{"kind":"provisioned","pairLink":"%s"}\\n' "$pair_link"
`

  if (op === 'upgrade') return `#!/bin/sh
set -eu
[ "\${1:-}" = upgrade ] || { echo denied >&2; exit 64; }
if [ -x /usr/local/lib/ut/ut-deploy ]; then
  sudo -n /usr/local/lib/ut/ut-deploy >/dev/null
elif [ -x /usr/local/lib/sbot/sbot-deploy ]; then
  sudo -n /usr/local/lib/sbot/sbot-deploy >/dev/null
else
  echo no-deployer >&2; exit 78
fi
if systemctl is-active -q ut-hub.service >/dev/null 2>&1 || systemctl is-active -q sbot-hub.service >/dev/null 2>&1; then
  printf '{"kind":"upgraded","ok":true}\\n'
  exit 0
fi
echo hub-unhealthy >&2; exit 79
`

  if (op === 'restart') return `#!/bin/sh
set -eu
[ "\${1:-}" = restart ] || { echo denied >&2; exit 64; }
unit=''
if systemctl list-unit-files ut-hub.service 2>/dev/null | grep -q ut-hub.service; then
  unit=ut-hub.service
elif systemctl list-unit-files sbot-hub.service 2>/dev/null | grep -q sbot-hub.service; then
  unit=sbot-hub.service
else
  echo no-hub-unit >&2; exit 79
fi
sudo -n systemctl restart "$unit"
if systemctl is-active -q "$unit" >/dev/null 2>&1; then
  printf '{"kind":"restarted","ok":true}\\n'
  exit 0
fi
echo hub-unhealthy >&2; exit 79
`

  if (op === 'migrate-prepare') return `#!/bin/sh
set -eu
[ "\${1:-}" = migrate-prepare ] || { echo denied >&2; exit 64; }
if [ -e '${HUB_DATA_ROOT}' ] || [ -e '${LEGACY_HUB_DATA_ROOT}' ] || [ -e '${LEGACY_DATA_ROOT}' ] || [ -L '${LEGACY_LINK_ROOT}' ]; then echo existing-instance >&2; exit 73; fi

tmp=$(mktemp -d /tmp/ut-migrate.XXXXXX)
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT

printf 'STEP:clone\\n'
git -c core.hooksPath=/dev/null clone -q --depth=1 --branch main '${REPO_URL}' "$tmp/repo"
[ -f "$tmp/repo/deploy/hub/install.sh" ] || { echo missing-hub-installer >&2; exit 74; }

printf 'STEP:hub\\n'
sudo -n bash "$tmp/repo/deploy/hub/install.sh" --fresh >/dev/null

printf 'STEP:relay\\n'
sudo -n bash "$tmp/repo/deploy/relay/install.sh" --ut >/dev/null

sudo -n systemctl stop ut-hub.service
printf '{"kind":"prepared","ok":true}\\n'
`

  if (op === 'migrate-finalize') return `#!/bin/sh
set -eu
[ "\${1:-}" = migrate-finalize ] || { echo denied >&2; exit 64; }
[ -d '${HUB_DATA_ROOT}' ] || { echo missing-hub-dir >&2; exit 79; }

printf 'STEP:link\\n'
sudo -n sh -eu -c '
  chown -R ut:ut-h ${HUB_DATA_ROOT}
  chmod 0710 ${HUB_DATA_ROOT}
  install -d -o ut -g ut-h -m 0750 ${HUB_DATA_ROOT}/node
  for d in config agent-home db keys run pi blobs raw logs lark backup-staging; do
    install -d -o ut -g ut -m 0700 "${HUB_DATA_ROOT}/$d"
    chown -R ut:ut "${HUB_DATA_ROOT}/$d"
    chmod 0700 "${HUB_DATA_ROOT}/$d"
  done
  [ -f ${HUB_DATA_ROOT}/keys/hub.key ] && chmod 0600 ${HUB_DATA_ROOT}/keys/hub.key
  [ -f ${HUB_DATA_ROOT}/secrets.env ] && chmod 0600 ${HUB_DATA_ROOT}/secrets.env
'

token_hash=$(sudo -n sh -eu -c '
  umask 077
  t=$(openssl rand -base64 32 | tr -d "\\n=")
  grep -v "^RELAY_TOKEN=" ${HUB_DATA_ROOT}/secrets.env > ${HUB_DATA_ROOT}/secrets.env.tmp 2>/dev/null || true
  printf "RELAY_TOKEN=\\"%s\\"\\n" "$t" >> ${HUB_DATA_ROOT}/secrets.env.tmp
  chown ut:ut ${HUB_DATA_ROOT}/secrets.env.tmp
  chmod 0600 ${HUB_DATA_ROOT}/secrets.env.tmp
  mv -f ${HUB_DATA_ROOT}/secrets.env.tmp ${HUB_DATA_ROOT}/secrets.env
  printf "%s" "$t" | sha256sum | cut -d" " -f1
  unset t
')
[ -n "$token_hash" ] || { echo no-relay-token >&2; exit 75; }

sudo -n -u ut /opt/node/bin/node -e '
  const fs = require("node:fs");
  const p = "${HUB_DATA_ROOT}/config/console.yaml";
  const relayBlock = "relay:\\n  enabled: true\\n  url: ws://127.0.0.1:7840/v1/hub";
  const raw = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
  if (!raw.trim()) {
    fs.writeFileSync(p, relayBlock + "\\nmcp_open: false\\nfcm:\\n  enabled: false\\n", { mode: 0o600 });
  } else {
    const lines = raw.split(/\\r?\\n/), out = [];
    let i = 0, replaced = false;
    while (i < lines.length) {
      if (/^relay\\s*:/.test(lines[i])) {
        out.push(relayBlock); replaced = true; i++;
        while (i < lines.length && (/^\\s+/.test(lines[i]) || lines[i].trim() === "")) {
          if (lines[i].trim() === "" && i + 1 < lines.length && !/^\\s+/.test(lines[i + 1])) break;
          i++;
        }
        continue;
      }
      out.push(lines[i++]);
    }
    if (!replaced) out.push(relayBlock);
    fs.writeFileSync(p, out.join("\\n").replace(/\\n*$/, "") + "\\n", { mode: 0o600 });
  }
'
sudo -n -u ut sh -eu -c '
  if [ -d ${HUB_DATA_ROOT}/config/.git ]; then
    git -C ${HUB_DATA_ROOT}/config -c user.name=UnTread -c user.email=ut@localhost add console.yaml
    git -C ${HUB_DATA_ROOT}/config -c user.name=UnTread -c user.email=ut@localhost commit -q -m "migrate: switch to VPS loopback relay" || true
  fi
'

sudo -n systemctl start ut-hub.service
hub_pk=''
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  hub_pk=$(sudo -n ut status 2>/dev/null | sed -n 's/.*hub_pk: \\([A-Za-z0-9_-][A-Za-z0-9_-]*\\).*/\\1/p' | head -n 1 || true)
  [ -n "$hub_pk" ] && break
  sleep 1
done
[ -n "$hub_pk" ] || { echo no-hub-pk >&2; exit 75; }

sudo -n sh -eu -c '
  printf "listen: { host: 127.0.0.1, port: 7840 }\\nhubs:\\n  - { hub_pk: \\"%s\\", token_hash: \\"%s\\" }\\n" "$1" "$2" > /etc/ut-relay/relay.yaml
  chown root:ut-relay /etc/ut-relay/relay.yaml
  chmod 0640 /etc/ut-relay/relay.yaml
  systemctl reload ut-relay.service
' _ "$hub_pk" "$token_hash"

sudo -n systemctl restart ut-hub.service

printf 'STEP:verify\\n'
ok_link=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  if sudo -n ut status 2>/dev/null | grep -q '已连上'; then ok_link=1; break; fi
  sleep 1
done
[ "$ok_link" = 1 ] || { echo relay-not-connected >&2; exit 77; }
printf '{"kind":"migrated","hubPk":"%s"}\\n' "$hub_pk"
`

  // Full zero-to-beta provisioning on an empty Linux VPS:
  // 1) clone public main (hooks off) into a temporary directory
  // 2) install and start ut-hub quietly (Feishu shadow, jobs off, fcm/mcp off)
  // 3) install and start ut-relay on loopback 127.0.0.1:7840 only
  // 4) generate RELAY_TOKEN on the VPS directly into 0600 secrets.env (never printed) and wire relay.yaml + loopback console.yaml
  // 5) print ONLY the single-use pairing link JSON for Electron's main process
  return `#!/bin/sh
set -eu
[ "\${1:-}" = provision ] || { echo denied >&2; exit 64; }
if [ -e '${HUB_DATA_ROOT}' ] || [ -e '${LEGACY_HUB_DATA_ROOT}' ] || [ -e '${LEGACY_DATA_ROOT}' ] || [ -L '${LEGACY_LINK_ROOT}' ]; then echo existing-instance >&2; exit 73; fi

tmp=$(mktemp -d /tmp/ut-bootstrap.XXXXXX)
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT

printf 'STEP:clone\\n'
git -c core.hooksPath=/dev/null clone -q --depth=1 --branch main '${REPO_URL}' "$tmp/repo"
[ -f "$tmp/repo/deploy/hub/install.sh" ] || { echo missing-hub-installer >&2; exit 74; }

printf 'STEP:hub\\n'
sudo -n bash "$tmp/repo/deploy/hub/install.sh" --fresh >/dev/null
hub_pk=$(sudo -n ut status | sed -n 's/.*hub_pk: \\([A-Za-z0-9_-][A-Za-z0-9_-]*\\).*/\\1/p' | head -n 1)
[ -n "$hub_pk" ] || { echo no-hub-pk >&2; exit 75; }

printf 'STEP:relay\\n'
sudo -n bash "$tmp/repo/deploy/relay/install.sh" --ut >/dev/null

printf 'STEP:link\\n'
# Generate RELAY_TOKEN strictly on the VPS; append straight into 0600 secrets.env without ever printing it.
token_hash=$(sudo -n sh -eu -c '
  umask 077
  t=$(openssl rand -base64 32 | tr -d "\\n=")
  grep -v "^RELAY_TOKEN=" ${HUB_DATA_ROOT}/secrets.env > ${HUB_DATA_ROOT}/secrets.env.tmp 2>/dev/null || true
  printf "RELAY_TOKEN=\\"%s\\"\\n" "$t" >> ${HUB_DATA_ROOT}/secrets.env.tmp
  chown ut:ut ${HUB_DATA_ROOT}/secrets.env.tmp
  chmod 0600 ${HUB_DATA_ROOT}/secrets.env.tmp
  mv -f ${HUB_DATA_ROOT}/secrets.env.tmp ${HUB_DATA_ROOT}/secrets.env
  printf "%s" "$t" | sha256sum | cut -d" " -f1
  unset t
')
[ -n "$token_hash" ] || { echo no-relay-token >&2; exit 75; }

sudo -n sh -eu -c '
  printf "listen: { host: 127.0.0.1, port: 7840 }\\nhubs:\\n  - { hub_pk: \\"%s\\", token_hash: \\"%s\\" }\\n" "$1" "$2" > /etc/ut-relay/relay.yaml
  chown root:ut-relay /etc/ut-relay/relay.yaml
  chmod 0640 /etc/ut-relay/relay.yaml
  systemctl reload ut-relay.service
' _ "$hub_pk" "$token_hash"

# Enable loopback-only relay in console.yaml (Feishu stays shadow; jobs, fcm, mcp_open stay off).
sudo -n -u ut sh -eu -c '
  printf "relay:\\n  enabled: true\\n  url: ws://127.0.0.1:7840/v1/hub\\nmcp_open: false\\nfcm:\\n  enabled: false\\n" > ${HUB_DATA_ROOT}/config/console.yaml
  chmod 0600 ${HUB_DATA_ROOT}/config/console.yaml
  git -C ${HUB_DATA_ROOT}/config -c user.name=UnTread -c user.email=ut@localhost add console.yaml
  git -C ${HUB_DATA_ROOT}/config -c user.name=UnTread -c user.email=ut@localhost commit -q -m "setup: enable loopback relay" || true
'
sudo -n systemctl restart ut-hub.service

ok_link=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  if sudo -n ut status 2>/dev/null | grep -q '已连上'; then ok_link=1; break; fi
  sleep 1
done
[ "$ok_link" = 1 ] || { echo relay-not-connected >&2; exit 77; }

printf 'STEP:pair\\n'
pair_link=$(sudo -n ut pair | grep -Eo '(untread|sstudiobot)://pair#v1\\.[A-Za-z0-9_-]+' | head -n 1)
[ -n "$pair_link" ] || { echo no-pair-link >&2; exit 76; }
printf '{"kind":"provisioned","pairLink":"%s"}\\n' "$pair_link"
`
}

/** Keep diagnostics generic: stderr can contain paths, host details or helper output. */
export function safeError(code: number | null, stderr: string): string {
  if (code === 255) return 'SSH 连接失败：请检查主机别名、网络和 known_hosts'
  if (code === 73 || /existing-instance/.test(stderr)) return '目标 VPS 已有 UnTread / SStudioBot 实例，未做任何改动'
  if (code === 74 || /missing-hub-installer/.test(stderr)) return '远端主分支缺少 deploy/hub/install.sh（请先合并 w7-hub-deploy）'
  if (code === 76 || /no-pair-link|no-cli/.test(stderr)) return '未能从 ut / sbot pair 拿到配对码，请检查 VPS 上 hub 状态'
  if (code === 77 || /relay-not-connected/.test(stderr)) return 'hub 已启动但未能连上本机中继（127.0.0.1:7840）'
  if (code === 78 || /no-deployer/.test(stderr)) return '目标 VPS 缺少自动部署脚本（ut-deploy / sbot-deploy）'
  if (code === 79 || /no-hub-unit|hub-unhealthy/.test(stderr)) return '目标 VPS 上的主节点服务未运行或重启后未就绪'
  if (/denied/.test(stderr)) return '远端拒绝了 setup 操作'
  return code == null ? 'SSH 进程未正常结束' : `远端 setup 失败（退出码 ${code}）`
}

const VALID_STEPS = new Set<ProgressStep>([
  'clone', 'hub', 'relay', 'link', 'pair', 'tunnel', 'connecting',
  'stop_local', 'preflight', 'upload', 'verify',
])

export function parsePreflight(stdout: string): Preflight {
  const line = stdout.split(/\r?\n/).map((x) => x.trim()).find((x) => x.startsWith('{'))
  if (!line) throw new Error('远端没有返回预检结果')
  const v = JSON.parse(line) as Record<string, unknown>
  if (v.kind !== 'preflight' || typeof v.os !== 'string' || typeof v.data !== 'string') throw new Error('预检结果格式不正确')
  const nodeMajor = typeof v.nodeMajor === 'number' ? v.nodeMajor : null
  const git = v.git === true
  const curl = v.curl === true
  const openssl = v.openssl === true
  const sudo = v.sudo === true
  const systemd = v.systemd === true
  const data = v.data === 'present' ? 'present' : v.data === 'hub_only' ? 'hub_only' : 'absent'
  return {
    ok: v.os === 'Linux' && data === 'absent' && sudo && systemd && git && curl && openssl && (nodeMajor ?? 0) >= 24,
    os: v.os,
    node: typeof v.node === 'string' ? v.node : null,
    nodeMajor,
    git,
    curl,
    openssl,
    sudo,
    systemd,
    sbotUser: v.sbotUser === true,
    sbotHGroup: v.sbotHGroup === true,
    hubActive: v.hubActive === true,
    relayActive: v.relayActive === true,
    data,
  }
}

export function parseProvisioned(stdout: string): string {
  const line = stdout.split(/\r?\n/).map((x) => x.trim()).find((x) => x.startsWith('{"kind":"provisioned"'))
  if (!line) throw new Error('no provisioned payload')
  const v = JSON.parse(line) as Record<string, unknown>
  if (typeof v.pairLink !== 'string' || !/^(?:untread|sstudiobot):\/\/pair#v1\.[A-Za-z0-9_-]+$/.test(v.pairLink)) {
    throw new Error('bad pairLink')
  }
  return v.pairLink
}

function runSsh(target: BootstrapTarget, op: Operation, onStep?: (step: ProgressStep) => void): Promise<RemoteResult> {
  return new Promise((resolve, reject) => {
    let child
    try { child = spawn('ssh', sshArgs(target, op), { stdio: ['pipe', 'pipe', 'pipe'] }) } catch (e) { reject(e); return }
    const out: Buffer[] = [], err: Buffer[] = []
    let lineBuf = ''
    child.stdout.on('data', (b: Buffer) => {
      out.push(b)
      if (!onStep) return
      lineBuf += b.toString('utf8')
      const parts = lineBuf.split(/\r?\n/)
      lineBuf = parts.pop() ?? ''
      for (const line of parts) {
        const m = /^STEP:([a-z]+)$/.exec(line.trim())
        if (m && VALID_STEPS.has(m[1] as ProgressStep)) onStep(m[1] as ProgressStep)
      }
    })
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
  } catch { return { ok: false, error: 'SSH 进程无法启动或预检输出无法解析' } }
}

export function parseMigrated(stdout: string): string {
  const line = stdout.split(/\r?\n/).map((x) => x.trim()).find((x) => x.startsWith('{"kind":"migrated"'))
  if (!line) throw new Error('no migrated payload')
  const v = JSON.parse(line) as Record<string, unknown>
  if (typeof v.hubPk !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(v.hubPk)) {
    throw new Error('bad hubPk')
  }
  return v.hubPk
}

const MIGRATE_ENTRIES = ['db', 'config', 'agent-home', 'blobs', 'raw', 'keys', 'secrets.env'] as const

/** Stream a gzipped tar of local hub state over SSH stdin directly into /srv/data/ut-hub (never creates a temp archive). */
function streamTarToRemote(target: BootstrapTarget, localHomeDir: string, entries: string[]): Promise<RemoteResult> {
  validateTarget(target)
  return new Promise((resolve, reject) => {
    let tarProc, sshProc
    try {
      tarProc = spawn('tar', ['-czf', '-', '-C', localHomeDir, ...entries], { stdio: ['ignore', 'pipe', 'pipe'] })
      sshProc = spawn(
        'ssh',
        [
          '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15',
          '-o', 'LogLevel=ERROR', target.host,
          'sudo', '-n', 'tar', '-xzf', '-', '--no-same-owner', '-C', HUB_DATA_ROOT,
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      )
    } catch (e) {
      reject(e)
      return
    }
    const out: Buffer[] = [], err: Buffer[] = []
    let tarCode: number | null = null
    let sshCode: number | null = null
    let done = false
    const checkDone = () => {
      if (done || tarCode === null || sshCode === null) return
      done = true
      resolve({
        code: sshCode !== 0 ? sshCode : tarCode,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      })
    }
    tarProc.stdout.pipe(sshProc.stdin)
    tarProc.stderr.on('data', (b: Buffer) => err.push(b))
    sshProc.stdout.on('data', (b: Buffer) => out.push(b))
    sshProc.stderr.on('data', (b: Buffer) => err.push(b))
    sshProc.stdin.on('error', () => { /* broken pipe if remote tar fails */ })
    tarProc.once('error', (e) => { if (!done) { done = true; sshProc.kill(); reject(e) } })
    sshProc.once('error', (e) => { if (!done) { done = true; tarProc.kill(); reject(e) } })
    tarProc.once('close', (c) => { tarCode = c ?? 1; checkDone() })
    sshProc.once('close', (c) => { sshCode = c ?? 1; checkDone() })
  })
}

export async function initializeEmpty(target: BootstrapTarget, confirmation: string): Promise<BootstrapResult> {
  try {
    validateTarget(target)
    if (!isValidEmptyConfirmation(confirmation)) return { ok: false, error: `请输入完全一致的确认文字：${UT_EMPTY_CONFIRMATION}` }
    const check = await preflight(target)
    if (!('data' in check) || !check.ok) return { ok: false, error: '预检未通过：目标不是可初始化的空 Linux VPS' }
    const r = await runSsh(target, 'initialize')
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return { ...check, ok: true, sbotUser: true, sbotHGroup: true, data: 'hub_only' }
  } catch { return { ok: false, error: 'SSH 进程无法启动' } }
}

/** One-click empty VPS install (hub + loopback relay + pairing link). Returns pairLink to main process only. */
export async function provisionEmpty(
  target: BootstrapTarget,
  confirmation: string,
  onStep?: (step: ProgressStep) => void,
): Promise<ProvisionInternalResult> {
  try {
    validateTarget(target)
    if (!isValidEmptyConfirmation(confirmation)) return { ok: false, error: `请输入完全一致的确认文字：${UT_EMPTY_CONFIRMATION}` }
    const check = await preflight(target)
    if (!('data' in check) || !check.ok) return { ok: false, error: '预检未通过：目标不是可一键安装的空 Linux VPS' }
    const r = await runSsh(target, 'provision', onStep)
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return { ok: true, pairLink: parseProvisioned(r.stdout) }
  } catch { return { ok: false, error: 'SSH 安装流程异常中断，请检查目标机器状态' } }
}

/** Migrate a stopped local hub home onto an empty Linux VPS preserving hub.key, db, config, agent-home, and secrets. */
export async function migrateLocal(
  target: BootstrapTarget,
  localHomeDir: string,
  expectedHubPk: string,
  onStep?: (step: ProgressStep) => void,
): Promise<MigrateResult> {
  try {
    validateTarget(target)
    const hasKey = existsSync(path.join(localHomeDir, 'keys', 'hub.key'))
    const hasDb = existsSync(path.join(localHomeDir, 'db', 'ut.db')) || existsSync(path.join(localHomeDir, 'db', 'sbot.db'))
    if (!hasKey || !hasDb) {
      return { ok: false, error: '本机主节点缺少数据库或主密钥，无法迁移' }
    }
    const entries = MIGRATE_ENTRIES.filter((name) => existsSync(path.join(localHomeDir, name)))

    onStep?.('preflight')
    const check = await preflight(target)
    if (!('data' in check) || !check.ok || check.data !== 'absent') {
      return { ok: false, error: '预检未通过：目标 VPS 不是可安全迁移的空 Linux 服务器（已有实例拒绝覆盖）' }
    }

    const prep = await runSsh(target, 'migrate-prepare', onStep)
    if (prep.code !== 0) return { ok: false, error: safeError(prep.code, prep.stderr) }

    onStep?.('upload')
    const up = await streamTarToRemote(target, localHomeDir, entries)
    if (up.code !== 0) return { ok: false, error: safeError(up.code, up.stderr) }

    const fin = await runSsh(target, 'migrate-finalize', onStep)
    if (fin.code !== 0) return { ok: false, error: safeError(fin.code, fin.stderr) }

    const remoteHubPk = parseMigrated(fin.stdout)
    if (remoteHubPk !== expectedHubPk) {
      return { ok: false, error: '远端主密钥指纹与本机不一致，已中止无缝切换（本机数据完好）' }
    }
    return { ok: true, hubPk: remoteHubPk }
  } catch {
    return { ok: false, error: '迁移流程异常中断，本机数据保持完整' }
  }
}

/** Request a fresh single-use pairing link from an already-running ut-hub / sbot-hub on the VPS. */
export async function pairExisting(
  target: BootstrapTarget,
  onStep?: (step: ProgressStep) => void,
): Promise<ProvisionInternalResult> {
  try {
    validateTarget(target)
    const r = await runSsh(target, 'pair', onStep)
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return { ok: true, pairLink: parseProvisioned(r.stdout) }
  } catch { return { ok: false, error: 'SSH 配对流程异常中断' } }
}

/** Run ut-deploy / sbot-deploy over strict SSH to upgrade the remote hub to latest main. */
export async function upgradeHub(target: BootstrapTarget): Promise<{ ok: true } | BootstrapError> {
  try {
    validateTarget(target)
    const r = await runSsh(target, 'upgrade')
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return { ok: true }
  } catch { return { ok: false, error: 'SSH 升级流程异常中断' } }
}

/** Restart the remote ut-hub / sbot-hub systemd unit over strict SSH. */
export async function restartHub(target: BootstrapTarget): Promise<{ ok: true } | BootstrapError> {
  try {
    validateTarget(target)
    const r = await runSsh(target, 'restart')
    if (r.code !== 0) return { ok: false, error: safeError(r.code, r.stderr) }
    return { ok: true }
  } catch { return { ok: false, error: 'SSH 重启流程异常中断' } }
}
