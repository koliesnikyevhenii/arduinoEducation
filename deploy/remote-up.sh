# Runs ON THE SERVER, piped in by deploy.sh (which prepends MQTT_USER / MQTT_PASS).
# Expects the freshly unpacked sources in ~/robot/src. Not meant to be run by hand.
set -euo pipefail
# Harmless on Linux; stops Git Bash from rewriting `-p /` into a Windows path when
# this script is test-run on a Windows dev box against Docker Desktop.
export MSYS_NO_PATHCONV=1

BASE="$HOME/robot"
cd "$BASE"

gen() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-24; }

# First deploy: create the server .env with random passwords. Kept outside src/ so a
# redeploy (which wipes src/) never touches it.
if [[ ! -f .env ]]; then
  sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(gen)/" \
      -e "s/^RABBITMQ_ADMIN_PASS=.*/RABBITMQ_ADMIN_PASS=$(gen)/" \
      src/deploy/.env.example > .env
  chmod 600 .env
  echo "created $BASE/.env with random passwords"
fi

# Edge proxy first: it owns port 80 and creates the shared "edge" network.
# cp (not rm + cp) keeps the files' inodes, so Caddy's bind mount sees the new content.
mkdir -p "$HOME/edge/conf/sites"
cp src/deploy/edge/Caddyfile "$HOME/edge/conf/Caddyfile"
cp src/deploy/edge/sites/*.caddy "$HOME/edge/conf/sites/"
# Portainer's first-start admin password (login: admin). Only read on its first start.
if [[ ! -f "$HOME/edge/portainer_admin_password" ]]; then
  (umask 077; gen > "$HOME/edge/portainer_admin_password")
  echo "created $HOME/edge/portainer_admin_password"
fi
docker compose -f "$BASE/src/deploy/edge/compose.yaml" up -d --remove-orphans

compose() { docker compose --env-file "$BASE/.env" -f "$BASE/src/deploy/compose.yaml" "$@"; }

compose up -d --build --remove-orphans

# Pick up Caddyfile / site changes without dropping connections.
docker compose -f "$BASE/src/deploy/edge/compose.yaml" exec -T caddy \
  caddy reload --config /etc/caddy/Caddyfile </dev/null

# The boards' MQTT user — same credentials as firmware/include/secrets.h.
# </dev/null: this script itself arrives on stdin (ssh ... bash -s), and `exec` would
# otherwise swallow the rest of it.
rmq() { compose exec -T rabbitmq rabbitmqctl -q "$@" </dev/null; }
if rmq list_users | awk '{print $1}' | grep -qx "$MQTT_USER"; then
  rmq change_password "$MQTT_USER" "$MQTT_PASS" >/dev/null
else
  rmq add_user "$MQTT_USER" "$MQTT_PASS" >/dev/null
  echo "created MQTT user $MQTT_USER"
fi
rmq set_permissions -p / "$MQTT_USER" ".*" ".*" ".*" >/dev/null

# Old images pile up with every --build.
docker image prune -f >/dev/null

compose ps
echo -n "API check (through Caddy, Host: robot.home): "
for _ in $(seq 1 30); do
  if curl -fsS -H 'Host: robot.home' http://localhost/api/telemetry/devices; then echo; exit 0; fi
  sleep 2
done
echo "API did not answer within 60 s — see: docker compose -p robot logs api" >&2
exit 1
