# Job Sources

RoleRadar has two intentionally separate discovery paths.

## 1. Broad source catalog

`JobDiscoverySource` contains active company boards from Greenhouse, Lever, Ashby, Workday, and supported official career pages. A scheduled run scans each board once, stores normalized jobs globally, and records one `JobDiscoveryRun` row with ingestion and error metrics.

ATS products are not global job aggregators. Their public endpoints are company-scoped, so broad coverage requires maintaining many verified board URLs. Adding another company to the catalog increases coverage for every user; users do not need to watch that company first.

## 2. User company watches

Users follow favourite companies per profile (`CompanyWatch`), optionally with roles for that company; without roles the profile's own roles apply. A company already in the catalog is followed by name alone (`GET /api/v1/public/companies?q=` lists them) and is never fetched a second time. Any other company needs its careers link: it is checked right away, and a page with no readable jobs is reported as not tracked. Jobs at followed companies are listed with `favorites=true` on the recommendations endpoint, and `GET /api/v1/feed` merges all of a user's profiles. CSV import remains the practical way to add many watches. Scheduled discovery checks due watches in addition to the shared catalog.

## Matching flow

```text
ATS boards -> normalize -> deduplicate -> shared Job table
                                             |
                                             +-> profile A eligibility and ranking
                                             +-> profile B eligibility and ranking
                                             +-> profile C eligibility and ranking
```

Jobs are not assigned a permanent user or profile during global ingestion. Domain, preferred role, experience, employment type, work mode, citizenship, and location rules are applied when recommendations are built. This lets one stored opening match the right profiles without fetching the same board repeatedly.

## Platform policy

| Platform | Current approach |
| --- | --- |
| Greenhouse | Public company board API |
| Lever | Public company postings API |
| Ashby | Public company job-board API |
| Workday | Public company CXS endpoint with bounded pagination |
| Official company pages | Generic HTML fallback where static job links are available |
| LinkedIn | Not scraped; production access requires an approved partner/API arrangement |
| Naukri | Not scraped; add only through a documented API, licensed feed, or partnership |
| Wellfound | Not scraped; use only an explicitly authorized integration/feed |
| YC jobs | Candidate for a future permitted feed/partnership; do not depend on undocumented private endpoints |

Do not add a connector merely because an undocumented endpoint can be reverse-engineered. Before adding a platform, confirm that automated retrieval and redisplay are permitted, use stable identifiers, respect rate limits, and add connector contract tests.

## Adding coverage

1. Prefer a documented public API, RSS feed, licensed aggregator, or employer-owned ATS board.
2. Validate that the board URL returns real jobs.
3. Add the source to the bootstrap catalog in `apps/api/src/discovery/source-registry.ts` or insert an approved source into `JobDiscoverySource`.
4. Add an adapter only when the existing connector cannot parse the source.
5. Run the API tests and one manual scheduled-discovery run.
6. Inspect `JobDiscoveryRun` for fetched, normalized, created, updated, failed, and error counts.

The current bootstrap catalog is a useful starting point, not a claim of complete internet-wide coverage. Truly broad coverage will require a permitted aggregator or commercial feed in addition to company-scoped ATS boards.

## Removed postings

Each job records the `sourceId` that last saw it. After a complete scan of a Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Eightfold or Oracle HCM board, jobs from that source that are no longer listed are expired immediately, so users do not see closed roles. Workday and HTML sources are excluded because their scans are partial. Nothing is expired when the scan had failures, returned zero jobs, or would remove more than half of a board of 10+ jobs at once (logged as a provider glitch). The 30-day staleness expiry remains as a fallback.

## Niche boards

Jobs carry `niches` (remote, web3, climate, AI, fintech, healthtech, cybersecurity, edtech, gaming, space, open source). Tags come from three places: the source (`apps/api/src/discovery/niche-sources.ts` marks niche company boards and tags existing catalog sources), the job's work mode (`REMOTE`), and a text classifier (`packages/domain/src/niches.ts`: a strong term in the title/company, or three distinct terms in the description). A profile with `preferredNiches` only sees jobs tagged with at least one of them. Anyone can browse without an account at `/boards` and `/boards/web3` (API: `GET /api/v1/public/niches`, `GET /api/v1/public/jobs?niche=&q=&workMode=&offset=`).

To add an industry niche, extend `jobNiches` and `nicheTerms` in `niches.ts` and add verified boards to `niche-sources.ts`.

Fields of work (RTL design, verification, embedded, power systems and so on) live in `packages/domain/src/specializations.ts` and are read from job titles only. The same list drives profile matching, the niche picker and search, so adding a rule there is enough. Within a group, choices are alternatives; an industry niche and a field together must both match. Stored jobs are retagged by `reclassify` on deploy.

## Aggregator (Adzuna)

When `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` are set, the catalog gains ~24 search-query sources for India (`apps/api/src/discovery/aggregator-sources.ts`), one per role family. Each fetches up to 200 jobs from the last 30 days, links to Adzuna's `redirect_url`, and is never used to expire jobs (a search query is a partial view). When the same job also appears on a company's own board, the board URL wins. Adzuna terms require the "Jobs by Adzuna" attribution, shown on the public board.

## Keeping jobs fresh

`.github/workflows/freshness-tick.yml` calls `POST /api/v1/internal/schedules/discovery/tick` every 30 minutes
(header `x-cron-secret`). Each tick:

- scans only sources that are overdue (2 h for ATS boards, 8 h for Adzuna, Workday and HTML sources), the
  most overdue first, and stops starting new sources after about 4 minutes;
- alerts every profile that matches a job found in that slice;
- expires jobs removed from the boards it scanned, and jobs not seen for 30 days.

The whole catalog is therefore refreshed every couple of hours, and new postings reach matching profiles within
about an hour. The tick returns immediately (`202`) and works in the background. If the daily full scan
(`scheduled-discovery.yml`) is running, the tick reports that run instead of starting a second one.
The request also wakes the free Render instance. To change the cadence, edit the cron line; at 30 minutes the
workflow uses roughly 1,500 Actions minutes a month, which fits a private repo's free 2,000. Public repos are unlimited.

