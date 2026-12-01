#!/bin/bash
# Deploy main to the server now instead of waiting for its timer (it polls every few minutes anyway).
#   bash scripts/deploy.sh               deploy the tip of main
#   bash scripts/deploy.sh --ref <sha>   deploy or roll back to a commit on main
#   bash scripts/deploy.sh --status
# UT_HOST / SBOT_HOST (ssh name of the server) comes from the environment or ~/.config/ut/deploy.env (fallback ~/.config/sbot/deploy.env).
set -euo pipefail
ut_cfg="${XDG_CONFIG_HOME:-$HOME/.config}/ut/deploy.env"
sbot_cfg="${XDG_CONFIG_HOME:-$HOME/.config}/sbot/deploy.env"
HOST="${UT_HOST:-${SBOT_HOST:-}}"
if [ -z "$HOST" ]; then
  if [ -f "$ut_cfg" ]; then . "$ut_cfg"; elif [ -f "$sbot_cfg" ]; then . "$sbot_cfg"; fi
  HOST="${UT_HOST:-${SBOT_HOST:-}}"
fi
: "${HOST:?set UT_HOST/SBOT_HOST or put UT_HOST=<ssh name> in $ut_cfg}"
args=""; if [ $# -gt 0 ]; then args=$(printf ' %q' "$@"); fi
exec ssh "$HOST" "if [ -x /usr/local/lib/ut/ut-deploy ]; then sudo -n /usr/local/lib/ut/ut-deploy$args; else sudo -n /usr/local/lib/sbot/sbot-deploy$args; fi"
