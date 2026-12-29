# DiLMS 2.0 · Technical design

**R0 · December 26, 2026 · Draft for discussion.** The [V1 architecture](../../legacy/docs/architecture.md) describes the live version. Throughout this design, V1 refers to the behavior of the source at `62f205d`. The tables, contracts and checks below describe the R0 design. Paths reflect the move of V2 to the repository root and V1 to `legacy/`. R0 runs no migrations and leaves live installations unchanged.

## Proposed decisions

One installation serves one teacher, dozens of students and usually one active teacher–student pair. Each installation has its own users, secrets, PostgreSQL, Redis and private storage. We release the server as a single application built with Django and Django Ninja. We organize it by teaching workflow and check dependencies in CI. The main changes affect three boundaries.

1. **Content and completed work.** Questions have immutable revisions. A student answers a specific assignment. Assigning homework creates separate work and keeps the classwork history intact.
2. **Commands and reads.** One handler owns authorization, lock ordering and the atomic outcome of an operation. The UI receives a short write acknowledgment. A separate query selects the full room state for the caller’s role.
3. **Old and new installations.** We can redesign the database and HTTP API. We rehearse the migration to a separate target database on a copy and reconcile history and files before cutover. Deleting V1 data is outside the scope of this design.

## How to read this design

| Reader and question | Where to find the answer |
| --- | --- |
| Teacher · What happens to work in progress, review exercises and hidden lessons? | [Domain model and states](domain-model.md) · [Who can see what](authorization.md) |
| Developer · Where does state live and how can I change it? | [PostgreSQL and ER diagrams](database.md) · [Backend and transactions](backend.md) |
| Client developer · How do I fetch data, save input and recover it? | [API and examples](api.md) · [React](frontend.md) · [Synchronization and calls](realtime.md) |
| QA engineer · How do we verify behavior and performance? | [Standards and checks](engineering.md) · [Stages and V1 coverage](roadmap.md) |
| Operator · How do we migrate an old installation and when can we roll back? | [Migration and recovery](migration.md) |
| Architect · Why choose these boundaries and what alternatives are there? | [Architecture decision records](decisions/README.md) |

For a quick review, follow one workflow. Find the steps for assigning homework in the [domain model](domain-model.md), `assignment` and `attempt` in the [database](database.md), and a submission retry after a lost response in the [API](api.md). In [synchronization](realtime.md), check that the teacher sees only submitted work after reconnecting. In [migration](migration.md), check that classwork attempts remain classwork.

## C4 · 1. System context

Each arrow shows who initiates the interaction. Lesson participants work in a browser. Video calls and external chat integration are optional. Server maintenance access confers broader technical capabilities than a DiLMS support administrator account.

```mermaid
flowchart TB
    T["Teacher"] -->|"prepares and teaches lessons, reviews work"| S["DiLMS · Personal studio"]
    P["Student"] -->|"completes assignments, reviews vocabulary"| S
    A["Support administrator"] -->|"maintains accounts and connections"| S
    O["Installation operator"] -->|"deploys, backs up and restores"| S
    C["External chat"] -->|"MCP with user permissions"| S
    S -->|"only the requested word, on explicit request"| D["External dictionary"]
    S -->|"open link on button click"| V["External meeting"]
    S -->|"encrypted backups as configured by the operator"| B["Backup storage"]
```

If chat integration, the dictionary or the call fails, participants can still use available materials and save text answers. [Migration and recovery](migration.md) covers loss of primary storage and studio restoration separately.

## C4 · 2. Containers in one installation

In the [C4 model](https://c4model.com/diagrams), a container is a running part of the system or a data store. The SPA runs in the browser, and nginx serves its build. PostgreSQL stores committed state. Redis carries short-lived events. The server delivers private objects.

```mermaid
flowchart TB
    UI["Browser · React and TypeScript"] -->|"HTTPS and WSS"| G
    Chat["Chat"] -->|"MCP · HTTPS"| G
    subgraph Studio["Installation boundary"]
        G["nginx · TLS and static files"] -->|"/api/v2 and /ws/v2"| D["Django Ninja and Channels · ASGI"]
        G -->|"/mcp"| M["Node.js · MCP SDK"]
        M -->|"HTTP with a resource token"| D
        D -->|"SQL transactions"| P[("PostgreSQL")]
        D <-->|"Channels events"| R[("Redis")]
        D -->|"read and write objects"| F[("Private S3")]
        Op["Backup job"] -->|"consistent snapshot"| P
        Op -->|"including history"| F
        W["Optional tunnel process"] -->|"internal management"| D
        W -->|"proxies MCP"| M
    end
    UI <-->|"WebRTC · Media"| Peer["Other participant’s browser"]
    UI <-->|"when needed"| Turn["TURN"]
    Turn <-->|"relay"| Peer
```

Each studio exposes a single origin. OAuth and discovery routes lead to the Django authorization server. Internal management endpoints, the database and Redis stay private. With external S3, only the server-side storage client and the backup process cross the boundary to access storage. Tunnel permissions remain bound to the resource. MCP has no PostgreSQL, Redis or S3 credentials. Call media bypass Django.

## C4 · 3. Server application components

This diagram shows the call path. The [backend design](backend.md) details static dependencies and composition roots.

```mermaid
flowchart TD
    Web["HTTP · Django Ninja"] -->|"session and CSRF"| Auth["identity · Current actor"]
    Mcp["MCP endpoint"] -->|"token permissions"| Auth
    WS["Channels · Room and signaling"] -->|"session, Origin, participation"| Auth
    Auth -->|"command context"| C["Command handlers by module"]
    Auth -->|"read context"| Q["readmodels · Role-specific responses"]
    C -->|"decision without I/O"| Rule["Domain rules"]
    C -->|"one transaction"| Repo["ORM adapters"]
    C -->|"before the transaction"| Media["Attachment preparation"]
    Q -->|"narrow query"| DB[("PostgreSQL")]
    Repo --> DB
    Media --> Files[("S3")]
    C -->|"after commit"| E["Notification publisher"]
    E -->|"via Redis"| WS
```

Authorization continues inside each operation on the specific resource. For example, `identity` authenticates the actor, `practice` checks the assignment and `readmodels` selects permitted fields. The MCP client can use only explicitly registered operations. There is no route for arbitrary commands from a user’s chat.

## How we set priorities

| Observation in V1 | V2 decision and how to verify it |
| --- | --- |
| Across 58 Python files in `studio` excluding tests and migrations, 4 of 402 functions and methods, including nested ones, have parameter or return type annotations. Import cycles involve a group of 13 modules | Enforce strict typing from the first module and automatically restrict imports, including local imports. [Example cycle](../../legacy/apps/backend/studio/training.py#L232) |
| The [write dispatcher](../../legacy/apps/backend/studio/practice.py#L442) handles note changes, assigning work, answers and feedback. The write transaction assembles the [room](../../legacy/apps/backend/studio/views.py#L41) | Give commands explicit results. Saving a draft never queries the entire history |
| The [client](../../legacy/apps/frontend/src/types.ts#L25) requires profile fields that the [server](../../legacy/apps/backend/studio/queries.py#L50) sends only to the teacher. The call URL leaks into the teacher’s preview | Use separate role-specific schemas and test for the absence of fields in both network responses and history |
| [Retrying a vocabulary exercise assignment](../../legacy/apps/backend/studio/vocabulary_exercises.py#L73) looks up a single lesson. A fixture with two lessons produced a 500. Swapping topics and deleting the original lesson produced a 404 | Link the result to the material. Select a link to an accessible lesson separately. Cover both regressions in R7 |
| A [regular file](../../legacy/apps/backend/studio/practice.py#L188) may upload while a lock is held. A [voice answer](../../legacy/apps/backend/studio/voice.py#L77) is already prepared before locking | Use one protocol for preparation, session checks, committing references and cleanup |

These figures come from a local investigation of the baseline version. The [engineering criteria](engineering.md) describe the autosave measurement conditions and how to repeat the measurements on the production stack with synthetic data.

## R0 scope

The R0 architecture decisions are proposals for implementation in [R1–R11](roadmap.md). In R0 we can check contract consistency, data ownership, migration coverage, schemas and workflows. The respective stages will verify actual latency, migration, installation cutover, library compatibility and release readiness. New features from the “What is still needed” column of the [previous roadmap](../../legacy/docs/roadmap.md) do not automatically enter the scope of V2.
