# DiLMS · A personal studio for English tutors

[![DiLMS V2 checks](https://github.com/50657472-416C6578656576/DiLMS/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/50657472-416C6578656576/DiLMS/actions/workflows/ci.yml)

DiLMS is a self-hosted learning management system for one teacher and their students. Plan a month of lessons, meet in a live classroom, assign homework, and turn mistakes and vocabulary into practice for the next lesson.

[Run locally](#run-locally) · [Connect ChatGPT](docs/chatgpt.md) · [Architecture](docs/architecture/overview.md) · [OpenAPI](contracts/openapi.json) · [Acceptance checks](acceptance.md) · [Deploy on a VPS](deploy/README.md)

![Teacher dashboard with the next lesson, today's schedule and the review queue, using sample data](docs/images/teacher-workspace.png)

**English and Russian.** Choose **RU** or **EN** in **Settings** or on the administrator’s **Overview**. Your choice follows your account across devices. Use the reset arrow to follow the studio language again. The teacher sets the default under **Settings → My studio → Default studio language**. It starts as Russian and applies to the sign-in page and accounts without a personal choice. You can also switch on the sign-in page. An existing account preference takes priority after sign-in. Save pending edits before switching. Lesson content, vocabulary practice direction and time zone stay unchanged.

| Workspace | What you can do |
| --- | --- |
| Teacher | Plan lessons, publish materials, teach over video and a shared board, review answers and track payments. |
| Student | Join a lesson, submit text, files or a recording, review vocabulary and see feedback and progress. |
| Support administrator | Check service health, manage sessions and set up integrations without access to student work. |

V2 runs from the repository root. Each studio needs its own database, private storage access and secrets. Run [V1](legacy/README.md) commands from `legacy/`. Only one version may accept writes for a studio at a time. The [VPS migration guide](deploy/README.md) covers a separate Compose project, a rehearsal, port binding and backups.

## Request flow

```mermaid
flowchart TD
    UI["React + TypeScript"] -->|HTTP /api/v2| N["Django Ninja · schemas and session"]
    N --> A["Authorization and module use case"]
    A -->|transaction| DB[(PostgreSQL)]
    A -->|authorized media| S[(Private storage)]
    A -->|after commit| R[(Redis)]
    R --> W["Channels · recheck access"]
    W -->|change signal| UI
    UI -->|audio and video| RTC["WebRTC · TURN when needed"]
    MCP["MCP · separate process"] -->|scoped grant| N
```

- The [server](backend/modules) is organized by domain. HTTP handlers accept validated schemas, identify the actor from the session and invoke a use case. Modules interact through `public.py`. Some still export ORM models. The server decides what a student may receive.
- [Workflows](backend/workflows) coordinate rules across domains, such as rescheduling a lesson when work has started or a payment has been recorded. [Shared code](backend/shared) handles types, conflicts, retries and event delivery.
- The [client](frontend/src) uses generated OpenAPI types and isolates mutable data by session and role. After a change signal or disconnect it fetches the latest authorized state. Calls have a separate signaling channel.
- [Import](backend/transfer) and [recovery](backend/recovery) run separately. Import Linter guards the boundary between these packages and production request handlers.

## Run locally

Install Python 3.13, uv and Node.js 22.12+ or 24. To start an empty studio, run the following from the repository root.

```sh
uv sync --locked --python 3.13
npm --prefix frontend ci
npm --prefix mcp ci --ignore-scripts
source .venv/bin/activate
export V2_INSTANCE=demo
export V2_SECRET_KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
export V2_SETUP_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
cd backend
python manage.py migrate --noinput
python -m uvicorn config.asgi:application --host 127.0.0.1 --port 8011 --lifespan off --no-access-log
```

In a second terminal at the repository root, run `npm --prefix frontend run dev`. Open the [web app](http://localhost:5174). Use the value of `V2_SETUP_TOKEN` from the first terminal when creating the teacher account. Keep the same `V2_SECRET_KEY` across restarts to preserve sign-ins. Remove the setup token after creating the studio. The operator approves support requests with `python manage.py approve_support CODE` in the backend directory.

Without external services, development uses SQLite and local files under `.runtime/<V2_INSTANCE>`, with single-process events. Use PostgreSQL to test concurrency. Git ignores `.runtime`. Keep secrets and storage separate even when installations run the same code.

### Compare with an existing V1 demo

If you already have the V1 demo in `legacy/.local/playground`, install the V2 dependencies and run `.venv/bin/python tools/playground.py` from the repository root. Ports 5174 and 8021 must be free. The script listens on loopback only. V1 can keep running on 5180.

On its first run the script checks the demo marker, makes a WAL-aware SQLite snapshot, imports the database and files through the standard importer, and verifies the result. Leave attachments unchanged while copying. Demo usernames and passwords carry over. V2 starts tracking last sign-in from scratch. Existing sessions and connections do not migrate. The playground starts the UI and API without an external MCP gateway or tunnel service. The dashboard shows tunnels as unconfigured. Later runs use the separate database and key under `.runtime/playground` without reimporting. Changes do not sync between the demos. Follow [migration and recovery](#migration-and-recovery) for live data.

Open the [administrator dashboard](http://admin.localhost:5174/), [teacher workspace](http://teacher.localhost:5174/) or [student workspace](http://student.localhost:5174/). Your account determines your role. Separate hostnames let you sign in as different users at the same time.

- **Teacher.** Today shows the next lesson, the schedule and the first four submissions in the review queue. In Review, select a student to inspect their work. Submitted homework and incorrect responses enter the queue. Student drafts stay private. The Monthly plan and New lesson links on a student card retain the student and month. On a phone, open Tools inside a lesson for the builder, timer and private notes.
- **Student.** My work groups active assignments, submissions, all exercises and independent practice. “I have five minutes” opens the main active assignment or vocabulary review. A link such as `#work/<lesson>/<block>` opens one homework assignment. Jump to the lesson or return to the previous set. Report notifications open the published month. Saved contains bookmarks.
- **Administrator.** Overview shows studio health, tunnels and accounts. Counts include unarchived students who have yet to register and exclude lessons in the trash. Last sign-in uses the device time zone. Ending sessions signs the selected user out in every browser. Revoke MCP access separately in My connections. Materials from chat remain drafts until a teacher assigns them.

## Connect ChatGPT

Follow the [teacher and administrator guide](docs/chatgpt.md). In Connections, copy the instructions for your chat, choose an available shared tunnel, add a personal one or connect over HTTPS. The DiLMS account holder grants access. Check the role and permissions with `get_workspace`.

The [local demo](http://teacher.localhost:5174/#connections) shows workspace and tunnel setup without asking for a key. A live connection requires V2 with HTTPS and OAuth. Teachers can complete setup without a DiLMS support administrator.

## Installation settings

Prefix each variable below with `V2_`. V2 ignores V1 environment variables. Set `V2_ENV=production` explicitly for production.

| Variables without the prefix | Purpose |
| --- | --- |
| `INSTANCE`, `SECRET_KEY`, `HOSTS`, `ORIGINS` | Unique short identifier, persistent random secret of at least 48 characters, allowed hosts and comma-separated full HTTPS origins. Each installation has its own origin. |
| `HSTS_SECONDS` | Defaults to 300 seconds for this host in production. Check HTTPS and certificate renewal before raising the value. Set to 0 if the proxy manages the header. |
| `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Dedicated PostgreSQL database. The production role needs no permission to create other databases. |
| `REDIS_URL` | Private Redis for Channels. Each installation uses its own group prefix. HTTP remains available during an event service outage. |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Use HTTPS and a private bucket with public access blocked. Restrict operations to the installation’s `v2/<INSTANCE>/` prefix. Serve files through the backend. Run `manage.py clean_staged_assets` periodically to remove unlinked objects older than a day. |
| `TURN_URLS`, `TURN_SECRET`, `RTC_RELAY_ONLY` | Comma-separated TURN URLs and a shared secret for issuing short-lived credentials. Set the relay flag to `1` to require TURN for media. Never use a test relay with loopback enabled in production. |
| `VOCABULARY_PATH` | Path to the local vocabulary suggestion database. |
| `MCP_ORIGIN`, `MCP_BACKEND`, `MCP_CLIENT_ID`, `MCP_REDIRECT_URIS` | Keep the public origin, internal gateway-to-app address, client and exact redirect URIs consistent. Start the gateway with `npm --prefix mcp start`. |
| `MCP_INTERNAL_TOKEN`, `TUNNEL_ENCRYPTION_KEY`, `TUNNEL_RESOURCE_ORIGIN` | For tunnels only. Use a distinct internal secret, a Fernet key and the resource origin. The [worker](mcp/tunnel_worker.py) needs a private network with `backend:8011`, an allowed `localhost` host and `/usr/local/bin/tunnel-client` installed. |

For production, run `npm --prefix frontend run build`. Serve `frontend/dist` from the proxy. Forward `/api/`, `/oauth/`, `/.well-known/` and `/ws/v2/` to ASGI, including WebSocket upgrades. When MCP is enabled, route `/mcp` to the gateway. Block external access to `/internal/`. Limit sign-in rates, upload sizes and request times. Overwrite `X-Forwarded-Proto` at the proxy. Omit query strings, bodies, authorization headers, WebSocket payloads and keys from logs. Revalidate HTML on every visit to pick up client releases. Legacy API requests return 410.

`GET /api/v2/health` reports `ok`, `degraded` on event delivery failure, or HTTP 503 during maintenance or a database outage. Use `X-Request-ID` and `V2_REQUEST_METRICS=1` for operation names, statuses, durations and sizes. Monitor S3 privacy, backup health and media delivery separately.

Run `python manage.py check --deploy` from the backend directory. By default, Django reports `security.W005` and `security.W021`. HSTS covers the studio host. The domain owner decides separately whether to include subdomains and enable browser preloading.

## Checks

For the full suite, use isolated PostgreSQL with permission to create test databases and a separate Redis instance. Set `V2_ENV=test` and configure both services as described above. Use fictional profiles only. See [CI](.github/workflows/ci.yml) for formatting, type checks and generated file verification.

```sh
source .venv/bin/activate
(cd backend && python manage.py test --noinput && python manage.py export_contract --check)
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix mcp test
python -m unittest discover -s mcp -p test_tunnel_worker.py
frontend/node_modules/.bin/playwright install chromium --only-shell
python tools/isolation.py
python tools/restore_drill.py
python tools/browser.py --turn "$(command -v turnserver)"
python tools/browser.py --outage-redis "$(command -v redis-server)"
python tools/browser.py --measure
```

After changing the contract, run `(cd backend && python manage.py export_contract)`, then `npm --prefix frontend run generate`. Review both diffs. `V2_MEASURE_SMOKE=1` checks the measurement harness itself. Compare versions with `python tools/draft_profile.py v1 --postgres --warmup 20 --count 200` and the same command with `v2`. These tools create uniquely named temporary databases and remove them when finished.

## Migration and recovery

1. Complete the [R11 checklist](docs/architecture/migration.md) and rehearse on a copy. Record the revision, maintenance window, recovery time objective, owners and retention rules. Exports and backups contain personal information and password hashes. Use an operator-only directory on encrypted storage. Keep the checksum separately.
2. Before the final snapshot, stop all V1 writers including background processes. Block external V2 access. On a consistent **copy** of V1, run `python tools/export_v1.py --sqlite SNAPSHOT --media-root FILES --output NEW_DIR`. Close SQLite and include WAL changes in the snapshot. For PostgreSQL replace `--sqlite SNAPSHOT` with `--postgres-service READ_ONLY_COPY` from the local service file. Export all objects under their original keys. Save the returned `manifest_sha256`.
3. Prepare an empty V2 database, apply migrations and allocate an empty object prefix. Set `V2_MAINTENANCE=1` in every process. From `backend`, run `python manage.py import_v1 NEW_DIR --manifest-sha256 HASH` and `python manage.py verify_v1 NEW_DIR --manifest-sha256 HASH` with an absolute path. Check reports, files and restricted fields before allowing writes. Repeating the same snapshot verifies the result. If objects remain after a forced interruption, recreate the isolated target with a clean prefix.
4. Before V2 writes are allowed, route traffic back to the preserved V1 on any failure. The operator decides whether to switch after successful verification. Change routing, restart V2 without maintenance mode and verify sign-in. Reissue invitations and reconnect external integrations. Keep V1 closed.
5. After the first V2 write, reverting to the old database would lose changes. Stop traffic, drain requests, stop workers and enable `V2_MAINTENANCE=1`. From `backend`, run `python manage.py studio_copy backup NEW_DIR` and save the returned hash. Restore with the same release, a compatible PostgreSQL version, an empty migrated database and empty storage. Run `python manage.py studio_copy restore NEW_DIR --manifest-sha256 HASH`. Check the data, sign-in, roles, files and absence of old sessions. Reauthorize connections. Schedule regular PostgreSQL and storage backups separately.
