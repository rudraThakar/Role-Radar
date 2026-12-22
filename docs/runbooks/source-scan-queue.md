# Runbook: Source Scan Queue Degraded

## Questions this runbook answers

1. Is work accumulating faster than workers process it?
2. Which persisted run and source failed, and why?
3. Can failed work be replayed safely after Redis or a provider recovers?

## First checks

1. Call `GET /ready`. PostgreSQL and configured Redis must both be `reachable`.
2. Call `GET /api/v1/internal/schedules/discovery/queue/metrics` with `x-cron-secret`. Increasing `waiting` or `delayed` with `active: 0` usually means no healthy worker is consuming.
3. Call `GET /api/v1/internal/schedules/discovery/queue/:runId`. Inspect source status, attempts, and `lastError` in PostgreSQL-backed history.

## Recovery

- If Redis is unavailable, restore it first and restart the worker. Do not delete PostgreSQL run rows.
- If a provider was temporarily unavailable, call `POST /api/v1/internal/schedules/discovery/queue/:runId/retry-failed`. This creates a new run for terminal failures and preserves the original audit record.
- If jobs remain `QUEUED` or `RUNNING` after Redis data loss, start a new full queued run. Stable source URLs and persisted success checks prevent duplicate job records and completed source jobs are skipped on duplicate delivery.
- Do not run the legacy scheduled endpoint and a full queued run concurrently.

## Escalation

For this personal project, stop automated discovery and inspect worker JSON logs by `runId`, `sourceId`, and `queueJobId` before changing database state manually.
