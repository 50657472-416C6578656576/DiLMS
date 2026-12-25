#!/bin/sh
# A complete local checkpoint. Keep the off-host copy and its key separate.
set -eu
umask 077
cd "$(dirname "$0")/.."
root=${BACKUP_DIR:-"$PWD/backups"}
mkdir -p "$root"
exec 9>"$root/.backup.lock"
flock -n 9 || { echo 'Backup already running' >&2; exit 1; }
stamp=$(date -u +%Y%m%dT%H%M%SZ)
snapshot="$root/$stamp"
[ ! -e "$snapshot" ] || exit 1
stage=$(mktemp -d "$root/.pending.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM
# Do not let Compose consume a deployment script piped into the parent shell.
# Private uploads are immutable. Dump the DB before collecting every referenced file.
docker compose exec -T db pg_dump --username=dilms --dbname=dilms \
  --format=custom --no-owner --no-acl </dev/null > "$stage/database.dump"
docker compose exec -T backend python manage.py media_backup </dev/null > "$stage/media.tar"
(
    cd "$stage"
    test -s database.dump && test -s media.tar || exit 1
    sha256sum database.dump media.tar > SHA256SUMS
)
mv "$stage" "$snapshot"
trap - EXIT
printf '%s\n' "$snapshot"
