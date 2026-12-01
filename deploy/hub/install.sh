#!/bin/bash
# UnTread hub's root-level pieces on the Linux server (docs/tech/11). Run as root from a checkout of main:
#   sudo bash deploy/hub/install.sh --fresh [--no-timer] [--with-lark-cli]
#                                                   clean VPS install from zero: ensures `ut` user and `ut-h` group,
#                                                   creates /srv/data/ut-hub with quiet config (Feishu shadow, all
#                                                   jobs off, relay/fcm/mcp off), installs ut-* units & ut-deploy, builds
#                                                   the first release, enables and starts ut-hub. Idempotent.
#   sudo bash deploy/hub/install.sh                 prepare beside an existing core/sbot-hub: home dir, units (not enabled),
#                                                   the `ut` CLI (+ `sbot` symlink), ut-deploy, and a first hub release.
#   sudo bash deploy/hub/install.sh --pre           transient unit ut-hub-pre on 127.0.0.1:7812 for import. --pre-stop stops it.
#   sudo bash deploy/hub/install.sh --switch        cutover from sbot-core: disables old core, enables/starts ut-hub.
#   sudo bash deploy/hub/install.sh --rollback      back to sbot-core.
# --prefix <dir>: dry run under <dir> (nothing under live paths or systemd changes).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mode=prepare; P=""; no_timer=0; with_lark_cli="${UT_INSTALL_LARK_CLI:-0}"
while [ $# -gt 0 ]; do
  case "$1" in
    --fresh) mode=fresh; shift ;;
    --no-timer) no_timer=1; shift ;;
    --with-lark-cli) with_lark_cli=1; shift ;;
    --switch) mode=switch; shift ;;
    --rollback) mode=rollback; shift ;;
    --pre) mode=pre; shift ;;
    --pre-stop) mode=pre_stop; shift ;;
    --prefix)
      d="${2:?--prefix needs a dir}"
      mkdir -p "$d"
      P="$(cd "$d" && pwd -P)"
      shift 2
      ;;
    *) echo "usage: install.sh [--fresh [--no-timer] [--with-lark-cli]|--pre|--pre-stop|--switch|--rollback] [--prefix <dir>]" >&2; exit 64 ;;
  esac
done
[ "$(id -u)" = 0 ] || [ -n "$P" ] || { echo "run as root (or --prefix for a dry run)" >&2; exit 2; }
HOME_DIR=/srv/data/ut-hub; APP=/srv/data/ut-hub-app; OLD=/srv/data/sbot; PRE_PORT=7812
DEPLOY_ENV_SRC="$here/deploy-hub.env.in"
[ -f "$DEPLOY_ENV_SRC" ] || { echo "missing $DEPLOY_ENV_SRC" >&2; exit 1; }

say() { echo "install.sh: $*"; }
sc() { if [ -n "$P" ]; then echo "  (dry) systemctl $*"; else systemctl "$@"; fi; }
own() { [ -n "$P" ] || [ "$(id -u)" != 0 ] || chown "$@"; }  # dry run never chowns to system accounts

ensure_accounts() {
  if [ -n "$P" ]; then echo "  (dry) ensure system user ut and group ut-h"; return 0; fi
  getent group ut >/dev/null || groupadd --system ut
  id ut >/dev/null 2>&1 || useradd --system --gid ut --home-dir "$HOME_DIR" --no-create-home --shell /usr/sbin/nologin ut
  getent group ut-h >/dev/null || groupadd --system ut-h
}

maybe_install_lark_cli() {
  if [ -n "$P" ]; then
    [ "$with_lark_cli" = 1 ] && echo "  (dry) npm install -g --prefix /opt/ut @larksuite/cli"
    return 0
  fi
  if [ ! -x /opt/ut/bin/lark-cli ] && [ -x /opt/sbot/bin/lark-cli ]; then
    install -d -m 0755 /opt/ut/bin
    ln -sfn /opt/sbot/bin/lark-cli /opt/ut/bin/lark-cli
    say "linked existing /opt/sbot/bin/lark-cli -> /opt/ut/bin/lark-cli"
    return 0
  fi
  if [ "$with_lark_cli" = 1 ] && [ ! -x /opt/ut/bin/lark-cli ]; then
    install -d -m 0755 /opt/ut
    /opt/node/bin/npm install -g --prefix /opt/ut @larksuite/cli --ignore-scripts --no-audit --no-fund --loglevel=error
    say "installed @larksuite/cli into /opt/ut/bin/lark-cli"
  fi
}

check_prereqs() {
  if [ -n "$P" ]; then return 0; fi
  if [ "$mode" = fresh ]; then
    ensure_accounts
  else
    id ut >/dev/null 2>&1 || { echo "no ut account (use --fresh on a clean VPS)" >&2; exit 1; }
    getent group ut-h >/dev/null || { echo "no ut-h group (use --fresh on a clean VPS)" >&2; exit 1; }
  fi
  [ -x /opt/node/bin/node ] || { echo "no /opt/node/bin/node (install Node >= 24 at /opt/node)" >&2; exit 1; }
  maybe_install_lark_cli
  [ -x /opt/ut/bin/lark-cli ] || [ -x /opt/sbot/bin/lark-cli ] || say "warning: no /opt/ut/bin/lark-cli (pass --with-lark-cli or install @larksuite/cli under /opt/ut)"
}

install_files() {
  # the home: 0710 ut:ut-h, so the local node (ut-h) can reach node/hub.sock and nothing else.
  install -d -m 0710 "$P$HOME_DIR"; own ut:ut-h "$P$HOME_DIR"; chmod 0710 "$P$HOME_DIR"
  install -d -m 0700 "$P$HOME_DIR/lark"; own ut:ut "$P$HOME_DIR/lark"
  install -d -m 0750 "$P$APP"; own root:ut "$P$APP"
  install -d -m 0755 "$P/etc/systemd/system" "$P/usr/local/lib/ut" "$P/usr/local/bin" "$P/etc/ut"
  install -m 0644 "$here/ut-hub.service" "$P/etc/systemd/system/ut-hub.service"
  install -m 0755 "$here/ut-deploy" "$P/usr/local/lib/ut/ut-deploy"
  install -m 0644 "$here/ut-deploy.service" "$P/etc/systemd/system/ut-deploy.service"
  install -m 0644 "$here/ut-deploy.timer" "$P/etc/systemd/system/ut-deploy.timer"
  install -m 0644 "$DEPLOY_ENV_SRC" "$P/usr/local/lib/ut/deploy-hub.env"
  install -m 0755 "$here/ut" "$P/usr/local/bin/ut"
  ln -sfn ut "$P/usr/local/bin/sbot"
  install -m 0644 "$here/snapshot.ts" "$P/usr/local/lib/ut/snapshot.ts"
  quiet_config
  sc daemon-reload
}

# A new home starts quiet: Feishu shadow, every job off, all outward switches off. Only before the hub's first start
# (no config/ yet); after that config/ is the hub's git repo and changes go through `ut config edit` or the client.
quiet_config() {
  local c="$P$HOME_DIR/config" seed="$here/../../hub/seed/config/jobs.yaml" dj="$here/../../hub/src/config/default-jobs.ts" n
  [ -e "$c" ] && { say "config/ exists: left as it is"; return 0; }
  install -d -m 0700 "$c"
  printf 'feishu:\n  mode: shadow\n' > "$c/channels.yaml"
  printf 'relay:\n  enabled: false\nmcp_open: false\nfcm:\n  enabled: false\n' > "$c/console.yaml"
  { grep -oE '^[a-z_]+:' "$seed" | tr -d : || true; grep -oE '^ +[a-z_]+: \{ every' "$dj" | sed -E 's/: \{ every//; s/ //g' || true; } | sort -u |
    while read -r n; do printf '%s:\n  every: day\n  at: "03:00"\n  do: %s\n  enabled: false\n' "$n" "$n"; done > "$c/jobs.yaml"
  [ -s "$c/jobs.yaml" ] || { echo "no job names found (seed or default-jobs.ts moved?)" >&2; exit 1; }
  chmod 0600 "$c/channels.yaml" "$c/console.yaml" "$c/jobs.yaml"; own -R ut:ut "$c"
  say "config/: Feishu shadow, relay/fcm/mcp off, $(grep -c 'enabled: false' "$c/jobs.yaml") jobs off"
}

prepare() {
  check_prereqs
  install_files
  if [ -n "$P" ]; then echo "  (dry) UT_DEPLOY_ENV=/usr/local/lib/ut/deploy-hub.env ut-deploy --no-restart --force"
  else UT_DEPLOY_ENV=/usr/local/lib/ut/deploy-hub.env /usr/local/lib/ut/ut-deploy --no-restart --force; fi
  say "prepared: unit installed (not enabled), release built; existing services untouched"
  sc is-active sbot-core.service || true
}

fresh() {
  check_prereqs
  install_files
  # Ensure an empty 0600 secrets.env owned by ut exists so ut-hub and client secret writes work out of the box.
  if [ ! -e "$P$HOME_DIR/secrets.env" ]; then
    install -m 0600 /dev/null "$P$HOME_DIR/secrets.env"
    own ut:ut "$P$HOME_DIR/secrets.env"
  fi
  install -m 0644 "$DEPLOY_ENV_SRC" "$P/etc/ut/deploy.env"
  if [ -n "$P" ]; then echo "  (dry) /usr/local/lib/ut/ut-deploy --no-restart --force"
  else /usr/local/lib/ut/ut-deploy --no-restart --force; fi
  local since; since=$(date '+%Y-%m-%d %H:%M:%S')
  sc enable --now ut-hub.service
  if [ -z "$P" ] && ! hub_up "$since"; then
    journalctl -u ut-hub --since "$since" -o cat --no-pager | tail -n 30 >&2 || true
    echo "ut-hub did not come up" >&2; exit 1
  fi
  if [ "$no_timer" = 0 ]; then
    sc enable --now ut-deploy.timer
  else
    say "skipped ut-deploy.timer (--no-timer)"
  fi
  say "fresh install complete: ut-hub is running quietly (Feishu shadow, jobs/relay/fcm/mcp off). Check: sudo ut status"
}

pre() {
  check_prereqs
  [ -f "$P$HOME_DIR/secrets.env" ] || { echo "$HOME_DIR/secrets.env missing (11 A2)" >&2; exit 1; }
  grep -q 'mode: shadow' "$P$HOME_DIR/config/channels.yaml" 2>/dev/null || { echo "channels.yaml isn't shadow: --pre only runs a quiet hub" >&2; exit 1; }
  local lark_home="$HOME_DIR/lark"
  [ -d "$OLD/lark" ] && lark_home="$OLD/lark"
  local run=(systemd-run --unit=ut-hub-pre --uid=ut --gid=ut --working-directory="$APP/current" -p UMask=0077
    -p Slice=ut.slice -p MemoryMax=1500M -E UT_HOME="$HOME_DIR" -E UT_LARK_CLI=/opt/ut/bin/lark-cli
    -E UT_LARK_HOME="$lark_home" -E UT_NODE_GROUP=ut-h -E UT_PORT="$PRE_PORT" -E LANG=C.UTF-8
    -E PATH=/opt/node/bin:/opt/ut/bin:/opt/sbot/bin:/usr/bin:/bin -E NODE_ENV=production /opt/node/bin/node hub/src/main.ts)
  if [ -n "$P" ]; then echo "  (dry) ${run[*]}"; return; fi
  ss -ltn "sport = :$PRE_PORT" | grep -q LISTEN && { echo "port $PRE_PORT is taken" >&2; exit 1; }
  local since; since=$(date '+%Y-%m-%d %H:%M:%S')
  "${run[@]}"
  for _ in $(seq 1 60); do
    journalctl -u ut-hub-pre --since "$since" -o cat 2>/dev/null | grep -q '"msg":"hub up"' && { say "ut-hub-pre up (proxy 127.0.0.1:$PRE_PORT); legacy untouched"; return; }
    sleep 1
  done
  journalctl -u ut-hub-pre --since "$since" -o cat --no-pager | tail -n 20 >&2; echo "ut-hub-pre didn't come up" >&2; exit 1
}
pre_stop() { sc stop ut-hub-pre.service; say "ut-hub-pre stopped"; }

hub_up() {
  local t pid
  for t in $(seq 1 90); do
    if journalctl -u ut-hub --since "$1" -o cat 2>/dev/null | grep -q '"msg":"hub up"'; then
      pid=$(systemctl show -p MainPID --value ut-hub); sleep 15
      [ "$(systemctl is-active ut-hub)" = active ] && [ "$(systemctl show -p MainPID --value ut-hub)" = "$pid" ]; return
    fi
    [ "$(systemctl is-failed ut-hub)" = failed ] && return 1
    sleep 2
  done
  return 1
}

switch() {
  check_prereqs
  [ -f "$P/etc/systemd/system/ut-hub.service" ] || { echo "run install.sh (prepare) first" >&2; exit 1; }
  [ -f "$P$HOME_DIR/secrets.env" ] || { echo "$HOME_DIR/secrets.env missing (11 C4)" >&2; exit 1; }
  [ -n "$P" ] || [ "$(stat -c %U "$HOME_DIR/secrets.env")" = ut ] || { echo "secrets.env must be owned by ut (11 C4)" >&2; exit 1; }
  if [ -f "$P/etc/sbot/deploy.env" ] && ! cmp -s "$P/etc/sbot/deploy.env" "$DEPLOY_ENV_SRC"; then
    cp -p "$P/etc/sbot/deploy.env" "$P/etc/sbot/deploy.env.core"
  fi
  if [ -n "$P" ] || systemctl is-active -q ut-hub-pre.service; then sc stop ut-hub-pre.service 2>/dev/null || true; fi
  sc disable --now sbot-deploy.timer sbot-backup.timer 2>/dev/null || true
  sc disable --now sbot-core.service sbot-hub.service 2>/dev/null || true
  install -m 0644 "$DEPLOY_ENV_SRC" "$P/etc/ut/deploy.env"
  local since; since=$(date '+%Y-%m-%d %H:%M:%S')
  sc enable --now ut-hub.service
  if [ -z "$P" ] && ! hub_up "$since"; then
    journalctl -u ut-hub --since "$since" -o cat --no-pager | tail -n 30 >&2 || true
    echo "ut-hub did not come up: install.sh --rollback" >&2; exit 1
  fi
  if [ -n "$P" ]; then echo "  (dry) ut-deploy"; else /usr/local/lib/ut/ut-deploy; fi
  sc enable --now ut-deploy.timer
  say "switched: ut-hub is live; rollback: install.sh --rollback"
}

rollback() {
  sc disable --now ut-deploy.timer 2>/dev/null || true
  sc disable --now ut-hub.service 2>/dev/null || true
  if [ -f "$P/etc/sbot/deploy.env.core" ]; then mv -f "$P/etc/sbot/deploy.env.core" "$P/etc/sbot/deploy.env"
  else rm -f "$P/etc/sbot/deploy.env"; fi
  sc enable --now sbot-core.service
  sc enable --now sbot-backup.timer sbot-deploy.timer
  say "rolled back: sbot-core is live again; ut-hub home is kept for inspection"
}

"$mode"
