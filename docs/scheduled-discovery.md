# Scheduled Discovery

RoleRadar exposes protected endpoints for scheduled matching-job discovery:

- `POST /api/v1/internal/schedules/discovery` starts a run and immediately returns `202` with a run ID.
- `GET /api/v1/internal/schedules/discovery/:runId` returns `RUNNING`, `COMPLETED`, or `FAILED`.
- `POST /api/v1/internal/schedules/discovery/queue` creates a durable source-scan run and enqueues one BullMQ job per active source.
- `GET /api/v1/internal/schedules/discovery/queue/:runId` returns the persisted run state plus every source's status, attempt count, and latest error.
- `GET /api/v1/internal/schedules/discovery/queue/metrics` returns aggregate BullMQ counts for waiting, active, delayed, failed, and completed jobs.
- `POST /api/v1/internal/schedules/discovery/queue/:runId/retry-failed` creates a new run containing only that run's terminally failed sources. It returns `409` when there is nothing to replay.

Set `CRON_SECRET` in the API environment. The caller must send the same value in the `x-cron-secret` header.

The queued endpoints require `REDIS_URL`. PostgreSQL remains the source of truth for run status, so completed and failed outcomes remain inspectable after Redis job history is trimmed or the API restarts. The existing daily workflow continues using the non-queued endpoint until profile-watch checks, notifications, and stale-job expiry are incorporated into the queued orchestration.

Failed-source replay creates a new run ID and new idempotent queue-job IDs. The original run is never mutated, preserving an audit trail across recovery attempts.

BullMQ provides at-least-once rather than exactly-once delivery. Before scanning, the worker checks the persisted source-run state; if that source already succeeded, the duplicate delivery is acknowledged without fetching or writing jobs again. The completion log marks this path with `skippedDuplicate: true`.

Worker throughput is bounded in two ways: `SOURCE_SCAN_CONCURRENCY` limits simultaneous scans, while `SOURCE_SCAN_RATE_LIMIT_MAX` and `SOURCE_SCAN_RATE_LIMIT_DURATION_MS` limit how quickly new scans may start. Defaults are two concurrent scans and five starts per second. Keep these conservative on free database and Redis tiers; increase them only after observing connection usage and provider responses.

`GET /health` is a process liveness check. `GET /ready` checks PostgreSQL and, when `REDIS_URL` is configured, Redis connectivity with a bounded timeout. Its JSON response reports `database` and `redis` as `reachable`, `unreachable`, or `not_configured`; any configured but unreachable dependency returns HTTP `503`.

Each run scans every active source in the database-backed ATS catalog once, normalizes and deduplicates its postings, and then evaluates newly created jobs against every owned profile. Alerts cover jobs discovered in the last six hours that are newer than the profile's previous alert, so jobs found by a user-triggered scan or an interrupted run are not missed. It separately checks each profile's due company watches. User watches remain an extra source and do not limit broad catalog discovery.

The workflow runs at `03:15 UTC` (`08:45 IST`) every day. It starts the background scan and polls the short status endpoint instead of holding one HTTP request open for the entire scan. This avoids Render proxy timeouts and prevents a failed HTTP retry from starting the full scan again. Boards are processed one at a time, Workday scans are bounded to the newest 200 postings per board, and scheduled runs do not retain every full job description in memory. Overlapping runs are prevented, source requests have bounded timeouts and retries, one failed source does not stop the remaining sources, and jobs not refreshed for 30 days are conservatively expired from recommendation feeds. Source status and each source run's ingestion counts are persisted in `JobDiscoverySource` and `JobDiscoveryRun`.

For a free deployment, this repository includes a daily GitHub Actions workflow. Add these repository secrets after deploying the API:

- `ROLERADAR_API_BASE_URL`: the public API origin, without a trailing slash.
- `ROLERADAR_CRON_SECRET`: the same value as `CRON_SECRET` in the API environment.

You can also run the workflow manually from GitHub. Do not expose the endpoint without `CRON_SECRET`.

After configuring the secrets, use **Actions -> Scheduled discovery -> Run workflow** once. The workflow prints the run ID while scanning and finally prints a JSON summary with profiles checked, jobs created or updated, failed sources, and expired jobs.
