#!/bin/bash
# W7 dress rehearsal on the server (docs/tech/11 「彩排」): the cutover runbook's steps that don't touch live, in a FRESH
# throwaway home started from a FRESH snapshot of the live old core. Never writes the live db, config or lark store;
# Feishu stays shadow (no long connection, sends only logged); every job off.
#   rsync -a --delete --exclude .git --exclude node_modules ./ <server>:sbot-dev/w7/app/ && ssh <server> 'cd sbot-dev/w7/app && npm ci --ignore-scripts'
#   ssh <server> 'bash -s -- setup [port]' < hub/test/w7-dress.sh       snapshot + home + secrets + start, writes ~/sbot-dev/w7/dress.env
#   ssh <server> 'bash -s -- <cmd> [args]' < hub/test/w7-dress.sh
#     pick | gw [tier…] | sbot <args…> | q "<SELECT …>" | checks | start | stop | snapshot <name> | env
# Port 7829–7831 (the home's proxy). Homes stay under /srv/data/sbot/testhomes/w7-dress-<stamp>; never deleted.
set -euo pipefail
cmd=${1:?setup|pick|gw|sbot|q|checks|start|stop|snapshot|env}; shift
W=$HOME/sbot-dev/w7; SRC=${W7_SRC:-$W/app}; ST=$W/dress.env
OLD=/srv/data/sbot; NODE=/opt/node/bin/node
# the bulk key: live secrets.env doesn't have one yet (11 「等你」); the newest earlier rehearsal home that has it
BULK_FROM=${W7_BULK_FROM:-}

load() { [ -f "$ST" ] || { echo "no $ST: run setup first" >&2; exit 1; }; . "$ST"; }
as() { sudo -n -u sbot env -i PATH=/opt/node/bin:/opt/sbot/bin:/usr/bin:/bin HOME="$T" LANG=C.UTF-8 TZ=Asia/Shanghai \
  SBOT_HOME="$T" SBOT_SECRETS="$T/secrets.env" SBOT_PORT="$P" SBOT_LARK_HOME="$OLD/lark" SBOT_LARK_CLI=/opt/sbot/bin/lark-cli "$@"; }
up() { for _ in $(seq 1 60); do sudo -n grep -q '"msg":"hub up"' "$T/hub.log" 2>/dev/null && return 0; sleep 1; done; echo "hub didn't come up; tail of hub.log:" >&2; sudo -n tail -n 20 "$T/hub.log" >&2; return 1; }
start() {
  if [ -f "$T/hub.pid" ] && sudo -n kill -0 "$(sudo -n cat "$T/hub.pid")" 2>/dev/null; then echo "hub already running"; return; fi
  sudo -n sh -c ": > '$T/hub.log'; chown sbot:sbot '$T/hub.log'"
  as sh -c "cd '$T/app' && nohup $NODE hub/src/main.ts >> '$T/hub.log' 2>&1 & echo \$! > '$T/hub.pid'"
  up && echo "hub up (pid $(sudo -n cat "$T/hub.pid"), proxy 127.0.0.1:$P)"
}
stop() {
  [ -f "$T/hub.pid" ] || { echo "not running"; return; }
  local pid; pid=$(sudo -n cat "$T/hub.pid")
  sudo -n -u sbot kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 30); do sudo -n kill -0 "$pid" 2>/dev/null || { echo "stopped"; sudo -n rm -f "$T/hub.pid"; return; }; sleep 1; done
  echo "still running after 30 s" >&2; return 1
}
snapshot() {   # 11 C1: VACUUM INTO + config/ + imports/, as sbot, source read-only
  local d=$OLD/rebuild/w7/$1
  sudo -n -u sbot mkdir -p "$OLD/rebuild/w7"
  # run from the home's own copy: sbot can't read the dev account's checkout
  sudo -n -u sbot $NODE "$T/app/deploy/hub/snapshot.ts" "$OLD" "$d"
}

case "$cmd" in
  setup)
    P=${1:-7831}; case "$P" in 7829|7830|7831) ;; *) echo "port must be 7829-7831" >&2; exit 2 ;; esac
    stamp=$(date +%m%d%H%M%S)
    T=$OLD/testhomes/w7-dress-$stamp; S=$OLD/rebuild/w7/dress-$stamp
    [ -e "$T" ] && { echo "$T already exists" >&2; exit 1; }
    sudo -n mkdir -p "$T/config" "$T/app"
    sudo -n rsync -a "$SRC/" "$T/app/"
    sudo -n chown -R sbot:sbot "$T"
    snapshot "dress-$stamp"
    # the only config before --pick: Feishu shadow, every job off (a rehearsal home never acts on its own)
    printf 'feishu:\n  mode: shadow\n' | sudo -n tee "$T/config/channels.yaml" >/dev/null
    for j in dream:dream backup:backup matter_review:matter_review dream_diff:dream_diff morning:morning lens_day:lens_day \
             lens_week:lens_week lens_month:lens_month improve:improve improve_review:improve_review; do
      printf '%s:\n  every: day\n  at: "03:00"\n  do: %s\n  enabled: false\n' "${j%%:*}" "${j#*:}"
    done | sudo -n tee "$T/config/jobs.yaml" >/dev/null
    if [ -z "$BULK_FROM" ]; then
      BULK_FROM=$(sudo -n sh -c "grep -l '^BULK_AUTH=' $OLD/testhomes/w6b-*/secrets.env 2>/dev/null | sort | tail -n 1" || true)
    fi
    sudo -n $NODE "$T/app/hub/test/w7-creds.ts" "$T" ${BULK_FROM:+--bulk-from "$BULK_FROM"}
    sudo -n chown -R sbot:sbot "$T"
    printf 'T=%s\nS=%s\nP=%s\n' "$T" "$S" "$P" > "$ST"
    echo "home: $T"; echo "snapshot: $S"
    start ;;
  env) load; cat "$ST" ;;
  start) load; start ;;
  stop) load; stop ;;
  snapshot) load; snapshot "${1:?name}" ;;
  pick) load; as sh -c "cd '$T/app' && exec $NODE hub/test/w7-pick.ts '$S'" ;;
  gw) load; as sh -c "cd '$T/app' && exec $NODE hub/test/w7-gw.ts $*" ;;
  sbot) load; as sh -c "cd '$T/app' && exec $NODE hub/src/cli.ts \"\$@\"" sbot "$@" ;;
  q)    # aggregate, read-only
    load; case "${1:-}" in [Ss][Ee][Ll][Ee][Cc][Tt]\ *) ;; *) echo "SELECT only" >&2; exit 2 ;; esac
    sudo -n -u sbot $NODE -e 'const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1],{readOnly:true});for(const r of d.prepare(process.argv[2]).all())console.log(JSON.stringify(r))' "$T/db/sbot.db" "$1" ;;
  checks)   # 09 「出口」 and 「飞书 shadow」: numbers and log facts only
    load
    sudo -n -u sbot $NODE -e 'const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1],{readOnly:true});const n=(t)=>d.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;console.log(JSON.stringify({outbox:n("outbox"),push_queue:n("push_queue"),approvals:n("approvals")}))' "$T/db/sbot.db"
    sudo -n sh -c "
      echo \"channels.yaml mode: \$(grep -E '^\s+mode:' '$T/config/channels.yaml' | awk '{print \$2}' | head -n 1)\"
      echo \"shadow log lines: \$(grep -c 'shadow mode: no long connection' '$T/hub.log' || true)\"
      echo \"long connection lines: \$(grep -cE '\"msg\":\"(long connection (up|back|open))' '$T/hub.log' || true)\"
      echo \"shadow sends logged: \$(grep -cE 'shadow: (not sent|card not sent|card not patched)' '$T/hub.log' || true)\"" ;;
  *) echo "unknown: $cmd" >&2; exit 64 ;;
esac
