#!/bin/bash
# The hub's root-level pieces on the Linux server (docs/tech/11). Run as root from a checkout of main:
#   sudo bash deploy/hub/install.sh --fresh [--no-timer]
#                                                   clean VPS install from zero: ensures sbot user and sbot-h group,
#                                                   creates /srv/data/sbot-hub with quiet config (Feishu shadow, all
#                                                   jobs off, relay/fcm/mcp off), installs units & sbot-deploy, builds
#                                                   the first release, enables and starts sbot-hub. Idempotent.
#   sudo bash deploy/hub/install.sh                 prepare beside an existing core: home dir, units (not enabled),
#                                                   the `sbot` CLI, sbot-deploy, and a first hub release built without
#                                                   starting it. The old core keeps running untouched. Idempotent.
#   sudo bash deploy/hub/install.sh --pre           the hub beside the running old core, for the full import (11 A5):
#                                                   transient unit sbot-hub-pre, proxy on 127.0.0.1:7812, Feishu shadow,
#                                                   every job off (prepare wrote that config). --pre-stop stops it.
#   sudo bash deploy/hub/install.sh --switch        the cutover (11 C1): old core, its backup timer and its deploy
#                                                   settings off; /etc/sbot/deploy.env = the hub's; sbot-hub enabled and
#                                                   started; sbot-deploy checks it came up.
#   sudo bash deploy/hub/install.sh --rollback      back to the old core (11 「退回」): sbot-hub off, deploy settings
#                                                   back to the core's, sbot-core and its timers on. The hub's home stays.
# --prefix <dir> (any of them): a dry run under <dir>: every path is put under it, systemctl and sbot-deploy only
# print what they would do. Nothing under the live paths or systemd changes.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mode=prepare; P=""; no_timer=0
while [ $# -gt 0 ]; do
  case "$1" in
    --fresh) mode=fresh; shift ;;
    --no-timer) no_timer=1; shift ;;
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
    *) echo "usage: install.sh [--fresh [--no-timer]|--pre|--pre-stop|--switch|--rollback] [--prefix <dir>]" >&2; exit 64 ;;
  esac
done
[ "$(id -u)" = 0 ] || [ -n "$P" ] || { echo "run as root (or --prefix for a dry run)" >&2; exit 2; }
HOME_DIR=/srv/data/sbot-hub; APP=/srv/data/sbot-hub-app; OLD=/srv/data/sbot; PRE_PORT=7812
DEPLOY_ENV_SRC="$here/deploy-hub.env.in"
[ -f "$DEPLOY_ENV_SRC" ] || { echo "missing $DEPLOY_ENV_SRC" >&2; exit 1; }

say() { echo "install.sh: $*"; }
sc() { if [ -n "$P" ]; then echo "  (dry) systemctl $*"; else systemctl "$@"; fi; }
own() { [ -n "$P" ] || [ "$(id -u)" != 0 ] || chown "$@"; }  # dry run never chowns to system accounts

ensure_accounts() {
  if [ -n "$P" ]; then echo "  (dry) ensure system user sbot and group sbot-h"; return 0; fi
  getent group sbot >/dev/null || groupadd --system sbot
  id sbot >/dev/null 2>&1 || useradd --system --gid sbot --home-dir "$HOME_DIR" --no-create-home --shell /usr/sbin/nologin sbot
  getent group sbot-h >/dev/null || groupadd --system sbot-h
}

check_prereqs() {
  if [ -n "$P" ]; then return 0; fi
  if [ "$mode" = fresh ]; then
    ensure_accounts
  else
    id sbot >/dev/null 2>&1 || { echo "no sbot account (use --fresh on a clean VPS)" >&2; exit 1; }
    getent group sbot-h >/dev/null || { echo "no sbot-h group (use --fresh on a clean VPS)" >&2; exit 1; }
  fi
  [ -x /opt/node/bin/node ] || { echo "no /opt/node/bin/node (install Node >= 24 at /opt/node)" >&2; exit 1; }
  [ -x /opt/sbot/bin/lark-cli ] || say "warning: no /opt/sbot/bin/lark-cli (Feishu user identity reads stay unavailable until installed)"
}

install_files() {
  # the home: 0710 sbot:sbot-h, so the local node (sbot-h) can reach node/hub.sock and nothing else.
  install -d -m 0710 "$P$HOME_DIR"; own sbot:sbot-h "$P$HOME_DIR"; chmod 0710 "$P$HOME_DIR"
  install -d -m 0700 "$P$HOME_DIR/lark"; own sbot:sbot "$P$HOME_DIR/lark"
  install -d -m 0750 "$P$APP"; own root:sbot "$P$APP"
  install -d -m 0755 "$P/etc/systemd/system" "$P/usr/local/lib/sbot" "$P/usr/local/bin" "$P/etc/sbot"
  install -m 0644 "$here/sbot-hub.service" "$P/etc/systemd/system/sbot-hub.service"
  install -m 0755 "$here/../core/sbot-deploy" "$P/usr/local/lib/sbot/sbot-deploy"
  install -m 0644 "$here/../core/sbot-deploy.service" "$P/etc/systemd/system/sbot-deploy.service"
  install -m 0644 "$here/../core/sbot-deploy.timer" "$P/etc/systemd/system/sbot-deploy.timer"
  install -m 0644 "$DEPLOY_ENV_SRC" "$P/usr/local/lib/sbot/deploy-hub.env"
  install -m 0755 "$here/sbot" "$P/usr/local/bin/sbot"
  # the snapshot tool (11 A3, C2) where sbot can read it: it runs as sbot, never from someone's checkout
  install -m 0644 "$here/snapshot.ts" "$P/usr/local/lib/sbot/snapshot.ts"
  quiet_config
  sc daemon-reload
}

# A new home starts quiet: Feishu shadow, every job off, all outward switches off. Only before the hub's first start
# (no config/ yet); after that config/ is the hub's git repo and changes go through `sbot config edit` or the client.
quiet_config() {
  local c="$P$HOME_DIR/config" seed="$here/../../hub/seed/config/jobs.yaml" dj="$here/../../hub/src/config/default-jobs.ts" n
  [ -e "$c" ] && { say "config/ exists: left as it is"; return 0; }
  install -d -m 0700 "$c"
  printf 'feishu:\n  mode: shadow\n' > "$c/channels.yaml"
  printf 'relay:\n  enabled: false\nmcp_open: false\nfcm:\n  enabled: false\n' > "$c/console.yaml"
  # every job the hub would start with: the seed's and the defaults it appends (a name already there isn't appended)
  { grep -oE '^[a-z_]+:' "$seed" | tr -d : || true; grep -oE '^ +[a-z_]+: \{ every' "$dj" | sed -E 's/: \{ every//; s/ //g' || true; } | sort -u |
    while read -r n; do printf '%s:\n  every: day\n  at: "03:00"\n  do: %s\n  enabled: false\n' "$n" "$n"; done > "$c/jobs.yaml"
  [ -s "$c/jobs.yaml" ] || { echo "no job names found (seed or default-jobs.ts moved?)" >&2; exit 1; }
  chmod 0600 "$c/channels.yaml" "$c/console.yaml" "$c/jobs.yaml"; own -R sbot:sbot "$c"
  say "config/: Feishu shadow, relay/fcm/mcp off, $(grep -c 'enabled: false' "$c/jobs.yaml") jobs off"
}

prepare() {
  check_prereqs
  install_files
  # build and switch the hub's release, no restart (the unit isn't running): the cutover only has to start it
  if [ -n "$P" ]; then echo "  (dry) SBOT_DEPLOY_ENV=/usr/local/lib/sbot/deploy-hub.env sbot-deploy --no-restart --force"
  else SBOT_DEPLOY_ENV=/usr/local/lib/sbot/deploy-hub.env /usr/local/lib/sbot/sbot-deploy --no-restart --force; fi
  say "prepared: unit installed (not enabled), release built; the old core is untouched"
  sc is-active sbot-core.service || true
}

fresh() {
  check_prereqs
  install_files
  # Ensure an empty 0600 secrets.env owned by sbot exists so sbot-hub and client secret writes work out of the box.
  if [ ! -e "$P$HOME_DIR/secrets.env" ]; then
    install -m 0600 /dev/null "$P$HOME_DIR/secrets.env"
    own sbot:sbot "$P$HOME_DIR/secrets.env"
  fi
  install -m 0644 "$DEPLOY_ENV_SRC" "$P/etc/sbot/deploy.env"
  if [ -n "$P" ]; then echo "  (dry) /usr/local/lib/sbot/sbot-deploy --no-restart --force"
  else /usr/local/lib/sbot/sbot-deploy --no-restart --force; fi
  local since; since=$(date '+%Y-%m-%d %H:%M:%S')
  sc enable --now sbot-hub.service
  if [ -z "$P" ] && ! hub_up "$since"; then
    journalctl -u sbot-hub --since "$since" -o cat --no-pager | tail -n 30 >&2 || true
    echo "sbot-hub did not come up" >&2; exit 1
  fi
  if [ "$no_timer" = 0 ]; then
    sc enable --now sbot-deploy.timer
  else
    say "skipped sbot-deploy.timer (--no-timer)"
  fi
  say "fresh install complete: sbot-hub is running quietly (Feishu shadow, jobs/relay/fcm/mcp off). Check: sudo sbot status"
}

# The full import needs a running hub while the old core still runs. sbot-hub.service conflicts with sbot-core (same
# Feishu app, same proxy port), so this is a transient unit on another port, with the same account, home and env.
pre() {
  check_prereqs
  [ -f "$P$HOME_DIR/secrets.env" ] || { echo "$HOME_DIR/secrets.env missing (11 A2)" >&2; exit 1; }
  grep -q 'mode: shadow' "$P$HOME_DIR/config/channels.yaml" 2>/dev/null || { echo "channels.yaml isn't shadow: --pre only runs a quiet hub" >&2; exit 1; }
  local lark_home="$HOME_DIR/lark"
  [ -d "$OLD/lark" ] && lark_home="$OLD/lark"
  local run=(systemd-run --unit=sbot-hub-pre --uid=sbot --gid=sbot --working-directory="$APP/current" -p UMask=0077
    -p Slice=sbot.slice -p MemoryMax=1500M -E SBOT_HOME="$HOME_DIR" -E SBOT_LARK_CLI=/opt/sbot/bin/lark-cli
    -E SBOT_LARK_HOME="$lark_home" -E SBOT_NODE_GROUP=sbot-h -E SBOT_PORT="$PRE_PORT" -E LANG=C.UTF-8
    -E PATH=/opt/node/bin:/opt/sbot/bin:/usr/bin:/bin -E NODE_ENV=production /opt/node/bin/node hub/src/main.ts)
  if [ -n "$P" ]; then echo "  (dry) ${run[*]}"; return; fi
  ss -ltn "sport = :$PRE_PORT" | grep -q LISTEN && { echo "port $PRE_PORT is taken" >&2; exit 1; }
  local since; since=$(date '+%Y-%m-%d %H:%M:%S')
  "${run[@]}"
  for _ in $(seq 1 60); do
    journalctl -u sbot-hub-pre --since "$since" -o cat 2>/dev/null | grep -q '"msg":"hub up"' && { say "sbot-hub-pre up (proxy 127.0.0.1:$PRE_PORT); sbot-core untouched"; return; }
    sleep 1
  done
  journalctl -u sbot-hub-pre --since "$since" -o cat --no-pager | tail -n 20 >&2; echo "sbot-hub-pre didn't come up" >&2; exit 1
}
pre_stop() { sc stop sbot-hub-pre.service; say "sbot-hub-pre stopped"; }

hub_up() {
  local t pid
  for t in $(seq 1 90); do
    if journalctl -u sbot-hub --since "$1" -o cat 2>/dev/null | grep -q '"msg":"hub up"'; then
      pid=$(systemctl show -p MainPID --value sbot-hub); sleep 15
      [ "$(systemctl is-active sbot-hub)" = active ] && [ "$(systemctl show -p MainPID --value sbot-hub)" = "$pid" ]; return
    fi
    [ "$(systemctl is-failed sbot-hub)" = failed ] && return 1
    sleep 2
  done
  return 1
}

switch() {
  check_prereqs
  [ -f "$P/etc/systemd/system/sbot-hub.service" ] || { echo "run install.sh (prepare) first" >&2; exit 1; }
  [ -f "$P$HOME_DIR/secrets.env" ] || { echo "$HOME_DIR/secrets.env missing (11 C4)" >&2; exit 1; }
  [ -n "$P" ] || [ "$(stat -c %U "$HOME_DIR/secrets.env")" = sbot ] || { echo "secrets.env must be owned by sbot (11 C4)" >&2; exit 1; }
  # the old core's deploy settings are its defaults (no deploy.env); keep any that exist for --rollback
  if [ -f "$P/etc/sbot/deploy.env" ] && ! cmp -s "$P/etc/sbot/deploy.env" "$DEPLOY_ENV_SRC"; then
    cp -p "$P/etc/sbot/deploy.env" "$P/etc/sbot/deploy.env.core"
  fi
  # one hub per home: the one --pre started (same db, same admin socket) goes first
  if [ -n "$P" ] || systemctl is-active -q sbot-hub-pre.service; then sc stop sbot-hub-pre.service 2>/dev/null || true; fi
  sc disable --now sbot-deploy.timer sbot-backup.timer 2>/dev/null || true
  sc disable --now sbot-core.service 2>/dev/null || true
  install -m 0644 "$DEPLOY_ENV_SRC" "$P/etc/sbot/deploy.env"
  local since; since=$(date '+%Y-%m-%d %H:%M:%S')
  sc enable --now sbot-hub.service
  # the release prepare built: up means "hub up" in the journal and the same process 15 s later (as sbot-deploy checks)
  if [ -z "$P" ] && ! hub_up "$since"; then
    journalctl -u sbot-hub --since "$since" -o cat --no-pager | tail -n 30 >&2 || true
    echo "sbot-hub did not come up: install.sh --rollback (11 「退回」)" >&2; exit 1
  fi
  # then main's tip, if it moved since prepare (a no-op otherwise)
  if [ -n "$P" ]; then echo "  (dry) sbot-deploy"; else /usr/local/lib/sbot/sbot-deploy; fi
  sc enable --now sbot-deploy.timer
  say "switched: sbot-hub is live; rollback: install.sh --rollback"
}

rollback() {
  sc disable --now sbot-deploy.timer 2>/dev/null || true
  sc disable --now sbot-hub.service 2>/dev/null || true
  if [ -f "$P/etc/sbot/deploy.env.core" ]; then mv -f "$P/etc/sbot/deploy.env.core" "$P/etc/sbot/deploy.env"
  else rm -f "$P/etc/sbot/deploy.env"; fi
  sc enable --now sbot-core.service
  sc enable --now sbot-backup.timer sbot-deploy.timer
  say "rolled back: sbot-core is live again (it catches up on Feishu by itself); the hub's home is kept for a look"
}

"$mode"
