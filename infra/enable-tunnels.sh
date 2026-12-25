#!/bin/sh
# Opt-in only. Generates independent secrets for encryption at rest and the internal control route.
set -eu
cd "$(dirname "$0")/.."
umask 077
exec 8>.tunnels.lock
flock -n 8 || exit 1
test -f .env || { echo "Run infra/init-env.sh first." >&2; exit 1; }
if grep -Eq '^(TUNNEL_ENCRYPTION_KEY|TUNNEL_WORKER_TOKEN|COMPOSE_PROFILES)=' .env; then
    echo "Tunnel settings or Compose profiles already exist. Check .env without overwriting existing keys." >&2
    exit 1
fi
raw=$(openssl rand -base64 32)
encryption=$(printf '%s' "$raw" | tr '/+' '_-')
test "${#encryption}" -eq 44
worker=$(openssl rand -hex 32)
test "${#worker}" -eq 64
chmod 600 .env
printf '\nCOMPOSE_PROFILES=tunnels\nTUNNEL_ENCRYPTION_KEY=%s\nTUNNEL_WORKER_TOKEN=%s\n' "$encryption" "$worker" >> .env
