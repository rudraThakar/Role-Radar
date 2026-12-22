# Implementation Plan: Finish Production Queue Upgrade

## Overview

Finish the existing BullMQ/PostgreSQL ingestion upgrade with operational visibility, recoverability documentation, real-service verification, and a final review. The existing scheduler remains unchanged until queued orchestration covers profile watches, notifications, and stale-job expiry.

## Architecture Decisions

- PostgreSQL remains authoritative; Redis contains disposable queue state.
- Queue operations remain behind the cron-secret-protected internal API.
- Add operational signals without introducing paid monitoring infrastructure.

## Task List

1. Expose bounded-cardinality BullMQ queue counts through a protected endpoint.
2. Record the BullMQ architecture decision and recovery procedure.
3. Verify API, Redis, worker, and PostgreSQL together using local containers.
4. Review the complete diff for correctness, security, and unnecessary complexity.
5. Patch reachable dependency advisories and enforce audit plus real queue integration in CI.
6. Verify whether the hosted scheduler can safely cut over under free-tier constraints.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Queue metrics expose internals | Medium | Protect with the existing cron secret and return aggregate counts only. |
| Redis loss strands persisted runs | Medium | Document reconciliation/replay procedure; PostgreSQL retains outcomes. |
| Scheduler cutover drops non-source work | High | Keep the current scheduler endpoint until orchestration is complete. |

## Open Questions

- None; the previously approved modular-monolith and free-tier constraints determine the remaining scope.
