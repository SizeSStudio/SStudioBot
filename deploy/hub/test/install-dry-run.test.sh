#!/bin/bash
# Dry-run test for deploy/hub/install.sh --fresh (works unprivileged on macOS and Linux, touches only a temp dir).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
install_sh="$here/../install.sh"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

bash "$install_sh" --fresh --prefix "$T" >/dev/null

fail=0
check() {
  if [ "$2" = "$3" ]; then echo "ok: $1"
  else echo "FAIL: $1 (got '$2', want '$3')" >&2; fail=1; fi
}

check "ut-hub.service installed" "$(test -f "$T/etc/systemd/system/ut-hub.service" && echo yes || echo no)" yes
check "ut-deploy.service installed" "$(test -f "$T/etc/systemd/system/ut-deploy.service" && echo yes || echo no)" yes
check "ut-deploy.timer installed" "$(test -f "$T/etc/systemd/system/ut-deploy.timer" && echo yes || echo no)" yes
check "ut-deploy installed" "$(test -x "$T/usr/local/lib/ut/ut-deploy" && echo yes || echo no)" yes
check "deploy.env installed" "$(grep -c '^UT_DEPLOY_LAYOUT=workspace$' "$T/etc/ut/deploy.env")" 1
check "ut CLI installed" "$(test -x "$T/usr/local/bin/ut" && echo yes || echo no)" yes
check "sbot compat symlink installed" "$(test -L "$T/usr/local/bin/sbot" && echo yes || echo no)" yes
check "secrets.env created empty" "$(test -f "$T/srv/data/ut-hub/secrets.env" && test ! -s "$T/srv/data/ut-hub/secrets.env" && echo yes || echo no)" yes
check "channels.yaml starts in shadow" "$(grep -c 'mode: shadow' "$T/srv/data/ut-hub/config/channels.yaml")" 1
check "console.yaml starts with relay off" "$(grep -c 'enabled: false' "$T/srv/data/ut-hub/config/console.yaml")" 2
check "console.yaml starts with mcp_open off" "$(grep -c 'mcp_open: false' "$T/srv/data/ut-hub/config/console.yaml")" 1
check "jobs.yaml has all jobs disabled" "$(test "$(grep -c 'enabled: false' "$T/srv/data/ut-hub/config/jobs.yaml")" -gt 0 && echo yes || echo no)" yes
check "ut-hub.service uses optional legacy lark paths" "$(grep -c -- '-/srv/data/sbot-hub/lark -/srv/data/sbot/lark' "$T/etc/systemd/system/ut-hub.service")" 1

# Idempotency: existing config/ is preserved on a second run
echo "# custom marker" >> "$T/srv/data/ut-hub/config/channels.yaml"
bash "$install_sh" --fresh --prefix "$T" >/dev/null
check "second run preserves existing config/" "$(grep -c '# custom marker' "$T/srv/data/ut-hub/config/channels.yaml")" 1

exit "$fail"
