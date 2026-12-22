---
title: "Deploying RoleRadar: A Beginner's Handbook"
subtitle: "GitHub, CI/CD, Vercel, Render, Supabase, OAuth, CORS, and production operations"
author: "RoleRadar Project"
date: "October 2026"
toc: true
toc-depth: 3
numbersections: true
---

# How to use this handbook

This guide teaches the deployment concepts behind RoleRadar and records the exact architecture and process used by this project. Read Chapters 1 through 4 once for the mental model. Use the later chapters as a runbook when deploying or debugging.

Dashboard labels change over time, but the underlying ideas stay stable. Never paste a real secret into documentation, source code, screenshots, chat messages, issues, or commit history.

## What you will learn

- What deployment and hosting mean.
- How Git, GitHub, CI, CD, and GitHub Actions relate to each other.
- Why RoleRadar uses separate frontend, backend, database, and storage services.
- How Vercel, Render, Supabase, Google OAuth, and GitHub Actions communicate.
- How environment variables and secrets move through the system.
- Why CORS exists and how to configure it.
- How database migrations work in production.
- How to deploy, update, test, debug, and recover RoleRadar.

# 1. The deployment mental model

## 1.1 Local development versus production

During local development, programs run on your computer:

```text
Browser -> http://localhost:5173       (Vite frontend)
            |
            v
          http://localhost:3000        (Express API)
            |
            v
          Supabase PostgreSQL/Storage
```

Closing your terminal stops the local frontend and API. Other people cannot reliably access services on `localhost`, because `localhost` always means "this computer."

Production hosting places the application on internet-accessible computers managed by hosting providers:

```text
User's browser
    |
    v
Vercel: React/Vite frontend
    |
    | HTTPS API requests
    v
Render: Node.js/Express API
    |                  |
    v                  v
Supabase PostgreSQL   Supabase Storage

Google Identity Services -> browser -> Render token verification
GitHub Actions scheduler -> Render internal discovery endpoint
```

## 1.2 Build, deploy, host, and run

These words describe different stages:

| Term | Meaning | RoleRadar example |
|---|---|---|
| Build | Convert source code into production artifacts and catch compile errors | TypeScript to JavaScript; Vite bundles React assets |
| Deploy | Publish a particular version to a hosting environment | Vercel or Render deploys a Git commit |
| Host | Keep an application available on the internet | Vercel hosts static frontend assets; Render hosts the API process |
| Run | Execute the deployed program | Render runs `node dist/main.js` |
| Release | Make a deployed version available to users | A successful health check allows Render to serve the new API |

A build can succeed while runtime configuration is wrong. A deploy can succeed while a third-party integration fails. This is why post-deployment testing matters.

## 1.3 The four environments you will encounter

- **Local:** Your computer, local `.env` files, localhost URLs.
- **CI:** A temporary GitHub runner used to test a clean checkout.
- **Preview:** A temporary Vercel deployment for a branch or pull request.
- **Production:** The stable Vercel frontend, Render API, and Supabase data used by real users.

Production settings do not automatically come from your local `.env` files. Each hosting provider has its own environment-variable store.

# 2. Who is responsible for what?

## 2.1 Service map

| Service | Role in RoleRadar | Persistent data? |
|---|---|---|
| GitHub | Stores versioned source code and workflow definitions | Git history and workflow metadata |
| GitHub Actions | Runs CI checks and scheduled discovery | No application data |
| Vercel | Builds and hosts the React/Vite frontend | No RoleRadar user data |
| Render | Builds and runs the Express API | No durable local files |
| Supabase PostgreSQL | Source of truth for users, profiles, jobs, and state | Yes |
| Supabase Storage | Stores resume PDFs in a private bucket | Yes |
| Google Identity Services | Proves a Google user's identity | Google account identity only |

## 2.2 Why split the application?

The browser is good at presentation and interaction but cannot safely hold database passwords or backend secret keys. The API is trusted server-side code and may use secrets. PostgreSQL stores structured records. Object storage stores files.

This separation creates a useful security boundary:

```text
Public browser code:       frontend URL, API URL, Google Client ID
Private server settings:   database URL, Supabase secret key, JWT secret, cron secret
```

The Google Client ID identifies an OAuth application and is intentionally visible in the browser. A Google Client Secret, Supabase secret key, database password, JWT secret, or cron secret must never be exposed through a `VITE_*` variable.

# 3. Git and GitHub basics

## 3.1 Git versus GitHub

- **Git** is the version-control tool on your computer.
- **GitHub** stores a remote copy of the repository and provides pull requests, Actions, permissions, and collaboration.
- A **commit** is a named snapshot of tracked changes.
- A **branch** is a movable line of commits.
- A **remote** is another copy of the repository, usually named `origin`.
- A **push** uploads commits. A **pull** downloads commits.

## 3.2 A safe daily workflow

```bash
git switch -c feature/descriptive-name
git status
git add <files-you-intend-to-commit>
git diff --cached
git commit -m "Describe the change"
git push -u origin feature/descriptive-name
```

Open a pull request on GitHub, wait for CI, review the diff, and merge it. For a solo learning project, this still teaches the same workflow used by engineering teams.

## 3.3 What belongs in Git

Commit:

- Source code under `apps/` and `packages/`.
- Prisma schema and migration files.
- Tests.
- `.github/workflows/`.
- `render.yaml` and `vercel.json`.
- Documentation.
- `package.json` and `package-lock.json`.
- `.env.example` files containing placeholders only.

Do not commit:

- Real `.env` files.
- Passwords, private keys, secret tokens, or database URLs containing credentials.
- `node_modules/`, `dist/`, coverage, temporary browser profiles, uploaded resumes, or TypeScript build caches.

Use `git status` and `git diff --cached` before every commit. If a secret is accidentally exposed, deleting the line is not enough. Rotate or revoke the credential because it may remain in Git history, logs, caches, screenshots, or notifications.

## 3.4 Why `package-lock.json` is committed

`package.json` describes acceptable dependency ranges. `package-lock.json` records the exact dependency tree selected by npm. Committing the lockfile makes local, CI, Vercel, and Render installs reproducible and enables `npm ci`.

# 4. CI, CD, and GitHub Actions

## 4.1 CI and CD

**Continuous Integration (CI)** automatically checks each change. It answers: "Can this clean checkout install, type-check, migrate, build, and pass tests?"

**Continuous Delivery/Deployment (CD)** moves verified code toward production. RoleRadar currently lets Vercel and Render deploy from the GitHub repository. CI and deployment are related but separate systems.

## 4.2 GitHub Actions vocabulary

```text
Workflow                 YAML file in .github/workflows/
  -> Trigger             push, pull_request, schedule, or manual dispatch
    -> Job               group of work on one runner
      -> Step            one command or reusable action
        -> Runner        temporary virtual machine
```

Workflow files are executable infrastructure. Review them with the same care as application code.

## 4.3 RoleRadar's CI workflow

`.github/workflows/ci.yml` runs on pull requests, pushes to `main`, and manual dispatch. It:

1. Checks out the repository.
2. Installs exact dependencies with `npm ci`.
3. Generates Prisma Client.
4. Validates the Prisma schema.
5. Starts a temporary PostgreSQL service and applies every migration.
6. Builds shared workspace packages before the API type-check.
7. Type-checks the workspaces.
8. Builds production artifacts.
9. Runs unit and HTTP end-to-end tests.

The temporary CI database is disposable and does not touch production Supabase data.

## 4.4 Why CI found errors that local development missed

A developer machine accumulates generated files such as `dist/` and `node_modules/`. A GitHub runner begins from a clean checkout. RoleRadar once type-checked locally because `packages/domain/dist` already existed, but CI could not resolve `@roleradar/domain`. The fix was to build shared packages before checking the API.

This is a valuable lesson: clean builds expose undeclared dependencies and incorrect task ordering.

## 4.5 Actions secrets versus variables

Use GitHub **Actions secrets** for sensitive values. Workflows read them with syntax such as:

```yaml
env:
  CRON_SECRET: ${{ secrets.ROLERADAR_CRON_SECRET }}
```

If a value is added under Variables while the workflow reads `secrets`, the workflow receives an empty value. Never print secrets in logs. GitHub masks many exact secret values, but masking is not a substitute for careful workflow design.

# 5. Environment variables and secrets

## 5.1 What is an environment variable?

An environment variable is a named value supplied outside the source code:

```text
NAME=value
```

It lets one codebase run in different environments. Locally, `VITE_API_BASE_URL` points to `http://localhost:3000`. In production, it points to Render.

## 5.2 RoleRadar variable inventory

### Render API variables

| Name | Secret? | Purpose |
|---|---:|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string used by Prisma |
| `JWT_SECRET` | Yes | Signs and verifies RoleRadar access tokens |
| `CRON_SECRET` | Yes | Protects the internal scheduled-discovery endpoint |
| `GOOGLE_CLIENT_ID` | No | Expected audience when verifying Google ID tokens |
| `CORS_ORIGIN` | No | Browser origins allowed to call the API |
| `SUPABASE_URL` | No | Supabase project endpoint |
| `SUPABASE_SECRET_KEY` | Yes | Backend-only Storage credential |
| `SUPABASE_RESUME_BUCKET` | No | Private bucket name, currently `resumes` |
| `NODE_ENV` | No | Enables production behavior |

Render supplies the listening port. The application defaults to port 3000 locally and must listen in a way compatible with Render's runtime.

### Vercel frontend variables

| Name | Secret? | Purpose |
|---|---:|---|
| `VITE_API_BASE_URL` | No | Render API base URL |
| `VITE_GOOGLE_CLIENT_ID` | No | Google web Client ID used by the browser |

Every `VITE_*` value is bundled into browser JavaScript and is public by design. Do not rename a secret with a `VITE_` prefix.

### GitHub scheduled-discovery secrets

| Name | Must match |
|---|---|
| `ROLERADAR_API_BASE_URL` | Public Render base URL |
| `ROLERADAR_CRON_SECRET` | Render's `CRON_SECRET` exactly |

## 5.3 Variables are deployment-specific

Updating `apps/web/.env` does not update Vercel. Updating `apps/api/.env` does not update Render. Updating a GitHub Actions secret does not update Render. Configure each platform independently.

Vite reads its environment during the build and embeds public values in the bundle. Therefore, changing a Vercel environment variable requires a new deployment. Render environment changes also require a deploy or restart before the running process receives them.

# 6. Supabase: database and file storage

## 6.1 PostgreSQL as the source of truth

RoleRadar stores durable structured data in Supabase PostgreSQL. Render instances may restart or be replaced, so the API must not rely on files written to its local disk.

The database contains records such as:

- Users and refresh sessions.
- Career profiles and preferences.
- Resume metadata.
- Jobs and source records.
- Saved, hidden, viewed, and applied states.
- Company watches and discovery state.

## 6.2 Connection strings

Obtain a connection string from **Supabase Dashboard -> Connect**. RoleRadar's deployment runbook uses a connection suitable for Prisma migrations. Copy the generated connection string rather than constructing the pooler hostname manually, and percent-encode reserved characters in the password.

The frontend must never receive `DATABASE_URL`. Only trusted backend and migration processes should connect directly to PostgreSQL.

## 6.3 Prisma migrations

A migration is a versioned database schema change. The migration files live in Git, while Supabase records which migrations have been applied.

Local schema development:

```bash
npm --workspace @roleradar/api run db:migrate
```

Production deployment:

```bash
npm --workspace @roleradar/api run db:deploy
```

`db:migrate` creates development migrations. `db:deploy` applies already committed migrations without creating new ones. Do not edit a migration that has already been applied to production; create a new forward migration.

## 6.4 Resume storage

Resume PDFs go into a private Supabase Storage bucket named `resumes`. PostgreSQL stores metadata and the storage key; it does not need to store the PDF bytes.

The API uses `SUPABASE_SECRET_KEY` for backend operations. This credential bypasses ordinary client restrictions and must remain on Render only. If it is exposed, revoke it, create a replacement, and update Render and local backend configuration.

# 7. Vercel: frontend hosting

## 7.1 What Vercel hosts

Vite compiles the React application into HTML, CSS, and JavaScript under `apps/web/dist`. Vercel serves those static assets from a global network. The frontend is not the API and does not connect directly to PostgreSQL.

## 7.2 Repository configuration

The root `vercel.json` tells Vercel to:

- Use the repository root so npm workspaces resolve correctly.
- Install with `npm ci`.
- Build only `@roleradar/web`.
- Publish `apps/web/dist`.
- Rewrite application routes to `index.html` for client-side routing.
- Add basic security headers.

## 7.3 First deployment

1. Import the GitHub repository into Vercel.
2. Keep the repository root as the Root Directory because `package-lock.json` and workspaces live there.
3. Let `vercel.json` provide the build and output settings.
4. Add:

```text
VITE_API_BASE_URL=https://YOUR-RENDER-SERVICE.onrender.com
VITE_GOOGLE_CLIENT_ID=YOUR-WEB-CLIENT-ID.apps.googleusercontent.com
```

5. Deploy.
6. Copy the stable production URL.
7. Add that URL to Render's `CORS_ORIGIN` and Google Authorized JavaScript origins.

Use **Config** rather than **Secret** for the two Vite variables. They are public browser configuration. If a Vercel value was saved as a write-only Secret, delete and recreate it as Config when appropriate.

## 7.4 Production and preview URLs

Vercel production and preview deployments can have different origins. CORS and Google OAuth compare origins exactly, so a preview URL is not automatically covered by the production URL. For a beginner deployment, test authentication on the stable production domain first.

# 8. Render: API hosting

## 8.1 What Render runs

Render builds and runs the Node.js/Express API. The `render.yaml` Blueprint defines:

- A Node web service named `roleradar-api`.
- The build and start commands.
- `/health` as the health-check path.
- Generated secrets and dashboard-supplied variables.

## 8.2 Build and start are different

The current build command performs:

```text
npm ci --include=dev
-> generate Prisma Client
-> build shared packages
-> build API
-> apply committed migrations
```

The start command runs the built API:

```bash
npm --workspace @roleradar/api start
```

Development dependencies are required while compiling TypeScript. RoleRadar previously failed on Render because `NODE_ENV=production` caused a plain `npm ci` to omit React/type build dependencies while a root build also attempted to compile the frontend. The corrected Blueprint explicitly includes development build dependencies and builds only the packages needed by the API.

## 8.3 Blueprint environment values

`sync: false` means the secret name is declared in Git but its value must be entered in the Render dashboard. `generateValue: true` asks Render to generate a strong random value, currently used for `JWT_SECRET` and `CRON_SECRET`.

Never commit secret values into `render.yaml`. When changing an existing Blueprint, remember that dashboard-managed `sync: false` values remain external to Git and may need manual updates.

## 8.4 Health and readiness

RoleRadar exposes:

```text
GET /health   Process is alive
GET /ready    API can reach PostgreSQL
```

The API base URL returning `Cannot GET /` is normal because RoleRadar has no route for `/`. Use `/health` and `/ready` for diagnostics.

Example production checks:

```bash
curl https://YOUR-API.onrender.com/health
curl https://YOUR-API.onrender.com/ready
```

## 8.5 Free-instance behavior

On plans that suspend an idle web service, the first request after inactivity may be slow while the service starts. Durable data remains in Supabase. Do not confuse a cold start with lost data.

# 9. CORS: why the browser can block a healthy API

## 9.1 Origin definition

An origin is the combination of:

```text
scheme + hostname + port
```

These are different origins:

```text
http://localhost:5173
https://role-radar.vercel.app
https://preview-branch.vercel.app
```

Paths do not belong in an origin. Use `https://example.com`, not `https://example.com/login/`.

## 9.2 The browser's role

When frontend JavaScript on Vercel calls Render, the browser may send a preflight `OPTIONS` request. Render must answer with an `Access-Control-Allow-Origin` header matching the requesting frontend origin. Without it, the browser blocks JavaScript from reading the response and often reports `Failed to fetch`.

## 9.3 RoleRadar configuration

Render's `CORS_ORIGIN` may list explicit comma-separated origins:

```text
http://localhost:5173,https://YOUR-PRODUCTION-APP.vercel.app
```

Do not use `*` in production. RoleRadar's production startup validation rejects wildcard CORS.

## 9.4 CORS is not authentication

CORS is a browser safety mechanism, not permission to use the API. Command-line programs and GitHub Actions are not controlled by browser CORS. The scheduled discovery endpoint is protected separately by `CRON_SECRET`.

# 10. Google Sign-In

## 10.1 RoleRadar's authentication flow

```text
1. Vercel frontend loads Google Identity Services.
2. User selects a Google account.
3. Google returns an ID token to the browser callback.
4. Browser POSTs the ID token to Render.
5. Render validates the token and its audience using GOOGLE_CLIENT_ID.
6. Render creates/finds the RoleRadar user and returns RoleRadar tokens.
```

The same Web application Client ID must be configured as:

```text
Vercel: VITE_GOOGLE_CLIENT_ID
Render: GOOGLE_CLIENT_ID
```

## 10.2 Authorized JavaScript origins

In Google Cloud, open the OAuth Web application client and add exact origins:

```text
http://localhost:5173
https://YOUR-PRODUCTION-APP.vercel.app
```

Do not add a trailing slash. RoleRadar uses the Google browser credential callback, so this flow does not require an Authorized redirect URI.

## 10.3 Client ID versus Client Secret

- **Client ID:** Public application identifier. Safe and required in browser code.
- **Client Secret:** Private credential used by OAuth flows that require server-side secret authentication. Never expose it through Vite.

## 10.4 Error map

| Symptom | Likely cause |
|---|---|
| Google button missing | `VITE_GOOGLE_CLIENT_ID` absent when Vercel built the frontend |
| `origin_mismatch` | Exact browser origin is missing from Google Authorized JavaScript origins |
| `Failed to fetch` after account selection | Wrong `VITE_API_BASE_URL`, sleeping/down API, or missing CORS origin |
| API says Google is not configured | `GOOGLE_CLIENT_ID` missing on Render |
| Token audience error | Vercel and Render use different Client IDs |

# 11. Scheduled discovery with GitHub Actions

## 11.1 Why use a scheduler?

Users should not need to click Scan every day. `.github/workflows/scheduled-discovery.yml` wakes on a cron schedule and calls a protected Render endpoint. The API then scans broad ATS sources and user-specific company watches for active profiles.

The scheduler is an external trigger. The matching and persistence logic remains in the API, avoiding duplicate business logic in workflow YAML.

## 11.2 Cron basics

RoleRadar uses:

```yaml
cron: "15 3 * * *"
```

The five fields are minute, hour, day of month, month, and day of week. This expression means daily at 03:15 UTC, which is 08:45 IST. Scheduled GitHub workflows can be delayed under load, so treat this as an approximate trigger time rather than a real-time guarantee.

## 11.3 Required secrets

Under **GitHub repository -> Settings -> Secrets and variables -> Actions -> Secrets**, add:

```text
ROLERADAR_API_BASE_URL=https://roleradar-api-q8s0.onrender.com
ROLERADAR_CRON_SECRET=<exact same value as Render CRON_SECRET>
```

Use Repository **Secrets**, not Variables. The workflow reads the `secrets` context. A mismatch in `CRON_SECRET` should produce an authorization failure; a missing value causes the workflow's validation command to fail immediately.

## 11.4 Manual verification

After creating or changing the secrets:

1. Open GitHub -> Actions.
2. Select **Scheduled discovery**.
3. Click **Run workflow** and select `main`.
4. Open the run and inspect `Trigger matching-job discovery`.
5. Confirm the API returns a JSON summary.

The checked-in `check-watches.yml` workflow is a manual recovery path that connects directly to Supabase. It requires more secrets and should not be scheduled alongside the normal workflow, because that could duplicate discovery work.

# 12. The exact RoleRadar deployment sequence

## 12.1 Before deployment

1. Ensure `.env` files are ignored and only placeholder `.env.example` files are tracked.
2. Run:

```bash
npm ci
npm run check
npm run build
npm test
```

3. Commit `package-lock.json`, migrations, deployment configuration, and workflows.
4. Push to GitHub and confirm the CI workflow is green.

## 12.2 Deploy the API first

1. Create a Render Blueprint from the GitHub repository.
2. Enter all `sync: false` values requested by `render.yaml`.
3. Initially use `http://localhost:5173` for `CORS_ORIGIN` if the Vercel production domain does not exist yet.
4. Wait for the build, migration, health check, and deploy.
5. Record the Render base URL.
6. Verify `/health` and `/ready`.

## 12.3 Deploy the frontend

1. Import the same GitHub repository into Vercel.
2. Add `VITE_API_BASE_URL` using the Render base URL.
3. Add `VITE_GOOGLE_CLIENT_ID` using the Google Web application Client ID.
4. Deploy and record the stable Vercel production URL.

## 12.4 Close the cross-service loop

1. Set Render `CORS_ORIGIN` to the exact Vercel production origin, optionally retaining localhost.
2. Redeploy Render.
3. Add the same Vercel origin to Google Authorized JavaScript origins.
4. Redeploy Vercel if its environment variables changed.
5. Add GitHub scheduler secrets.
6. Run scheduled discovery manually once.

## 12.5 Current public API

At the time this handbook was written, RoleRadar's public API base URL was:

```text
https://roleradar-api-q8s0.onrender.com
```

Treat URLs as configuration, not permanent code assumptions. Update hosting dashboards and documentation if a service is recreated or renamed.

# 13. Production smoke test

Run this after the initial deployment and after authentication, database, storage, or deployment changes:

1. `/health` returns HTTP 200.
2. `/ready` returns HTTP 200 and reports PostgreSQL reachable.
3. Email registration and login work.
4. Google Sign-In works from the exact Vercel production domain.
5. Two role profiles remain isolated.
6. A resume can be uploaded and replaced; the PDF appears in the private Supabase bucket.
7. Scan Jobs completes and shows profile-specific matches.
8. Save, hide, and applied states survive refresh.
9. A watched company can be added or imported.
10. Manual Scheduled discovery returns a successful summary.

A green deployment badge is not a substitute for this user-level test.

# 14. Debugging method

## 14.1 Find the failing boundary

Do not change random settings. Follow the request across boundaries:

```text
Browser UI
  -> browser Network panel
    -> Render URL and CORS
      -> API logs and route
        -> PostgreSQL/Storage/Google
```

Ask four questions:

1. Did the request leave the browser?
2. Did it reach the expected URL?
3. Did the API receive it and return a status?
4. Did the API's downstream dependency succeed?

## 14.2 Browser tools

Open Developer Tools -> Network and Console. Inspect:

- Request URL: Vercel or Render?
- Method: `OPTIONS`, `POST`, or `GET`?
- Status: no response, 401, 404, 500, 502, or 503?
- Response body: application error or hosting error?
- Console: CORS, mixed-content, or JavaScript message?

If the request goes to the Vercel domain instead of Render, `VITE_API_BASE_URL` was missing or absent during the build. Correct it and redeploy Vercel.

## 14.3 Status-code guide

| Result | Meaning to investigate |
|---|---|
| No status / `Failed to fetch` | DNS, TLS, wrong URL, blocked mixed content, CORS, or unavailable service |
| 400 | Invalid request data or configuration |
| 401 | Missing, invalid, or mismatched credential |
| 403 | Authenticated but not allowed, or provider policy restriction |
| 404 | Wrong path or route not implemented |
| 500 | Unhandled API/configuration failure; inspect Render logs |
| 502/503 | Service unavailable, startup failure, cold start, or database readiness failure |

## 14.4 Common RoleRadar failures

### Render base URL says `Cannot GET /`

Expected. Test `/health` and `/ready` instead.

### Google login says `Failed to fetch`

Verify, in order:

1. Render `/health` works.
2. Vercel `VITE_API_BASE_URL` is the actual Render URL, not a placeholder.
3. Vercel was redeployed after changing that variable.
4. Render `CORS_ORIGIN` exactly contains the URL in the browser address bar.
5. Render was redeployed after changing CORS.

### GitHub scheduled discovery fails in a few seconds

The workflow likely did not make a network request. Confirm both `ROLERADAR_API_BASE_URL` and `ROLERADAR_CRON_SECRET` exist as GitHub Actions Repository secrets.

### GitHub scheduled discovery returns 401

GitHub's `ROLERADAR_CRON_SECRET` does not exactly match Render's `CRON_SECRET`.

### CI cannot resolve `@roleradar/domain`

Shared package declarations were not built before API type-checking. Keep `npm run build:packages` before workspace checks in clean environments.

### Render reports missing JSX types

Build dependencies were omitted under production installation, or Render tried to build the frontend unnecessarily. Keep `npm ci --include=dev` and the API-specific build sequence in `render.yaml`.

### A new Vercel variable has no effect

Environment changes apply to new deployments. Redeploy after adding or changing the value.

# 15. Updating production safely

## 15.1 Application-only change

1. Create a branch.
2. Implement and test locally.
3. Push and open a pull request.
4. Wait for CI.
5. Merge to `main`.
6. Observe Vercel and Render deployments.
7. Run relevant smoke tests.

## 15.2 Database change

1. Update the Prisma schema.
2. Generate a new migration locally.
3. Review the SQL migration.
4. Test it against a non-production or disposable database where possible.
5. Commit both schema and migration.
6. Let CI apply all migrations to a clean PostgreSQL service.
7. Merge and monitor Render's deployment migration.
8. Never silently modify a migration already applied in production.

## 15.3 Environment-variable change

1. Identify which platform owns the variable.
2. Change only that platform's setting.
3. Redeploy/restart the affected service.
4. Verify with a focused smoke test.
5. Update `.env.example` or documentation if the variable contract changed, but never commit its real secret value.

## 15.4 Rollback thinking

Application code can usually roll back to an earlier deployment. Database migrations are different: production data may already conform to the new schema. Prefer a new corrective migration rather than editing or blindly reversing an applied migration.

# 16. Security checklist

- Keep `.env` files out of Git.
- Use different strong values for `JWT_SECRET` and `CRON_SECRET`.
- Keep `SUPABASE_SECRET_KEY` and `DATABASE_URL` only in trusted backend systems.
- Treat all `VITE_*` values as public.
- Use exact CORS origins; do not use wildcard production CORS.
- Request only the Google identity scopes needed for sign-in.
- Rotate any credential exposed in chat, screenshots, logs, or commits.
- Give GitHub workflows only the permissions and secrets they require.
- Keep Supabase Storage resumes private.
- Review dependency and workflow changes before merging.
- Test authentication and data isolation after deployment.

# 17. Operational habits for a serious project

## Every change

- Read the diff.
- Run the relevant tests.
- Let CI test a clean environment.
- Observe the deployment instead of assuming it succeeded.

## Weekly

- Review failed GitHub Actions runs.
- Check Render deploy and runtime logs.
- Confirm scheduled discovery has recent successful runs.
- Test one real login and one job scan.

## Monthly

- Review unused credentials and OAuth origins.
- Review dependency updates and security alerts.
- Confirm backups and recovery expectations for important data.
- Review free-tier constraints and usage before they become outages.
- Remove stale Vercel preview deployments or origins if no longer needed.

# 18. Quick reference

## Local commands

```bash
npm ci
npm run check
npm run build
npm test
```

API and frontend development:

```bash
npm --workspace @roleradar/api run build
npm --workspace @roleradar/api run dev

npm --workspace @roleradar/web run dev
```

## Production URLs

```text
Frontend: https://YOUR-APP.vercel.app
API:      https://roleradar-api-q8s0.onrender.com
Health:   https://roleradar-api-q8s0.onrender.com/health
Ready:    https://roleradar-api-q8s0.onrender.com/ready
```

## Configuration relationship map

```text
Vercel VITE_API_BASE_URL
    = Render public base URL

Vercel VITE_GOOGLE_CLIENT_ID
    = Render GOOGLE_CLIENT_ID
    = Google Cloud Web application Client ID

Render CORS_ORIGIN
    contains exact Vercel production origin

GitHub ROLERADAR_API_BASE_URL
    = Render public base URL

GitHub ROLERADAR_CRON_SECRET
    = Render CRON_SECRET
```

## Where to look first

| Problem | First place to inspect |
|---|---|
| Build failed before deployment | Vercel/Render build logs |
| CI failed | GitHub Actions failing step |
| Frontend is blank | Browser Console and Vercel deployment logs |
| API unavailable | Render `/health`, service events, runtime logs |
| Database unavailable | `/ready`, Render logs, Supabase status/config |
| Google origin error | Google Cloud Authorized JavaScript origins |
| Browser `Failed to fetch` | Network request URL, Render health, then CORS |
| Daily scan email failure | Scheduled discovery run and GitHub Actions secrets |

# 19. Glossary

**API:** A defined way for software systems to communicate. RoleRadar's frontend calls its Express HTTP API.

**Artifact:** Output produced by a build, such as compiled JavaScript or a Vite `dist` directory.

**Authentication:** Proving who a user is.

**Authorization:** Deciding what an authenticated user may do.

**CI:** Automated integration checks for source changes.

**CD:** Automated or controlled delivery/deployment of verified changes.

**CORS:** Browser-enforced rules for cross-origin JavaScript requests.

**Cron:** A compact schedule expression for recurring tasks.

**DNS:** The system that maps domain names to network destinations.

**Environment variable:** Runtime or build configuration supplied outside source code.

**Health check:** A probe used to determine whether a service process is responding.

**Migration:** A versioned database schema change.

**OAuth/OpenID Connect:** Standards and flows used to delegate identity and access. RoleRadar uses Google Identity Services for sign-in.

**Origin:** Scheme, hostname, and port, such as `https://example.com`.

**Runner:** Temporary machine that executes a GitHub Actions job.

**Secret:** Sensitive value that grants access or proves authority.

**SPA:** Single-page application. Browser-side routing updates the page without requesting a separate HTML file for every route.

**TLS/HTTPS:** Encryption and server identity for network traffic.

**Webhook:** An HTTP callback sent when an event occurs. Scheduled discovery uses a timed API call rather than a provider webhook.

# 20. Official references

- [GitHub Actions workflows](https://docs.github.com/en/actions/concepts/workflows-and-actions/workflows)
- [GitHub Actions workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [GitHub workflow events and schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- [Vercel environment variables](https://vercel.com/docs/environment-variables)
- [Vercel Vite documentation](https://vercel.com/docs/frameworks/frontend/vite)
- [Render Blueprint specification](https://render.com/docs/blueprint-spec)
- [Render environment variables](https://render.com/docs/configure-environment-variables)
- [Render health checks](https://render.com/docs/health-checks)
- [Supabase PostgreSQL connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase data security](https://supabase.com/docs/guides/database/secure-data)
- [Google Identity Services setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

# Appendix A: Deployment worksheet

Fill this out without recording secret values:

```text
GitHub repository:       ______________________________________
Production branch:       ______________________________________
Vercel production URL:   ______________________________________
Render API URL:          https://roleradar-api-q8s0.onrender.com
Supabase project ref:    ______________________________________
Supabase bucket:         resumes
Google Client ID suffix: __________________.apps.googleusercontent.com
CORS origins reviewed:   [ ]
CI passing:              [ ]
Health passing:          [ ]
Readiness passing:       [ ]
Google login tested:     [ ]
Resume upload tested:    [ ]
Job scan tested:         [ ]
Scheduler tested:        [ ]
```

# Appendix B: Incident note template

```text
Time and timezone:
Affected environment:
User-visible symptom:
Last known working deployment:
Relevant commit:
Request URL and status:
First failing boundary:
Logs inspected:
Configuration changed recently:
Immediate mitigation:
Root cause:
Permanent fix:
Test added or runbook updated:
```

Writing short incident notes turns deployment mistakes into reusable engineering knowledge. That is one of the fastest ways to become comfortable operating software in production.
