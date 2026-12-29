# DiLMS 2.0 architecture decision log

[R0 overview](../overview.md) · [Roadmap](../roadmap.md)

Decisions marked “agreed” reflect the boundaries set by the project owner. Details marked “proposed” are subject to review. Keep each accepted decision together with the circumstances that led to it. When a decision changes, the new record links to the previous one and explains why we revisited it.

| ADR | Scope | When to review |
| --- | --- | --- |
| [001. One studio](001-installation.md) | Installation and release boundaries | R1, R11 |
| [002. Django Ninja](002-server.md) | HTTP, ORM and asynchronous processing | R1, R5, R11 |
| [003. Content and student work](003-assignment.md) | Ownership, versions and history | R3–R5 |
| [004. Commands and reads](004-contracts.md) | Retries, types, events and permissions | R1, R5–R7 |
| [005. Separate V2 environment](005-transition.md) | Separate schema and cutover | Each end-to-end workflow and R11 |
