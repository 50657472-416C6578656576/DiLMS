#!/bin/bash
# Keep the PostgreSQL dump and a verified superset of its immutable objects together.
set -euo pipefail
umask 077
cd /opt/dilms-v2
grep -qx 'INSTANCE=live' .env
grep -qx 'DATABASE=dilms_v2_live' .env
mkdir -p backups
exec 8>backups/.lock
flock -n 8
dest="backups/$(date -u +%Y%m%dT%H%M%SZ)"
test ! -e "$dest"
temp=$(mktemp -d backups/.pending.XXXXXXXX)
(cd /opt/dilms && docker compose exec -T db pg_dump -U postgres -d dilms_v2_live -Fc --no-owner --no-acl) > "$temp/database.dump"
docker compose exec -T backend python - > "$temp/media.tar" <<'PY'
import os, django, hashlib, tarfile, sys, re, io
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
django.setup()
from django.core.files.storage import default_storage
from modules.media.models import StoredObject
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
    for obj in StoredObject.objects.order_by("pk").iterator():
        if not re.fullmatch("objects/[0-9a-f]{32}",obj.object_key):
            raise RuntimeError("Unexpected object key")
        with default_storage.open(obj.object_key,"rb") as stream:
            data = stream.read(obj.size+1)
        if len(data)!=obj.size or hashlib.sha256(data).hexdigest()!=obj.sha256:
            raise RuntimeError("Object integrity mismatch")
        header = tarfile.TarInfo(obj.object_key)
        header.size = obj.size
        header.mode = 0o600
        archive.addfile(header, io.BytesIO(data))
PY
cp src/REVISION "$temp/"
(cd "$temp" && test -s database.dump && test -s media.tar && sha256sum database.dump media.tar REVISION > SHA256SUMS && sha256sum -c SHA256SUMS)
mv -T "$temp" "$dest"
echo "$dest"
