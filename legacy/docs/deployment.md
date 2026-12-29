# Deploying a single studio

The pilot uses nginx, Django/ASGI, a Node.js MCP server, PostgreSQL 17, Redis and private [S3 storage](storage.md). The installation exposes HTTP for certificate validation and HTTPS for the site. PostgreSQL, Redis, MCP and Uvicorn have no published ports. The database and built-in storage use separate named Compose volumes. Redis stores transient events.

## Prerequisites

You need a supported Linux distribution, Docker Engine with Compose v2, OpenSSL, flock and Certbot. Run the following commands on the server in the V1 project directory. The examples use `/opt/dilms`. Only the server administrator should have write access to the code and maintenance scripts. Give each installation its own directory, Compose project name, secrets and storage.

Set `SITE_HOST` to a public domain name or IPv4 address without a scheme or port. HTTP-01 validation requires access to port 80. For HTTPS, use port 443 or another available TCP port. Cookies are shared across ports on the same host, so keep the studio and untrusted applications on separate hostnames or IP addresses.

```sh
cd /opt/dilms
./infra/init-env.sh "$SITE_HOST" 443
install -d -m 755 /var/www/letsencrypt
docker compose config --quiet
docker compose build
docker compose up -d --no-deps web
```

The script creates `.env` once with mode 0600. To use a different HTTPS port, pass it as the second argument. The file contains separate passwords for the PostgreSQL administrator and application role, a Django key and a one-time setup secret. Store a backup of this file securely. Keep the full output of `docker compose config` out of logs.

If the server has limited resources, you can build the frontend in advance. On your workstation, run `npm ci` and `npm run build` in `apps/frontend/` using Node.js 22. Copy `dist/` to the corresponding directory on the server and set `WEB_DOCKERFILE=infra/web-prebuilt.Dockerfile` in the server's `.env` before building the image. Repeat this for every frontend release. nginx serves the built frontend. The MCP container runs Node.js separately with either frontend build method.

### Connecting a chat client

Include `apps/mcp/` with its source and lockfile, along with `infra/mcp.Dockerfile`, in the release. The `mcp` service derives its public address from `SITE_HOST` and `HTTPS_PORT`. Direct connections require no separate OpenAI keys. Keep port 8011 and the internal `/api/mcp/execute/` route private. After startup, check `/.well-known/oauth-protected-resource/mcp` over HTTPS. The `resource` field must match the external `/mcp` URL. Create new connections if the address changes.

OAuth grants permissions only after confirmation in the browser. See the [teacher's guide](ai.md). Ending browser sessions and revoking MCP keys are separate operations. If you lose a device, revoke its connections in your account.

### OpenAI tunnels

An optional Compose profile handles up to four connections for one studio. It is disabled by default. It requires working HTTPS for the studio, access to that address from the container and outbound HTTPS access to OpenAI. You can keep the existing ports and VPN settings. Finish the TLS setup first.

```sh
./infra/enable-tunnels.sh
docker compose config --quiet
docker compose build backend tunnels
docker compose up -d --wait backend mcp web tunnels
docker compose ps
```

The script adds the `tunnels` profile and two random secrets to the protected `.env` file once. If other profiles are already in use, combine the names in a comma-separated list and preserve the existing settings. Keep `TUNNEL_ENCRYPTION_KEY` unchanged during upgrades. Without it, you cannot decrypt existing keys in the database. `TUNNEL_WORKER_TOKEN` protects internal synchronization. Block external access to `/internal/`.

1. In [OpenAI Platform](https://platform.openai.com/settings/organization/tunnels), select your organization, create a tunnel and link it to the intended ChatGPT workspace. Managing tunnels requires Tunnels Read and Manage permissions. For a personal account, select your personal organization. Check each user's permissions separately.
2. Create a [dedicated restricted project key](https://platform.openai.com/settings/organization/api-keys) with Tunnels Read and Use permissions. Never use an administrative key. Check terms and availability with your OpenAI organization.
3. Open **Support panel → OpenAI tunnels → Add tunnel**. Enter the name, ID and key. Each client receives only its own key through the environment. PostgreSQL stores the key in encrypted form. UI responses and logs exclude secrets.
4. Refresh the status after a minute. “Connected” requires a ready application and a recent successful poll of OpenAI. Then [test the connection from ChatGPT](ai.md#remote-connection). Transport readiness alone does not confirm authorization. To rotate the key, save the new one, wait for the connection and revoke the old key on the Platform.
5. Disabling or deleting a tunnel stops polling at the next synchronization, usually within a few seconds. If the client loses contact with Django, it stops after a 20-second grace period. Controls in DiLMS affect only this installation. To disconnect completely, also revoke the connections in your account, delete the tunnel and revoke its key on the Platform.

The [OpenAI v0.0.23 client](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) runs without access to the Docker socket or database, external ports or a web console. Linux amd64 and arm64 images support SHA-256 verification. The installation specifies the MCP address. OAuth permits forwarding machine requests to discovered endpoints only on the same HTTPS origin. Sign-in and consent open in the browser on the studio site. If the client sends a rewritten resource, it must exactly match `TUNNEL_RESOURCE_ORIGIN/v1/mcp/<id>` for an enabled ID in this installation. The default origin is `https://api.openai.com`. Check the provider's actual address before changing it. Keep audience validation strict. Direct connections retain the studio's own address.

For diagnostics, run `docker compose logs --since 5m web mcp tunnels`. The nginx log shows the stage, method and status. It omits bodies, IP addresses, headers and OAuth parameters. In the standard configuration, a single Django process holds the manager status in memory. Horizontal scaling requires a shared cache. One manager instance is sufficient on a single server.

## Initial certificate and renewal

Until a certificate is available, nginx serves only HTTP-01 challenge files publicly. An `unhealthy` status for the web service is expected at this stage. An IP certificate requires [Certbot 5.4 or later with support for short-lived certificates](https://letsencrypt.org/2026/03/11/shorter-certs-certbot/). Run **one** of the following commands as appropriate. Set `SITE_HOST` in the shell as well.

```sh
# Public IPv4 address
certbot certonly --webroot -w /var/www/letsencrypt --cert-name dilms \
  --preferred-profile shortlived --ip-address "$SITE_HOST"

# Alternatively, a domain whose A record points to the server
certbot certonly --webroot -w /var/www/letsencrypt --cert-name dilms -d "$SITE_HOST"
```

The certificate name `dilms` determines the fixed path `/etc/letsencrypt/live/dilms/`. Check that the name is available before the first issuance. If DNS includes an AAAA record, IPv6 routing to the validation port must work. The supplied nginx configuration listens on IPv4 by default.

```sh
docker compose up -d --force-recreate --wait web
install -D -m 0755 infra/reload-cert.sh /etc/letsencrypt/renewal-hooks/deploy/50-dilms
certbot renew --cert-name dilms --dry-run
docker compose ps
curl --fail --show-error "https://$SITE_HOST:${HTTPS_PORT:-443}/api/health/"
```

For a nonstandard port, also set `HTTPS_PORT` in the shell before running the curl check. The first restart of web activates the TLS configuration. Check the host's `certbot renew` schedule. For a six-day IP certificate, check for renewal at least twice daily and monitor the expiration date. After renewal, Certbot runs a script that validates and reloads the nginx configuration. If the installation path differs from `/opt/dilms`, update the directory in the installed hook.

## First sign-in

Before setup, the home page already offers sign-in and two independent registration flows. The teacher needs the setup secret. The support administrator needs approval from the server.

1. In your browser, select **Create administrator account → Request access**. On the server, run the following command from the project directory, replacing `CODE` with the number from your own tab. Never approve someone else's request.

   ```sh
   docker compose exec backend python manage.py approve_admin CODE
   ```

2. In the same browser profile, click **Check access** and choose a username and password. Approval is tied to this session and lasts up to 24 hours. If the browser loses its cookie, submit and approve a new request. Each approval replaces the previous one. Once the account exists, the server rejects a second registration.
3. If the teacher has yet to register, click **Get teacher link** and share the link privately with the teacher. The teacher opens it on their device and sets their own sign-in credentials. This one-time link works until the studio is created. To revoke it earlier, replace `SETUP_TOKEN` with a new random secret and restart the backend.

You can also register the teacher first. Click **Set up studio** on the home page and enter `SETUP_TOKEN` from the protected `.env`, or open a link of the form `https://HOST[:PORT]/#setup/TOKEN`. The URL fragment stays out of nginx request logs. Keep it private, including in screenshots. Once the teacher registers, clear the token in `.env` and run `docker compose up -d --wait backend`. Registered users retain their permissions.

## Release and verification

On the first upgrade from disk storage, [migrate the media files](storage.md) before opening the site. The old volume will be mounted read-only. Verify that the application user inside the image can read the code and static files. Keep secrets and backups outside the build context.

1. Save the previous version and run a backup.
2. Update the code and any prebuilt static assets. Review migration changes.
3. Run `docker compose build --pull` and `docker compose up -d --wait`. Migrations run before a single Uvicorn instance starts.
4. Check `docker compose ps`, the `/api/health/` response, sign-in, opening a lesson from two accounts, saving an answer and access to a private attachment. For diagnostics, use `docker compose logs --tail 100 backend`.
5. Revert to the previous code only if the schema is compatible. If the migration is incompatible, first restore the backup in a separate installation.

Editing `.env` alone will not change PostgreSQL passwords. Role initialization runs only on an empty volume. For an existing installation, change the role password in PostgreSQL and the server configuration together.

## Backup and restore drill

```sh
snapshot=$(./infra/backup.sh)
./infra/restore-drill.sh "$snapshot"
```

The first command writes a PostgreSQL dump, an archive of private files and checksums to `backups/<UTC-timestamp>/`. Use the `BACKUP_DIR` environment variable to choose another directory. The database dump precedes the file copy. Keep attachment cleanup and migrations paused while copying. The archive may contain immutable files added after the database snapshot, with no corresponding references in the dump.

The second command verifies the checksums and restores the dump into a separate temporary PostgreSQL instance without external network access. A disposable application container unpacks the files into its own layer, checks migrations, reads the studio tables and opens current attachments and files from previous block versions. A missing or empty file fails the drill. Live volumes stay unmounted. The drill requires the images from the running Compose project and enough space for the restored copy. Retain access to the application version that matches the dump schema.

**A local backup cannot protect against loss of the VPS.** Before working with real students, automate encryption and off-site transfer to storage selected by the owner, set a retention limit and monitor the last successful run. Store the decryption key and `.env` separately. Limit the growth of the backup directory. Repeat the restore drill after schema changes and on a regular schedule.

### Off-site backup option in Yandex Cloud

This is a proposed setup. The `backup.sh` script does not upload anything from the installation.

1. The pilot can stay on the VPS. For the off-site copy, provision a private Yandex Object Storage bucket with versioning and [Object Lock](https://yandex.cloud/ru/docs/storage/concepts/object-lock). Allow the uploader to write without permission to delete versions or manage policies. Store the recovery key off the server. Configure separate read access for restores.
2. Transfer encrypted snapshots of the database, files and checksums. Record the code version and snapshot time. Initially, aim to lose at most one hour of changes. Keep hourly restore points for the last 24 hours and one daily point for 30 days. Align the lock period and cleanup rules with both retention periods. Monitor upload completion and the age of the latest usable backup independently of the VPS.
3. Before onboarding students and monthly thereafter, download a backup into a separate environment, decrypt it, run `restore-drill.sh` and test sign-in and attachments. Measure the time until the studio is ready. The target is four hours. Separately verify access to the key and a protected copy of `.env` in the event of complete server loss.
4. For a full migration, provision a new virtual machine with a supported OS and verify the backup before switching the address. If needed, [Managed Service for PostgreSQL](https://yandex.cloud/ru/docs/managed-postgresql/concepts/backup) supports point-in-time database recovery. Configure a TLS connection and adapt Compose and the scripts that currently expect a local database container. Restore lesson files separately. At cutover, stop writes on the old installation, transfer a final backup, verify the new studio and only then reopen access. Keep the old installation read-only for rollback until verification is complete.

### Restoring to a clean installation

Use a trusted archive and a separate project with **empty** volumes. Prepare the previous code version and securely restore the settings. Set `SNAPSHOT` to the absolute path of the unpacked backup. Never run these commands against the production database. For [external S3](storage.md), specify a separate, empty, private bucket and its credentials before starting. Never use the original bucket from the saved `.env` for a drill.

```sh
(cd "$SNAPSHOT" && sha256sum -c SHA256SUMS)
docker compose build
docker compose up -d --wait db redis
if docker compose config --services | grep -Fxq objects; then docker compose up -d objects; fi
docker compose exec -T db pg_restore -U dilms -d dilms --exit-on-error \
  --no-owner --no-acl < "$SNAPSHOT/database.dump"
docker compose run --rm --no-deps -T backend python manage.py media_import --archive < "$SNAPSHOT/media.tar"
docker compose up -d --wait backend
```

If the backup includes tunnels, disable them in the restored database **before starting web and tunnels**. Check saved keys and permissions on the Platform and replace outdated keys before re-enabling the tunnels.

```sh
docker compose exec -T backend python manage.py shell -c 'from studio.models import OpenAITunnel; OpenAITunnel.objects.update(enabled=False)'
```

Then configure TLS, restrict access to administrators and verify the history, sign-ins and file privacy. Revoke stale invitations and sessions from the backup before granting students access.

Before opening the restored server, also revoke MCP connections and pending authorization codes from the backup. This prevents a key revoked after the snapshot from becoming valid again. For a schema version with MCP support, run this command **only on the restored copy** and reconnect the clients.

```sh
docker compose exec -T backend python manage.py shell -c 'from studio.mcp_models import McpConnection, OAuthCode; OAuthCode.objects.all().delete(); McpConnection.objects.all().delete()'
```
