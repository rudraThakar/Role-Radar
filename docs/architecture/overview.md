# Architecture Overview

RoleRadar will use a simple layered architecture. The aim is to make the project easy to understand while still following strong industry habits.

## MVP Architecture

```text
apps/web
  React UI
    |
apps/api
  Express routes/controllers
  application services
  repositories
  background jobs
    |
PostgreSQL

packages/domain
  classification
  eligibility
  ranking
  deduplication

packages/contracts
  shared request/response types
```

The backend can start as one deployable app. Background work, such as polling job sources and recalculating matches, can run from the same backend process or a simple worker command. We only split it later if the project genuinely needs it.

## Layer 1: Domain Core

The domain core contains framework-independent rules:

- Job classification
- Eligibility checks
- Match ranking
- Deduplication fingerprints
- Recommendation explanations

This code should not import NestJS, Prisma, React, Kafka, Redis, or OpenSearch.

## Layer 2: Application API

The API coordinates users, profiles, resumes, jobs, and recommendations.

Initial responsibilities:

- Authentication
- Profile management
- Resume metadata
- Job/recommendation reads
- User job states such as saved, hidden, viewed, and applied

## Layer 3: Persistence

PostgreSQL is the source of truth.

Initial persistence should cover:

- Users
- Sessions or refresh tokens
- Career profiles
- Skills
- Resumes
- Companies
- Jobs
- Job locations
- Job source records
- Job matches
- User job state

## Layer 4: Ingestion

The current connectors support permitted Greenhouse, Lever, Ashby, Workday, and selected official HTML career pages. A database-backed source catalog controls which boards are scanned.

The ingestion path should:

- Scan each global source once per scheduled run
- Keep user-added company watches as profile-specific extra sources
- Poll with timeouts
- Normalize external records
- Store raw source metadata
- Deduplicate exact matches
- Record source health and run metrics
- Match the shared job pool independently for active profiles

## Layer 5: Optional Later Distributed Processing

After the MVP works, processing can be separated through events if we want to learn that architecture.

Planned additions:

- Kafka event contracts
- Transactional outbox
- Idempotent consumers
- Redis/BullMQ for delayed operational jobs
- OpenSearch as a derived search index
- OpenTelemetry, Prometheus, and Grafana
