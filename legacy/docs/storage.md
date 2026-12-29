# Private files and voice answers

The application stores object keys such as `resources/…` in the database. Django checks permissions before serving a file to a student or teacher. The client needs neither S3 credentials nor bucket URLs. Local development and isolated restore drills use the file system. Under Compose, S3 stores all uploads. The application never falls back to disk if the bucket is unavailable.

For listening exercises, the browser converts the original recording to 16-bit mono WAV at 16 kHz. The teacher's audio can be up to 10 minutes long regardless of the voice answer limit. The server supports range requests for seeking. The teacher's homework files belong to a specific assignment version. The student's files belong to a submitted attempt. If the teacher corrects the assignment, the new version retains access to the teacher's materials. Students need an active lesson, a published topic, a visible block and an active profile. The server checks access again after reading the object, before serving it. MCP has no access to recordings or attachments.

## New installation

Follow the [deployment instructions](deployment.md). The `infra/init-env.sh` script also generates the S3 settings and two independent random keys in the protected `.env` file. Keep this file separate from your backups. Use only `docker compose config --quiet` to validate the configuration.

The `objects` service runs [SeaweedFS Mini](https://github.com/seaweedfs/seaweedfs/blob/4.59/weed/command/mini.go) with a persistent `objects` volume. Only the backend connects to the isolated storage network. Keep the container ports private and keep other services off this network. On a single VPS, data and backups share a failure domain. Monitor free space and memory usage and move encrypted backups off the server.

Before the studio opens, `media_check` writes and reads a test object, checks that anonymous reads and listings are blocked and verifies that the keys for current files, recordings and snapshots of older blocks exist. You can repeat the check manually.

```sh
docker compose exec -T backend python manage.py media_check
```

Also block public ACLs and public policies at the provider level. The `resources/.dilms-check` object contains only a test string and is excluded from backups.

## Upgrading a studio that uses a file volume

Schedule a maintenance window. Keep the original release files, the protected `.env` file, the existing Compose project name and the volumes. Before replacing the source files, block external access and make a verified backup **using the previous release**. Wait for in-flight requests to finish. If you use tunnels, stop `tunnels` for the duration of the upgrade as well.

```sh
cd /opt/dilms
docker compose stop web mcp
snapshot=$(./infra/backup.sh)
./infra/restore-drill.sh "$snapshot"
docker compose stop backend
```

Install the new release in the same directory and keep the existing `.env` file. Add the storage settings to it once. If keys are already present, the script exits without replacing them.

```sh
./infra/enable-objects.sh
docker compose config --quiet
docker compose build backend web
docker compose up -d objects
docker compose run --rm --no-deps -T backend python manage.py media_import
docker compose up -d --wait backend
docker compose exec -T backend python manage.py media_check
snapshot=$(./infra/backup.sh)
./infra/restore-drill.sh "$snapshot"
docker compose up -d --wait
```

The import mounts the old `media` volume read-only. It preserves object keys and verifies the contents of each transferred object using SHA-256. Running the import again skips identical files. A content conflict, an unavailable bucket or a missing referenced file at startup stops the migration. On failure, keep external access closed, fix the cause and repeat the check. To roll back after database migrations, restore a consistent snapshot of the previous release in a separate installation. Keep the old volume until you have verified the migration.

## Backup and recovery

The commands remain `infra/backup.sh` and `infra/restore-drill.sh`. After dumping PostgreSQL, the archiver reads only files referenced by database records, including historical records, one at a time. It skips incomplete and rejected uploads and creates a portable `media.tar` archive. The drill verifies checksums, opens files referenced by the database on an isolated disk without S3 access and compares SHA-256 hashes of voice answers, listening recordings and homework files with the values in the database.

For a [full restore](deployment.md) into an empty studio, verify the checksums and load the database dump, then import the archive directly into the target bucket. For a local bucket, run `docker compose up -d objects` first. The commands also accept an archive of the old file volume. Set `SNAPSHOT` to the directory containing the verified backup.

```sh
docker compose run --rm --no-deps -T backend python manage.py media_import --archive < "$SNAPSHOT/media.tar"
docker compose up -d --wait backend
docker compose exec -T backend python manage.py media_check
```

Before reopening access, review the restored connections and revoke previous grants as described in the deployment instructions.

## Moving to external S3 storage

1. Create a separate, empty, private bucket with public access blocked. The service must support HTTPS, SigV4, path-style addressing, ListObjectsV2, GetObject, HeadObject and PutObject with `If-None-Match: *`. Grant the application permission to list this bucket, read and write `resources/*` and delete unreferenced uploads. Use separate permissions for backups.
2. Block access through the web service, MCP and tunnels and wait for writes to finish. While still using the old storage, run `SNAPSHOT=$(./infra/backup.sh)` and `./infra/restore-drill.sh "$SNAPSHOT"`. Stop `backend` and the built-in `objects` service. Keep the old keys and data for rollback.
3. In the protected `.env` file, set `COMPOSE_FILE=compose.yaml:infra/compose.cloud-objects.yaml`. Use [Compose with !override support](https://docs.docker.com/reference/compose-file/merge/#replace-value), version 2.24.4 or later. Keep the tunnels profile if it was enabled. Set `S3_ENDPOINT` to the provider's HTTPS endpoint without a bucket name or path. Set `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY` and `S3_SECRET_KEY` to the provider's values. Never pass keys as command-line arguments.
4. Run `docker compose config --quiet`. Verify that `docker compose config --services` does not list `objects`. Import the archive and check the backend using the commands in the recovery section. The database stays in place when only the storage provider changes.
5. Create and verify a new backup before running `docker compose up -d --wait`. Until writes resume, you can restore the saved `.env` and restart the previous storage service. Once the first new write occurs, rollback requires a fresh, consistent backup.
