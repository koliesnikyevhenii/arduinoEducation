#!/usr/bin/env bash
# One-time preparation of the home server (Debian 12/13, amd64). Run as root:
#   sudo bash server-setup.sh [user]
# - installs Docker Engine + compose plugin from Docker's official apt repo;
# - lets [user] (default: the sudo caller) run docker without sudo;
# - caps container log size so the disk doesn't slowly fill up;
# - disables suspend/hibernate: the box is a broker the robot depends on, it must not sleep.
# Safe to re-run.
set -euo pipefail

TARGET_USER="${1:-${SUDO_USER:-}}"
if [[ $EUID -ne 0 ]]; then echo "run with sudo" >&2; exit 1; fi

apt-get update
apt-get install -y ca-certificates curl

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

if [[ ! -f /etc/docker/daemon.json ]]; then
  cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
JSON
fi

# Start now and on every boot; containers with restart: unless-stopped come back with it.
systemctl enable docker containerd
systemctl restart docker

if [[ -n "$TARGET_USER" ]]; then
  usermod -aG docker "$TARGET_USER"
  echo "added $TARGET_USER to the docker group (takes effect on the next login)"
fi

systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target

docker --version
docker compose version
echo "server setup done"
