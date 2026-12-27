#!/bin/sh
# Install as /etc/letsencrypt/renewal-hooks/deploy/50-dilms after initial issuance.
set -eu
[ "${RENEWED_LINEAGE:-/etc/letsencrypt/live/dilms}" = /etc/letsencrypt/live/dilms ] || exit 0
cd /opt/dilms
docker compose exec -T web nginx -t
docker compose exec -T web nginx -s reload
