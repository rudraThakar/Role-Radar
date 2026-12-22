# RoleRadar

RoleRadar is a learning-first, production-style job discovery and recommendation platform.

The goal is not to use every possible technology. The goal is to build a simple, understandable, industry-level project in disciplined steps: clear domain logic, tested behavior, explainable recommendations, and a clean architecture that can grow later.

## What We Are Building

RoleRadar helps a user maintain multiple career profiles, such as `Backend SDE` and `Digital Hardware`, and receive profile-specific job recommendations from permitted official sources.

The application should eventually support:

- User accounts and multiple career profiles
- Resume upload and extracted profile suggestions
- Job ingestion from official/ATS sources
- Normalization, deduplication, classification, eligibility, and ranking
- Explainable recommendation feeds
- Saved, hidden, viewed, and applied job states
- Tests, documented architecture decisions, and reproducible local setup

RoleRadar does not apply to jobs or fill forms. It only discovers, ranks, explains, and links to original listings.

## Learning Principles

This project will be built so that each step teaches a real backend/software engineering concept.

- Domain first: eligibility, ranking, deduplication, and classification should be understandable without reading framework code.
- Vertical slices first: one useful end-to-end flow is better than many empty services.
- Tests travel with features: rules and behavior should be proven as they are added.
- Infrastructure later: Kafka, Redis, OpenSearch, and observability are introduced when the simpler version already works.
- Explainability matters: every recommendation should say why it was accepted, rejected, or uncertain.

## Architecture Direction

We will keep the architecture intentionally simple.

For the main project, RoleRadar will use:

- `apps/web`: React frontend
- `apps/api`: Node.js runtime with Express.js framework
- `packages/domain`: pure business rules
- `packages/contracts`: shared API/event types
- PostgreSQL as the source of truth
- Redis-backed BullMQ jobs with a separately runnable source-scan worker

We will not start with Kafka, OpenSearch, Kubernetes, or many microservices. Those are useful learning topics later, but they are not needed for the first strong version of this project.

The simple MVP architecture is:

```text
React Web App
     |
Node.js + Express API
     |
PostgreSQL
     |
Redis/BullMQ queue + source-scan worker
for bounded, retryable ingestion
```

This is still industry-level because it keeps strong boundaries:

- Controllers handle HTTP.
- Services coordinate workflows.
- Domain functions decide eligibility, scoring, classification, and deduplication.
- Repositories handle database access.
- Tests prove behavior.

## Current Status

The first four milestones are implemented as a working vertical slice:

- Email/password and Google authentication with rotating refresh sessions
- Multiple career profiles with separate preferences and resumes
- PDF resume storage in Supabase Storage, extraction, suggestions, and resume replacement/history
- Greenhouse, Lever, Ashby, Workday, and generic official-career-page adapters
- Daily source-first discovery into a shared job catalog, plus user-provided company watches and CSV import
- Database-backed source catalog and per-source run health metrics
- Deterministic classification, experience/location eligibility, role matching, and explainable scoring
- URL and company/title/location deduplication with conservative stale-job expiry
- Recommendation feeds with filters and saved, hidden, viewed, and applied states
- Protected GitHub Actions scheduling
- Durable BullMQ source-scan runs with retries, idempotency, rate limits, and queue metrics
- HttpOnly refresh cookies with CSRF protection, CSP/security headers, and auth rate limiting
- SSRF-safe external fetching with DNS pinning, redirect revalidation, and bounded response bodies

The repository is prepared for production operation through the checked-in Vercel and Render configurations, strict runtime validation, database readiness checks, bounded-concurrency discovery, CI migration verification, and a post-deployment smoke-test runbook. Source coverage can now be expanded through the persisted catalog without changing profile-matching behavior.

## Proposed Milestones

### Milestone 1: Domain Core

Learn: domain modeling, pure functions, TypeScript types, unit testing.

Build:

- Canonical job and career profile models
- Deterministic domain classification
- Fresher eligibility rules
- Match scoring with reasons, gaps, and evidence
- Unit tests for the rules

### Milestone 2: Express API With PostgreSQL

Learn: REST APIs, validation, persistence, migrations, authentication boundaries.

Build:

- Node.js + Express API
- PostgreSQL schema through Prisma migrations
- User registration and login
- Career profile CRUD
- Job and recommendation read APIs

### Milestone 3: First Ingestion Flow

Learn: external integration, normalization, deduplication, reliability basics.

Build:

- Greenhouse connector
- Raw job normalization
- Exact duplicate merging
- Manual or scheduled poll command
- Persisted recommendations per profile

### Milestone 4: Simple Web UI

Learn: frontend state, API integration, product workflows.

Build:

- Profile list and editor
- Recommendation feed
- Filters and search
- Save, hide, mark applied
- Open original listing

### Milestone 5: Production-Style Processing

Learn: event-driven systems, idempotency, queues, retries.

Implemented for the source-ingestion path:

- Redis/BullMQ scheduled jobs
- Retry and dead-letter handling

Kafka and a transactional outbox remain intentionally out of scope for this personal-project deployment.

### Milestone 6: Search and Observability, Optional Later

Learn: derived indexes, monitoring, load testing, operational thinking.

Build:

- OpenSearch derived index
- Reindex command
- OpenTelemetry traces
- Prometheus metrics
- k6 load tests

## Repository Layout

```text
apps/
  api/                  # Main backend API, added after domain core
  web/                  # React dashboard, added after API basics
packages/
  domain/               # Framework-independent business rules
  contracts/            # API/event schemas shared across apps
docs/
  architecture/         # System design notes
  adr/                  # Architecture Decision Records
infrastructure/
  docker/               # Local infrastructure config
tests/
  contract/             # Contract tests
  end-to-end/           # End-to-end workflow tests
```

## Development Notes

The project spec recommends `pnpm`, but this project currently uses npm workspaces to keep setup simple.

The first implementation target is the domain package because it teaches the most important system behavior without requiring Docker, databases, queues, or external services.

## Local API And Database

RoleRadar uses Supabase PostgreSQL as its source of truth and does not require a local PostgreSQL database. Create `apps/api/.env` from `apps/api/.env.example`, set `DATABASE_URL` to the Supabase Session Pooler connection string, then run:

```bash
npm --workspace @roleradar/api run db:generate
npm --workspace @roleradar/api run db:deploy
npm run build
npm --workspace @roleradar/api start
```

The API runs on `http://localhost:3000`.

For the Render and Vercel deployment order, required secrets, startup validation, CORS/OAuth setup, migrations, and the production smoke test, see [docs/deployment.md](docs/deployment.md).

Register and call an authenticated route:

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H 'content-type: application/json' \
  --data '{"email":"rudra@example.com","password":"password123","name":"Rudra"}'
```

Use the returned `accessToken` as a Bearer token for `/api/v1/profiles`.

The seed command creates:

- Demo user: `demo@roleradar.local`
- Demo password: `password123`
- `Backend SDE` and `Digital Hardware` profiles
- Sample software, hardware, embedded, and senior jobs

After login, compare:

```text
GET /api/v1/profiles/:profileId/recommendations
```

The two profiles should receive different recommendation rankings.

## Matching Defaults

Recommendations use hard filters before scoring:

- Jobs requiring more experience than the profile has are not shown.
- Jobs outside the profile's preferred locations are not shown when a concrete location is available.
- Country-restricted remote jobs are treated as jobs in that country, not globally remote jobs.
- Remote jobs require the profile to allow remote work.
- Jobs must match both the active profile domain and at least one preferred role when roles are configured.

For example, an India-focused fresher profile will not see USA jobs by default. To opt in, enable `Include international roles` and add `USA` or a specific USA city to that profile's preferred locations.

## Discovery And Job Lifecycle

Every daily run scans each active ATS board once and stores normalized postings in a shared catalog. Recommendation reads then classify and filter that pool independently for each profile. A software profile therefore sees software-role matches, while a hardware, mechanical, civil, data, embedded, or research profile sees its own matches from the same stored pool.

Source calls use timeouts and bounded exponential retries. External targets are restricted to public HTTP(S) addresses, DNS results are pinned to the connection, and every redirect is revalidated to prevent SSRF. ATS JSON responses are limited to 8 MB, generic pages to 2 MB, and detail pages to 400 KB so one source cannot exhaust a small worker's memory. Greenhouse uses its lean listing response rather than downloading every full job description. Workday pagination is bounded at the newest 200 listings per board and listing records are enriched from detail endpoints where available. Scheduled scans retain metrics rather than every full job description in memory. Oversized sources fail independently and remain visible in source-run metrics and Render logs. Tracking parameters are removed from URLs, and duplicates are merged using canonical URL followed by normalized company, title, and location. Each source run records fetched, normalized, created, updated, failed, and error metrics. Existing jobs keep their original discovery time when refreshed. Jobs that have not been refreshed for 30 days are hidden as expired instead of being deleted.

See [docs/scheduled-discovery.md](docs/scheduled-discovery.md) for the one-time deployment and GitHub secret configuration needed to make daily discovery operational.
See [docs/job-sources.md](docs/job-sources.md) for connector coverage, source limitations, and the policy for adding new job platforms.

## Resume Metadata

The API currently supports resume metadata per profile:

```text
GET   /api/v1/profiles/:profileId/resumes
POST  /api/v1/profiles/:profileId/resumes
PATCH /api/v1/profiles/:profileId/resumes/:resumeId/activate
```

Uploaded PDFs are handled in memory by the API, uploaded to Supabase Storage, recorded with a SHA-256 checksum, parsed for text extraction, and stored with extraction status on the resume row. The API does not write resume files to local disk.

Set these backend-only variables before testing resume uploads:

```env
SUPABASE_URL="https://your-project-ref.supabase.co"
SUPABASE_SECRET_KEY="sb_secret_your-backend-only-secret-key"
SUPABASE_RESUME_BUCKET="resumes"
```

## Deployment checklist (Vercel + Render)

- Vercel: set `VITE_API_BASE_URL` to the Render URL (no trailing slash), then redeploy. Vite inlines it at build time.
- Render: set `CORS_ORIGIN` to the exact Vercel origin, e.g. `https://your-app.vercel.app` (comma-separate extra origins).
- Render free instances sleep when idle; the web app retries reads and pings `/health` on load to wake the API.
- Job scans run in the background (`POST /profiles/:id/discovery/runs`, poll `GET .../runs/:runId`).
- After changing classification rules, run `npm --workspace @roleradar/api run reclassify` (the Render build does this).
