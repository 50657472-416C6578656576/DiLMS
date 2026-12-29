# ADR 001 · One studio per installation

[Decision log](README.md) · [System boundaries](../overview.md)

**Status.** The project owner has agreed to a personal LMS with independent installations. R0 proposes how to distribute the components.

**Context.** Each installation serves one owner and dozens of students in one-on-one lessons. Booking, rescheduling, charging for a lesson and refunding it must produce consistent results. Each installation must be recoverable independently.

**Decision.** Use a single modular server and PostgreSQL. Release all application operations together. Object storage, Redis for event delivery, TURN and MCP run in separate processes with minimal privileges. Give each installation its own secrets, data stores and backups. Every request must verify that the data belongs to the correct student, even in a single studio.

**Alternatives.** A shared SaaS database would require end-to-end tenant isolation and a separate process for migrating one studio. Splitting planning, practice and billing into services would complicate committing operations across those services. The benefits of either option remain unproven for the current workload.

**Cost and review.** Upgrades and backup verification become more expensive as the number of installations grows. We need a repeatable release process and a version report for each installation. Revisit this decision if independent teachers start sharing students or centralized management becomes a requirement. [Shopify Engineering](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity) describes its experience with enforceable module boundaries.
