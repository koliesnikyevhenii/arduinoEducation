# Runs ON THE SERVER, piped in by deploy.sh (which prepends MQTT_USER / MQTT_PASS).
# Expects the freshly unpacked sources in ~/robot/src. Not meant to be run by hand.
set -euo pipefail
# Harmless on Linux; stops Git Bash from rewriting `-p /` into a Windows path when
# this script is test-run on a Windows dev box against Docker Desktop.
export MSYS_NO_PATHCONV=1

BASE="$HOME/robot"
cd "$BASE"

# First deploy: create the server .env with random passwords. Kept outside src/ so a
# redeploy (which wipes src/) never touches it.
if [[ ! -f .env ]]; then
  gen() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-24; }
  sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(gen)/" \
      -e "s/^RABBITMQ_ADMIN_PASS=.*/RABBITMQ_ADMIN_PASS=$(gen)/" \
      src/deploy/.env.example > .env
  chmod 600 .env
  echo "created $BASE/.env with random passwords"
fi

compose() { docker compose --env-file "$BASE/.env" -f "$BASE/src/deploy/compose.yaml" "$@"; }

compose up -d --build --remove-orphans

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
HTTP_PORT="$(sed -n 's/^HTTP_PORT=//p' .env)"
echo -n "API check: "
for _ in $(seq 1 30); do
  if curl -fsS "http://localhost:${HTTP_PORT:-80}/api/telemetry/devices"; then echo; exit 0; fi
  sleep 2
done
echo "API did not answer within 60 s — see: docker compose -p robot logs api" >&2
exit 1
