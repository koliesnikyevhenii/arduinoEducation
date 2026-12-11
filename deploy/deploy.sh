#!/usr/bin/env bash
# Deploy (or update) the whole stack on the home server. Run from the dev PC (Git Bash):
#   deploy/deploy.sh [ssh-host]          # default host: koleso (see ~/.ssh/config)
#
# Ships the COMMITTED tree (git archive HEAD) to ~/robot/src on the server, then builds and
# starts deploy/compose.yaml there. Uncommitted changes are not deployed.
# The boards' MQTT user/password are taken from firmware/include/secrets.h.
set -euo pipefail

HOST="${1:-koleso}"
ROOT="$(git rev-parse --show-toplevel)"
SECRETS="$ROOT/firmware/include/secrets.h"

macro() { sed -n "s/^#define $1 \"\(.*\)\".*/\1/p" "$SECRETS" | tr -d '\r'; }
[[ -f "$SECRETS" ]] || { echo "missing $SECRETS (copy secrets.example.h)" >&2; exit 1; }
MQTT_USER="$(macro MQTT_USERNAME)"
MQTT_PASS="$(macro MQTT_PASSWORD)"
[[ -n "$MQTT_USER" && -n "$MQTT_PASS" ]] || { echo "MQTT_USERNAME/MQTT_PASSWORD not found in secrets.h" >&2; exit 1; }

if [[ -n "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]]; then
  echo "note: uncommitted changes are NOT deployed (shipping HEAD)" >&2
fi
echo "deploying $(git -C "$ROOT" log -1 --format='%h %s') to $HOST"

git -C "$ROOT" archive --format=tar HEAD \
  | ssh "$HOST" 'set -e; mkdir -p ~/robot; rm -rf ~/robot/src; mkdir ~/robot/src; tar -x -C ~/robot/src'

{ printf 'MQTT_USER=%q\nMQTT_PASS=%q\n' "$MQTT_USER" "$MQTT_PASS"; cat "$ROOT/deploy/remote-up.sh"; } \
  | ssh "$HOST" bash -s
