# ADR 003 · Immutable questions and individual assignments

[Decision log](README.md) · [Domain model](../domain-model.md) · [PostgreSQL](../database.md)

**Status.** Proposed in R0.

**Context.** In V1, Block combines the prompt, answer key, visibility, homework conditions and current answer. Changing the prompt or moving work from class to homework requires special fields and manual reconstruction of the history.

**Decision.** Each Material belongs to one student and can be used in several lessons with that student. Keep the library separate from assigned content. A Block has immutable BlockRevision records. A new Assignment references the exact revision, the student and the original lesson. The origin of imported work may be unknown. Moving work to homework closes the classwork assignment. Continuing the work copies the permitted input. A new attempt never changes the links of an earlier one. A correction assigns a different revision under a new assignment ID. AnswerDraft and Attempt store states with different access rules.

**Alternatives.** Restricting each material to one lesson breaks [the existing behavior for retaining history after deletion](../../../legacy/apps/backend/studio/tests/test_lesson_trash.py#L241). A template with a shared mutable answer key would change how past work is graded. Defer adding a WorkItem entity alongside the individual Assignment until we support group assignments.

**Cost and review.** This adds relationships and requires migrating historical records. We must be able to answer four questions independently. Which question did the attempt address? Who owns it? Where did the student complete it? Is it visible today? When groups become available, move common terms into a separate group assignment while retaining individual attempt IDs.
