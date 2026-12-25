#!/bin/sh
# Opt-in only. Generates independent secrets for encryption at rest and the internal control route.
set -eu
cd "$(dirname "$0")/.."
umask 077
exec 8>.tunnels.lock
flock -n 8 || exit 1
test -f .env || { echo "Run infra/init-env.sh first." >&2; exit 1; }
if grep -Eq '^(TUNNEL_ENCRYPTION_KEY|TUNNEL_WORKER_TOKEN)=' .env; then
    echo "Tunnel settings already exist. Check .env without overwriting existing keys." >&2
    exit 1
fi
raw=$(openssl rand -base64 32)
encryption=$(printf '%s' "$raw" | tr '/+' '_-')
test "${#encryption}" -eq 44
worker=$(openssl rand -hex 32)
test "${#worker}" -eq 64
profiles=$(sed -n 's/^COMPOSE_PROFILES=//p' .env)
case "$profiles" in *[!A-Za-z0-9_.,-]*) echo "Check COMPOSE_PROFILES in .env." >&2; exit 1;; esac
case ",$profiles," in *,tunnels,*) ;; *) profiles="${profiles:+$profiles,}tunnels";; esac
temp=$(mktemp ./.env.tunnel.XXXXXXXX)
trap 'rm -f -- "$temp"' EXIT
sed '/^COMPOSE_PROFILES=/d' .env >"$temp"
printf '\nCOMPOSE_PROFILES=%s\nTUNNEL_ENCRYPTION_KEY=%s\nTUNNEL_WORKER_TOKEN=%s\n' "$profiles" "$encryption" "$worker" >>"$temp"
mv "$temp" .env
