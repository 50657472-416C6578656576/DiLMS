#!/bin/bash
# Called under the deployment lock. Run on the studio host. No data leaves this host.
set -euo pipefail
umask 077
cd /opt/dilms-v2
phase=${1:?expected preview or live}
case "$phase" in preview|live) ;; *) exit 2 ;; esac
old() { (cd /opt/dilms && docker compose "$@"); }
target() { docker compose --env-file ".env.$phase" "$@"; }
admin() { old exec -T db psql -v ON_ERROR_STOP=1 -Xq -U postgres -d "$@"; }
role=dilms_v2_$phase
grep -qx "DATABASE=$role" ".env.$phase"
grep -qx "DB_USER=$role" ".env.$phase"
if [ "$phase" = live ]; then
    test -z "$(old ps --status running -q web backend mcp tunnels)"
    test -z "$(target ps --status running -q web backend mcp tunnels)"
fi
mkdir -p snapshots
path=$(mktemp -d "$PWD/snapshots/$phase-XXXXXXXX")
echo "Snapshot $path"
old exec -T db pg_dump -U dilms -d dilms -Fc --no-owner --no-acl > "$path/database.dump"
if [ "$phase" = preview ]; then
    old exec -T backend python manage.py media_backup > "$path/media.tar"
else
    old run --rm --no-deps -T backend python manage.py media_backup > "$path/media.tar"
fi
(cd "$path" && test -s database.dump && test -s media.tar && sha256sum database.dump media.tar > SHA256SUMS && sha256sum -c SHA256SUMS)
copy=dilms_copy_$(openssl rand -hex 8)
admin postgres -c "CREATE DATABASE $copy"
# The temporary restore has only one reader and is never used by V1 or either running app.
cleanup() { admin postgres -c "DROP DATABASE $copy"; }
trap cleanup EXIT
admin postgres -c "REVOKE ALL ON DATABASE $copy FROM PUBLIC"
old exec -T db pg_restore -U postgres --no-owner --no-acl -e -d "$copy" < "$path/database.dump"
admin "$copy" -c "GRANT CONNECT ON DATABASE $copy TO $role; GRANT USAGE ON SCHEMA public TO $role; GRANT SELECT ON ALL TABLES IN SCHEMA public TO $role"
mkdir -m 700 "$path/work"
chown 10001:10001 "$path/work"
# The archive is opened read-only by the export container and remains private to the operator.
chown 10001:10001 "$path/media.tar"
target run --rm -T --no-deps -v "$path/work:/snapshot" -v "$path/media.tar:/source.tar:ro" \
    -v "$PWD/src:/source:ro" -e COPY_DB="$copy" -e V2_MAINTENANCE=1 backend python - <<'PY'
import os, tarfile
from pathlib import Path
os.umask(0o077)
media = Path("/snapshot/files")
media.mkdir()
with tarfile.open("/source.tar") as archive:
    for member in archive:
        if not member.isfile() or member.size > 32*1024*1024:
            raise SystemExit("Unexpected archive member")
        archive.extract(member, media, filter="data")
service = Path("/tmp/pg_service.conf")
service.write_text("[snapshot]\nhost=db\nuser=" + os.environ["V2_POSTGRES_USER"] +
                   "\ndbname=" + os.environ["COPY_DB"] + "\n")
os.environ.update(PGSERVICEFILE=str(service), PGPASSWORD=os.environ["V2_POSTGRES_PASSWORD"])
os.execv("/app/.venv/bin/python", ["python", "/source/v2/tools/export_v1.py", "--postgres-service",
         "snapshot", "--media-root", str(media), "--output", "/snapshot/export"])
PY
cleanup
trap - EXIT
chown root:root "$path/media.tar"
manifest=$(sha256sum "$path/work/export/manifest.json" | cut -d' ' -f1)
echo "$manifest" > "$path/source.sha256"
target run --rm -T --no-deps -e V2_MAINTENANCE=1 backend python manage.py migrate --noinput --verbosity 0
for action in import_v1 verify_v1; do
    target run --rm -T --no-deps -v "$path/work/export:/snapshot:ro" -e V2_MAINTENANCE=1 \
        backend python manage.py "$action" /snapshot --manifest-sha256 "$manifest" | tee "$path/$action.json"
done
cmp "$path/import_v1.json" "$path/verify_v1.json"
echo "$path" > ".$phase-verified"
