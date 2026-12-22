# Deployment Notes

New to deployment and hosting? Start with the [RoleRadar Deployment Handbook](RoleRadar-Deployment-Handbook.md), which explains GitHub Actions, Vercel, Render, Supabase, OAuth, CORS, secrets, debugging, and the complete RoleRadar deployment flow from first principles. A PDF version is available at [RoleRadar-Deployment-Handbook.pdf](RoleRadar-Deployment-Handbook.pdf).

RoleRadar can be hosted as two deployables:

- `apps/web`: Vite React frontend on Vercel.
- `apps/api`: Express API on Render's free web-service tier.
- Supabase: managed PostgreSQL and private resume storage. Neither deployable relies on its local filesystem for persistent data.

The checked-in free-tier deployment keeps scheduled discovery inside the API process. The BullMQ source-scan worker is a separately runnable third process for local system-design demonstrations or a host that supports an always-on worker. Render does not offer free background-worker instances, and free web services sleep after 15 minutes without inbound traffic, so `render.yaml` intentionally does not pretend that an always-on worker is free.

Do not point `.github/workflows/scheduled-discovery.yml` at the queued endpoint yet. The current scheduled endpoint also performs profile watch checks, creates notifications, and expires stale jobs; queued source scanning does not yet orchestrate those completion steps. See [scheduled-discovery.md](scheduled-discovery.md) and [ADR 0002](adr/0002-use-bullmq-for-source-ingestion.md).

The repository includes `vercel.json` and `render.yaml`, so both hosts can import the repository without duplicating build commands in their dashboards.

## Recommended Deployment Order

1. Push the repository to GitHub and make sure the `CI` workflow passes.
2. In Render, create a new Blueprint from the repository. Render reads `render.yaml` and creates `roleradar-api`.
3. Enter the secret API environment variables requested by the Blueprint. On the free tier, the build command validates the code first and then applies committed Prisma migrations to Supabase before starting the release.
4. Confirm `https://YOUR-API.onrender.com/health` returns `{"status":"ok","service":"roleradar-api"}` and `/ready` reports that PostgreSQL is reachable.
5. In Vercel, import the same repository. The root `vercel.json` builds only `apps/web` and serves it as a Vite SPA.
6. Set `VITE_API_BASE_URL` and `VITE_GOOGLE_CLIENT_ID` in Vercel, then redeploy the frontend.
7. Set the final Vercel URL as `CORS_ORIGIN` in Render and as an Authorized JavaScript origin in Google Cloud.
8. Configure the GitHub scheduler secrets described below and run the workflow manually once.

Render free web services can sleep while idle, so the first request after an idle period can be slower. Persistent data remains in Supabase and is unaffected.

The free Render plan does not support pre-deploy commands. `render.yaml` therefore runs `db:deploy` at the end of the build command, after type compilation succeeds. Move it to `preDeployCommand` only if the API is upgraded to a paid Render service.

## Environment Variables

### API

Set these on the backend host:

```env
DATABASE_URL="postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres"
JWT_SECRET="use-a-long-random-production-secret"
GOOGLE_CLIENT_ID="your-google-web-client-id.apps.googleusercontent.com"
CORS_ORIGIN="https://your-frontend-domain.vercel.app"
SUPABASE_URL="https://your-project-ref.supabase.co"
SUPABASE_SECRET_KEY="sb_secret_your-backend-only-secret-key"
SUPABASE_RESUME_BUCKET="resumes"
PORT=3000
CRON_SECRET="use-an-independent-random-scheduler-secret"
```

For local queued processing, also set:

```env
REDIS_URL="redis://localhost:6379"
SOURCE_SCAN_CONCURRENCY=2
SOURCE_SCAN_RATE_LIMIT_MAX=5
SOURCE_SCAN_RATE_LIMIT_DURATION_MS=1000
```

Start Redis and PostgreSQL with Docker Compose, then run the API and worker separately:

```bash
docker compose up -d postgres redis
npm --workspace @roleradar/api start
npm --workspace @roleradar/api run start:source-scan-worker
```

Keep `SUPABASE_SECRET_KEY` only on the backend. Never expose it through `apps/web` or any `VITE_*` variable. Supabase's legacy `service_role` key is deprecated; use the newer `sb_secret_...` key for backend operations.

`CORS_ORIGIN` can contain multiple comma-separated origins during transitions:

```env
CORS_ORIGIN="http://localhost:5173,https://your-frontend-domain.vercel.app"
```

For Prisma migrations, use Supabase's **Session pooler** connection string for `DATABASE_URL`. It uses port `5432`. Do not use the Transaction pooler URL with port `6543` and `?pgbouncer=true` for `db:deploy`.

### Web

Set these on the frontend host:

```env
VITE_API_BASE_URL="https://your-api-domain.example.com"
VITE_GOOGLE_CLIENT_ID="your-google-web-client-id.apps.googleusercontent.com"
```

`VITE_API_BASE_URL` should point to the deployed API root, without a trailing slash.

Authentication keeps the short-lived access token only in browser memory and stores the rotating refresh token in an `HttpOnly`, `Secure`, `SameSite=None`, partitioned API cookie. Cross-origin requests therefore use credentialed CORS; keep `CORS_ORIGIN` restricted to the exact frontend URL. Some privacy-focused browsers can still block cross-site cookies. For the most reliable production login, map the frontend and API to subdomains of the same custom domain (for example, `app.example.com` and `api.example.com`).

The browser stores only the CSRF proof in local storage; it is not a bearer credential and cannot refresh a session without the matching HttpOnly cookie.

## Startup Validation

The API refuses to start when required deployment configuration is missing or unsafe. Production checks include:

- PostgreSQL connection-string format.
- JWT and scheduler secrets of at least 32 characters.
- Explicit CORS origins; wildcard CORS is rejected.
- HTTPS Supabase URL and an `sb_secret_...` backend key.
- Resume bucket and valid listening port.

`GET /health` is a process liveness check. `GET /ready` also queries PostgreSQL and returns HTTP `503` while the database is unavailable.

## Google OAuth

Use one Google OAuth Web Client ID for both frontend and backend verification.

Add these Authorized JavaScript origins in Google Cloud:

```text
http://localhost:5173
https://your-frontend-domain.vercel.app
```

The current Google Identity Services flow uses the browser credential callback, so no redirect URI is required for this app flow.

## Database Migrations

Local development uses:

```bash
npm --workspace @roleradar/api run db:migrate
```

Production should use:

```bash
npm --workspace @roleradar/api run db:deploy
```

`db:deploy` runs Prisma migrations without creating new migration files.

## Scheduled Discovery

`.github/workflows/scheduled-discovery.yml` calls the deployed API every day at `03:15 UTC` (`08:45 IST`). That single run checks both the broad ATS source registry and each user's watched company portals, then expires stale jobs.

Add these repository secrets in GitHub under **Settings -> Secrets and variables -> Actions**:

```text
ROLERADAR_API_BASE_URL=https://YOUR-API.onrender.com
ROLERADAR_CRON_SECRET=the-same-value-as-the-api-CRON_SECRET
```

Open **Actions -> Scheduled discovery -> Run workflow** after deployment. The API acknowledges the scan immediately, and the workflow polls its run ID until it completes or fails. A successful run prints the scheduler's JSON summary. This avoids keeping a long request open through Render while still preventing overlapping runs.

## Manual Recovery Workflow

`.github/workflows/check-watches.yml` is intentionally manual. It connects directly to Supabase and checks watched-company portals if the hosted API scheduler is unavailable; it is not scheduled, avoiding duplicate daily ingestion.

Add these repository secrets in GitHub under **Settings -> Secrets and variables -> Actions**:

```text
DATABASE_URL
JWT_SECRET
GOOGLE_CLIENT_ID
SUPABASE_URL
SUPABASE_SECRET_KEY
SUPABASE_RESUME_BUCKET
```

The workflow installs dependencies, generates Prisma artifacts, builds the API, and runs:

```bash
npm --workspace @roleradar/api run check:watches
```

## Continuous Integration

`.github/workflows/ci.yml` runs for pull requests and pushes to `main`. It installs from the lockfile, generates Prisma Client, validates the schema, applies every migration to a clean ephemeral PostgreSQL service, type-checks, builds, and runs all unit and HTTP end-to-end tests.

## Production Smoke Test

Run this checklist after the first deployment and after authentication or persistence changes:

1. Open `/health` and `/ready` on the API; both must return HTTP `200`.
2. Register a new email/password account and sign out/in again.
3. Sign in through Google from the final Vercel domain.
4. Create two role profiles and confirm each remains isolated.
5. Upload and replace a PDF resume for one profile; confirm the object appears in the private Supabase bucket.
6. Run **Scan jobs** and confirm the request completes, source failures are reported, and only profile-matching jobs appear.
7. Save a job, mark it applied, refresh the page, and confirm the state persists.
8. Manually run the GitHub `Scheduled discovery` workflow and confirm a successful JSON summary.

If a release fails, use Render's rollback to restore the previous API deploy. Prisma migrations in this project are forward-only; fix schema failures with a new migration instead of editing an already-applied migration.

## Build Commands

API:

```bash
npm ci --include=dev
npm --workspace @roleradar/api run db:generate
npm run build:packages
npm --workspace @roleradar/api run build
npm --workspace @roleradar/api run db:deploy
npm --workspace @roleradar/api start
```

Web:

```bash
npm --workspace @roleradar/web run build
```

## Resume Storage

Resume PDFs are stored in Supabase Storage. Create a private bucket named by `SUPABASE_RESUME_BUCKET`, for example `resumes`, before testing uploads.

Supabase's Free plan currently includes 1 GB of Storage and a 50 MB max file upload size, which is enough for resume PDFs. RoleRadar's API currently limits resume uploads to 5 MB.

## Supabase Storage Setup

1. Create a free Supabase project.
2. Open Storage.
3. Create a private bucket named `resumes`.
4. Copy the project URL into `SUPABASE_URL`.
5. Copy a secret key with the `sb_secret_...` format into `SUPABASE_SECRET_KEY` on the backend only.
6. Set `SUPABASE_RESUME_BUCKET="resumes"`.
