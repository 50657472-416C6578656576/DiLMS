# ADR 005 · Parallel development and migration with a write freeze

[Decision log](README.md) · [Migration](../migration.md)

**Status.** The project owner has agreed that the database and API may change. R0 proposes the migration sequence. Switching a live installation requires a separate decision at release time.

**Context.** The assignment schema and write contract are incompatible with V1. Each installation belongs to one teacher. Preserving history and private attachments takes priority over uninterrupted writes during the upgrade.

**Decision.** Implement V2 workflows in a separate application with its own database, keys, media and environment. The live V1 installation remains the sole source of writes until migration. Rehearse the import, disable write endpoints, take a consistent snapshot and verify the result. Switch the client and API for one installation together. Keep the old environment read-only. Once V2 accepts new writes, simply restoring the old route is no longer safe.

**Alternatives.** A sequence of compatible migrations is attractive when upgrades must run without downtime. Dual writes to two databases with object storage would require resolving discrepancies for every command. Maintaining two public APIs for an extended period would double the number of role-specific contracts.

**Cost and review.** Two implementations coexist during the transition. Record every new V1 change in the mapping and cover it with a V2 regression test. Recheck the source schema version before proceeding with migration. If the measured migration time exceeds the agreed window, revisit the plan before taking the live studio offline.
