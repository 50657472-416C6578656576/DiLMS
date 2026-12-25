#!/bin/sh
# Exercise the actual database restore and media read path in an isolated network namespace.
set -eu
umask 077
snapshot=$(cd "${1:?Usage: restore-drill.sh BACKUP_DIRECTORY}" && pwd -P)
cd "$(dirname "$0")/.."
(cd "$snapshot" && sha256sum -c SHA256SUMS)
db_image=$(docker compose images -q db)
app_image=$(docker compose images -q backend)
: "${db_image:?No db image}" "${app_image:?No backend image}"
pw=$(openssl rand -hex 32)
drill=$(docker run --rm --detach --network none \
  --env POSTGRES_DB=dilms --env POSTGRES_PASSWORD="$(openssl rand -hex 32)" \
  --env DILMS_PASSWORD="$pw" \
  --volume "$PWD/infra/db-init.sql:/docker-entrypoint-initdb.d/dilms.sql:ro" \
  "$db_image" -c shared_buffers=16MB -c max_connections=15)
trap 'docker stop "$drill" >/dev/null' EXIT
trap 'exit 1' HUP INT TERM
tries=0
until docker exec "$drill" pg_isready -q -h 127.0.0.1 -U dilms -d dilms; do
    tries=$((tries+1))
    [ "$tries" -lt 60 ] || { echo 'Drill PostgreSQL did not start' >&2; exit 1; }
    sleep 1
done
docker exec -i "$drill" pg_restore --username=dilms --dbname=dilms \
  --no-owner --no-acl --exit-on-error < "$snapshot/database.dump"
# This temporary container has no production volume or external network access.
docker run -i --rm --network "container:$drill" --cap-drop ALL \
  --env SECRET_KEY="$(openssl rand -hex 48)" --env MEDIA_ROOT=/app/media --env MEDIA_STORAGE=filesystem \
  --env POSTGRES_DB=dilms --env POSTGRES_HOST=127.0.0.1 \
  --env POSTGRES_USER=dilms --env POSTGRES_PASSWORD="$pw" \
  --volume "$PWD/infra/verify_restore.py:/tmp/verify_restore.py:ro" \
  "$app_image" sh -ec '
      tar -C /app/media -xf -
      python manage.py migrate --check
      python manage.py shell --verbosity 0 < /tmp/verify_restore.py
  ' < "$snapshot/media.tar"
