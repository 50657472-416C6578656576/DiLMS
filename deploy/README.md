# Switch an existing VPS from V1 to V2

This kit targets an existing installation at `/opt/dilms` with PostgreSQL 17, the `dilms_private` network, Redis, TURN, the local `dilms-tunnels:latest` image, the `dilms` certificate, and the `dilms-renew` and `dilms-backup` systemd timers. Check those dependencies and both unit files on the target server before proceeding. Build the client on your workstation. Keep snapshots on the VPS.

| Component | After the switch |
| --- | --- |
| Original Compose project | Keep `db`, `redis`, `turn` and the old object store running. Stop V1 `web`, `backend`, `mcp` and `tunnels`. Avoid starting the entire original project or running `down` there. |
| New Compose project | `/opt/dilms-v2` runs separate web, backend, MCP, tunnel worker and private TLS-protected S3 services. Only web binds public ports. |
| Data | The `dilms_v2_preview` and `dilms_v2_live` databases and roles are isolated. V2 uses Redis DB 2, separate instance prefixes, its own object volume and independent secrets. |
| Backups | The existing timer runs [backup.sh](backup.sh) for V2. Completed backups go to `backups` with the same seven-day retention. The final V1 snapshot under `snapshots` is outside this rotation. |

## Before stopping V1

Read the [migration rules](../docs/architecture/migration.md). Build the client from the same clean commit as the backend and importer. Run these commands at the project root.

```sh
set -eu
npm --prefix frontend ci
npm --prefix frontend run build
dest=$(mktemp -d)
mkdir -p "$dest/src/frontend"
git archive HEAD .dockerignore backend pyproject.toml uv.lock mcp deploy \
  tools/export_v1.py legacy/apps/backend/studio | tar -xf - -C "$dest/src"
git rev-parse HEAD > "$dest/src/REVISION"
cp -R frontend/dist "$dest/src/frontend/"
(cd "$dest" && COPYFILE_DISABLE=1 tar -czf release.tgz src && shasum -a 256 release.tgz)
```

Transfer the archive over a verified SSH connection to a **new** `/opt/dilms-v2` directory with mode 0700. Verify SHA-256 and unpack the archive. Run the following commands there as the operator. Avoid printing the resolved Compose configuration with secrets. Compare the V1 source and migrations with the exporter before copying the verified revision to `V1_REVISION`.

```sh
set -eu
umask 077
cp src/deploy/{*.py,*.sh,dilms-*.conf,compose.yaml} .
cp /opt/dilms/REVISION V1_REVISION
tag=$(cut -c1-7 src/REVISION)
for service in backend web mcp tunnels; do
  docker build -f "src/deploy/$service.Dockerfile" -t "dilms-v2-$service:$tag" src
done
python3 prepare.py
cp .env.preview .env
docker compose config --quiet
docker compose up -d storage
flock -n /opt/dilms/.deploy.lock bash transfer.sh preview
docker compose up -d --wait --wait-timeout 120 web tunnels
python3 probe.py
docker compose stop web mcp tunnels backend
export_dir="$(cat .preview-verified)/work/export"
docker compose run --rm --no-deps -T -e V2_REQUEST_METRICS=0 \
  -v "$export_dir:/snapshot:ro" backend python manage.py shell --verbosity 0 < roles.py
cp .preview-verified .roles-verified
docker compose --env-file .env.live run --rm --no-deps -T -e V2_MAINTENANCE=1 \
  backend python manage.py migrate --noinput
```

Run [prepare.py](prepare.py) once. Check that the selected loopback ports are available before starting. Keep the rehearsal private. [roles.py](roles.py) checks roles, publication flags, password consistency and lesson access on the copy, then rolls back the changes. Verify that a signed client can write, read and delete a test object and that the store denies anonymous access. Check free disk space, available memory and isolation between the databases.

## Maintenance window

During the agreed window, run `bash cutover.sh` from the installation directory in a session that survives an operator disconnect. The [script](cutover.sh) checks for active lessons, stops V1 writers, takes another snapshot, verifies the import and starts V2 on loopback ports. After a successful HTTPS check and systemd reconfiguration, it binds web to the original ports. `.live-verified` records the exact path to the last verified snapshot.

If a step fails before public traffic opens, the script tries to restart V1. Check actual bindings and process health. If the connection drops during publication, first establish whether V2 could have accepted writes. Once V2 is public, keep the old database closed to the application. Reverting to it would lose new records. Users need to sign in again, reissue invitations and reconnect OAuth clients and tunnels.

## Operations

Check `docker compose ps`, run `python3 probe.py`, verify external access and inspect the systemd timers. Run `systemctl start dilms-backup.service`, verify `SHA256SUMS` and restore the dump to an isolated private database with `pg_restore --no-owner --no-acl -e`. Compare the object sizes and hashes with `media_storedobject`. After acceptance, disable login for the rehearsal role and connections to the rehearsal database.

The scheduled backup includes a PostgreSQL dump and a tar archive of immutable objects keyed relative to the instance prefix. Restore into isolated storage. Prevent reactivation of old sessions and connections before reopening traffic. The [offline studio_copy backup](../README.md#migration-and-recovery) has its own format. Store environment settings and keys separately from backups. Monitor disk space and both public and internal certificate expiry dates. Maintain an encrypted off-site backup in case the VPS is lost.
