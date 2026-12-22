# RoleRadar Production Ingestion Architecture

## Problem Statement

How might we make RoleRadar reliably ingest and process many job sources while remaining free-tier friendly, understandable to one developer, useful to students, and credible in system-design interviews?

## Recommended Direction

Keep RoleRadar as a modular monolith, but run its API and ingestion worker as separate processes. Use Redis with BullMQ for asynchronous work and PostgreSQL as the source of truth.

This architecture gives the project practical experience with queues, retries, backpressure, concurrency control, idempotency, and failure recovery without prematurely splitting the application into microservices. Redis earns its place by moving long-running discovery work out of API memory and into a durable, observable job-processing workflow.

```text
React Web
    |
Express API ---------------- PostgreSQL
    |                         source of truth
    | enqueue                      ^
    v                              |
Redis / BullMQ ---> Ingestion Worker
                     fetch
                     normalize
                     deduplicate
                     batch persist
                     record outcome
```

The API and worker should remain in the same monorepo and reuse the existing domain and repository logic. They are separate processes, not separate microservices.

### Responsibilities

Redis and BullMQ handle:

- Asynchronous source-scan jobs
- Bounded worker concurrency
- Retries with exponential backoff and jitter
- Delayed work and per-provider rate limiting
- Progress and failure visibility
- Dead-letter and replay workflows

PostgreSQL remains authoritative for:

- Users, profiles, discovery sources, and jobs
- Discovery-run history and source health
- Normalized job records and notifications
- Business idempotency records
- Future transactional outbox events

Redis must never become the source of truth. Queue loss or worker failure should be recoverable from persisted discovery state.

### Initial Queue Design

Start with one `source-scan` queue. Each job represents one discovery source within a persisted discovery run.

1. The scheduler creates a discovery run in PostgreSQL.
2. The API enqueues one job per eligible source.
3. Workers claim jobs with bounded concurrency.
4. Workers fetch, normalize, deduplicate, and batch-upsert jobs.
5. Each worker persists its source outcome and metrics.
6. Failed jobs retry safely; exhausted jobs remain visible for replay.
7. Run completion is derived from persisted source outcomes.

Additional queues such as `maintenance` or `notifications` should be created only when their workloads need independent retry or concurrency policies.

### Kafka Position

Kafka should not be used as the initial task queue. BullMQ better matches RoleRadar's background-job semantics and is much cheaper to operate.

Kafka can be introduced later as a focused event-streaming exercise after the queue workflow is stable. A transactional outbox could publish events such as `JobDiscovered`, `JobUpdated`, `JobExpired`, and `RecommendationInvalidated`. Consumers must be idempotent and tolerate at-least-once delivery.

Kafka does not need to run in the free hosted deployment. A local Docker-based demonstration is sufficient if its event replay, ordering, consumer-group, and schema-evolution tradeoffs are documented honestly.

## Key Assumptions to Validate

- [ ] A free Redis deployment can support the expected queue volume and connection count; verify with a representative ingestion run.
- [x] Each source scan executes and retries independently through the source-scan processor and worker integration test.
- [x] Duplicate delivery is guarded by persisted source-run state; a completed source job is skipped and covered by a processor test.
- [ ] Worker concurrency will not exhaust PostgreSQL connections; load-test with explicit connection and concurrency limits.
- [x] Failed runs remain inspectable in PostgreSQL and terminal failures can be replayed without Redis history; Redis-loss recovery is documented in the queue runbook.
- [ ] External source cadence and rate limits permit the planned ingestion behavior.

The most important assumption is idempotency. BullMQ provides at-least-once processing, so duplicate execution must produce the same final database state.

## MVP Scope

- A separately runnable worker application in the existing monorepo
- Local Redis in Docker Compose
- One BullMQ `source-scan` queue
- One independently retryable job per source
- Persisted correlation between queue jobs, sources, and discovery runs
- Bounded concurrency, configurable rate limiting, and graceful worker shutdown
- Retry with exponential backoff and jitter
- Idempotent ingestion under duplicate delivery
- Structured logs containing run, source, and queue-job identifiers
- Health checks for Redis and worker readiness
- Tests for success, retry, terminal failure, and duplicate delivery
- A short architecture decision record explaining why BullMQ was selected

## Not Doing

- **Microservices** — separate services add deployment and coordination cost without useful isolation at the current scale.
- **Kubernetes** — it conflicts with the free-tier, single-developer constraint.
- **Kafka as a task queue** — BullMQ is a better fit for scheduled background work.
- **OpenSearch immediately** — measure PostgreSQL search before adding another datastore.
- **Redis caching everywhere** — current user traffic does not justify general read caching.
- **Exactly-once delivery claims** — use at-least-once delivery with idempotent processing.
- **Many specialized queues** — begin with one queue and split only for distinct operational policies.
- **A custom queue implementation** — use BullMQ and focus effort on application reliability.

## Success Criteria

- An API restart does not lose or duplicate a discovery run.
- A worker crash causes incomplete work to retry safely.
- Processing the same source-scan job twice creates no duplicate jobs or side effects.
- One failing source does not stop other sources from completing.
- Operators can identify a failure using persisted run state and correlated logs.
- The system remains runnable locally and deployable within personal-project constraints.
