# ADR 002 · Django Ninja and the boundary between sync and async code

[Decision log](README.md) · [Backend](../backend.md)

**Status.** The project owner has agreed to use Django Ninja. R1 will pin and verify a compatible set of dependencies.

**Context.** V1 already has Django sessions, CSRF protection, Channels, role checks, the ORM and consistent transactions. It parses input dictionaries by hand, and the client casts unknown JSON to a type of its choosing.

**Decision.** Use Django 5.2, Ninja and Pydantic for HTTP, and Django ORM and PostgreSQL for writes. The transactional handler runs synchronously. ASGI and Channels handle long-lived connections and signaling. Keep external I/O outside locks. Define response schemas explicitly at the API boundary and test actual cookie handling, CSRF, multipart requests and errors. See [Ninja response schemas](https://django-ninja.dev/guide/responses/), [Django CSRF protection](https://docs.djangoproject.com/en/5.2/howto/csrf/) and [Django async limitations](https://docs.djangoproject.com/en/5.2/topics/async/).

**Alternatives.** A custom HTTP layer would cost less at the start of the transition but would require us to maintain the schema and serialization. FastAPI with SQLAlchemy offers asynchronous sessions and would require us to rework integration with authorization, migrations and data access. [Synchronous FastAPI handlers](https://fastapi.tiangolo.com/async/) use a thread pool. [SQLAlchemy](https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html#using-asyncsession-with-concurrent-tasks) requires a separate AsyncSession for each concurrent task.

**Cost and review.** We still need to bridge sync and async code and depend on the ORM. If the R11 profile shows that threads occupied by independent I/O dominate latency, compare implementations using the same workflow, data, permissions, connection count and database. Slow SQL, long-held locks and oversized projections each need their own fixes.
