# ADR 0002: Use BullMQ for Source Ingestion

## Status

Accepted

## Context

RoleRadar now has many job sources but few users. A single in-process scheduled scan makes API restarts lose run state, processes unrelated sources as one failure domain, and cannot apply durable retries or backpressure. The project must remain understandable to one developer and deployable on free tiers while demonstrating production queue concepts.

ADR 0001 deferred Redis and separate workers until they solved a concrete limitation. Source ingestion has reached that point; this decision extends the modular monolith rather than replacing it with microservices.

## Decision

Use Redis and BullMQ for one `source-scan` queue, with the API and worker running as separate processes from the same monorepo.

- PostgreSQL is the source of truth for runs, per-source outcomes, attempts, and errors.
- Each active source becomes one independently retryable job.
- Workers use bounded concurrency, rate limiting, exponential backoff, jitter, and graceful shutdown.
- Stable job IDs and persisted success checks make duplicate delivery safe.
- Terminal failures remain available for explicit replay into a new run.
- The protected internal API exposes persisted run details and aggregate queue counts.

The existing daily scheduler continues using the synchronous orchestration path until profile-watch checks, notifications, and stale-job expiry have equivalent queued orchestration. This avoids an incomplete cutover.

The free hosted deployment also keeps that path because Render free instances do not include background workers. The separate BullMQ worker remains available locally and on hosting plans that provide an always-on worker; deployment documentation must state this limitation rather than representing a paid topology as free.

## Alternatives Considered

### Keep ingestion inside the API process

- Pros: no additional datastore or process
- Cons: volatile run state, weak failure isolation, no durable backpressure
- Rejected: it no longer fits the number of independent sources.

### Kafka as the task queue

- Pros: durable event log, replay, consumer groups
- Cons: operationally expensive for a personal project and a poor match for delayed retries and task lifecycle semantics
- Rejected: Kafka may later demonstrate event streaming through a transactional outbox, but it is not the job queue.

### Separate ingestion microservice

- Pros: independent deployment and scaling boundary
- Cons: duplicates contracts, deployment configuration, and operational overhead before team or traffic scale requires it
- Rejected: separate processes inside the modular monolith provide the needed isolation.

## Consequences

Positive:

- API requests no longer need to perform long source scans.
- One source failure does not stop other sources.
- Retry, replay, concurrency, backpressure, and queue saturation are visible and testable.
- PostgreSQL history survives Redis cleanup or API restarts.

Tradeoffs:

- Redis and a worker process must be operated alongside the API.
- The system provides at-least-once delivery, not exactly-once delivery.
- Free-tier connection limits constrain worker concurrency.
- Until scheduler cutover is complete, operators must avoid triggering synchronous and queued global scans simultaneously.
