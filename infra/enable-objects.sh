#!/bin/sh
# Upgrade a pre-S3 installation without touching any of its existing settings.
set -eu
cd "$(dirname "$0")/.."
umask 077
test -f .env || { echo "Run infra/init-env.sh first." >&2; exit 1; }
exec 8<.env
flock -n 8 || { echo "Another setup is running." >&2; exit 1; }
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?(S3_[A-Z_]+|MEDIA_STORAGE)[[:space:]]*=' .env; then
    echo "S3 configuration already exists. Keep the existing keys." >&2
    exit 1
fi
access=$(openssl rand -hex 10)
secret=$(openssl rand -hex 32)
test "${#access}" -eq 20 && test "${#secret}" -eq 64 || exit 1
chmod 600 .env
cat >> .env <<EOF_ENV

S3_ENDPOINT=http://objects:8333
S3_REGION=us-east-1
S3_BUCKET=dilms-media
S3_ACCESS_KEY=$access
S3_SECRET_KEY=$secret
EOF_ENV
