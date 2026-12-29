# ADR 004 · Commands, role-specific reads and notifications

[Decision log](README.md) · [API contract](../api.md) · [Synchronization](../realtime.md)

**Status.** Proposed in R0.

**Context.** A user may lose the acknowledgment of a submission and switch devices. Broadcasting the full state to everyone would mix teacher, student and preview fields. Assembling the entire lesson on every save would make write latency depend on the size of the history.

**Decision.** Separate command handlers from projections and keep a single database. A version guards against overwrites, and a command key prevents duplicate effects. An authorized read computes the current state. After commit, publish only a signal that something changed. Resynchronization makes up for lost signals. Record business effects such as charges, assignments and logged mistakes together with the main command.

**Alternatives.** Full CQRS with a separate read store, an event log and asynchronous projections would require rebuilding projections and checking how long access revocation takes to propagate. Returning the entire room simplifies the client but costs more for frequent writes. See [Fowler on the limitations of CQRS](https://martinfowler.com/bliki/CQRS.html) and [channel delivery guarantees](https://channels.readthedocs.io/en/stable/channel_layer_spec.html).

**Cost and review.** The client distinguishes an acknowledgment from the current state, maintains a temporary queue and detects conflicts. If guaranteed external delivery becomes a requirement, record a separate decision on a transactional queue and consumers that can safely process retries. A Redis signal does not prove delivery.
