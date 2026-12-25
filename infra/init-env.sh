#!/bin/sh
# One-time bootstrap. Never source this file, print credentials or replace an existing .env.
set -eu
cd "$(dirname "$0")/.."
host=${1:?Usage: init-env.sh HOST [HTTPS_PORT]}
port=${2:-443}
case "$host" in
  .*|-*|*[!a-zA-Z0-9.-]*) echo "Expected a host name or IPv4 address" >&2; exit 1 ;;
esac
case "$port" in
  0*|*[!0-9]*|??????*|80) echo "Invalid HTTPS port" >&2; exit 1 ;;
esac
[ "$port" -le 65535 ] || exit 1
secret=$(openssl rand -hex 48)
token=$(openssl rand -hex 32)
admin=$(openssl rand -hex 32)
app=$(openssl rand -hex 32)
umask 077
set -C
cat > .env <<EOF_ENV
SITE_HOST=$host
HTTPS_PORT=$port
SECRET_KEY=$secret
SETUP_TOKEN=$token
POSTGRES_ADMIN_PASSWORD=$admin
POSTGRES_PASSWORD=$app
WEB_DOCKERFILE=infra/web.Dockerfile
EOF_ENV
./infra/enable-objects.sh
