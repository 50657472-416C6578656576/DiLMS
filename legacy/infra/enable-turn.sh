#!/bin/sh
# Configure the optional single-node TURN relay. No service is restarted here.
set -eu
cd "$(dirname "$0")/.."
umask 077
exec 8>.tunnels.lock
flock -n 8 || exit 1
test -f .env || { echo "Run infra/init-env.sh first." >&2; exit 1; }
if grep -Eq '^RTC_(TURN_SECRET|TURN_URLS|RELAY_ONLY)=' .env; then
    echo "RTC settings already exist. Check .env before changing the relay." >&2
    exit 1
fi
host=$(sed -n 's/^SITE_HOST=//p' .env)
case "$host" in *[!A-Za-z0-9.-]*|'') echo "Expected a public IPv4 address or host name in SITE_HOST." >&2; exit 1;; esac
profiles=$(sed -n 's/^COMPOSE_PROFILES=//p' .env)
case "$profiles" in *[!A-Za-z0-9_.,-]*) echo "Check COMPOSE_PROFILES in .env." >&2; exit 1;; esac
case ",$profiles," in *,turn,*) ;; *) profiles="${profiles:+$profiles,}turn";; esac
secret=$(openssl rand -hex 36)
test "${#secret}" -eq 72
temp=$(mktemp ./.env.turn.XXXXXXXX)
trap 'rm -f -- "$temp"' EXIT
sed '/^COMPOSE_PROFILES=/d' .env >"$temp"
printf '\nCOMPOSE_PROFILES=%s\nRTC_TURN_URLS=turn:%s:3478?transport=udp,turn:%s:3478?transport=tcp\nRTC_TURN_SECRET=%s\nRTC_RELAY_ONLY=1\n' "$profiles" "$host" "$host" "$secret" >> "$temp"
mv "$temp" .env
