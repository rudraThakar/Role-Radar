import { buildRecommendation, classifyJobTags, type CanonicalJob, type CareerProfile } from "@roleradar/domain";

import type { CompanyWatch } from "../company-watches/company-watch.types.js";
import { normalizeRawJobPosting } from "../ingestion/job-normalizer.js";
import type { JobRepository } from "../jobs/job.repository.js";
import type { ProfileRepository } from "../profiles/profile.repository.js";
import { isStrictProfileMatch } from "../recommendations/recommendation.service.js";
import { HttpError } from "../shared/http-error.js";
import type { CareerPageFetcher } from "../watch-checker/career-page-fetcher.js";
import type { DiscoverySourceRepository } from "./discovery-source.repository.js";
import { nicheHintsFor } from "./niche-sources.js";
import { defaultDiscoverySources, type DiscoverySource } from "./source-registry.js";

export interface ProfileDiscoverySummary {
  checked: number;
  skippedSources: number;
  created: number;
  updated: number;
  skippedIneligible: number;
  failed: number;
  globallyCreated: number;
  globallyUpdated: number;
  jobs: CanonicalJob[];
  sources: ProfileDiscoverySourceResult[];
}

export interface ProfileDiscoverySourceResult {
  sourceId: string;
  companyName: string;
  provider: string;
  fetched: number;
  normalized: number;
  stored: number;
  created: number;
  updated: number;
  skippedIneligible: number;
  failed: boolean;
  failedPostings: number;
  error?: string;
}

interface DiscoveredJob {
  job: CanonicalJob;
  created: boolean;
}

interface SourceDiscoveryOutcome {
  result: ProfileDiscoverySourceResult;
  jobs: DiscoveredJob[];
}

export interface GlobalDiscoverySummary {
  checked: number;
  created: number;
  updated: number;
  failed: number;
  jobs: DiscoveredJob[];
  sources: ProfileDiscoverySourceResult[];
}

// Render's free instance has a small memory budget. ATS responses can contain
// hundreds of full job descriptions, so only a few boards run at once and
// nothing but counters is retained between postings.
const sourceConcurrency = 2;

// Workday scans are capped to the newest postings and HTML pages are only
// partially parsed, so absence from them proves nothing about a posting.
const snapshotUnreliableProviders = new Set(["WORKDAY", "HTML", "ADZUNA"]);

// Quota-limited or heavy providers are re-scanned less often than plain ATS
// JSON boards when discovery runs in small, frequent slices.
const userScanBudgetMs = 4 * 60 * 1000;
const slowProviderRescanMs = 8 * 60 * 60 * 1000;
const defaultRescanMs = 2 * 60 * 60 * 1000;

export interface DueDiscoveryOptions {
  /** Stop starting new batches once this much wall-clock time has passed. */
  budgetMs: number;
  now?: Date;
  rescanMs?: number;
}

export function rescanIntervalMs(provider: string, defaultMs = defaultRescanMs): number {
  return snapshotUnreliableProviders.has(provider) ? Math.max(defaultMs, slowProviderRescanMs) : defaultMs;
}

export class ProfileDiscoveryService {
  private dueScan: Promise<GlobalDiscoverySummary> | undefined;

  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly jobRepository: JobRepository,
    private readonly careerPageFetcher: CareerPageFetcher,
    private readonly sourceRepository: DiscoverySourceRepository,
    private readonly bootstrapSources: DiscoverySource[] = defaultDiscoverySources
  ) {}

  async discoverForProfile(userId: string, profileId: string): Promise<ProfileDiscoverySummary> {
    const profile = await this.profileRepository.findById(userId, profileId);
    if (profile === null) throw new HttpError(404, "Profile not found");

    // Users share one scan of overdue sources. A full scan per click would
    // overload the free host and repeat work the scheduler already does.
    const startedAt = new Date();
    const globalSummary = await this.discoverDueSources({ budgetMs: userScanBudgetMs });
    const matchingJobs = (await this.jobRepository.findDiscoveredSince(startedAt))
      .filter((job) => isProfileMatch(job, profile))
      .map((job): DiscoveredJob => ({ job, created: true }));
    const matchingIds = new Set(matchingJobs.map(({ job }) => job.id));

    return {
      checked: globalSummary.checked,
      skippedSources: 0,
      created: matchingJobs.filter((item) => item.created).length,
      updated: matchingJobs.filter((item) => !item.created).length,
      skippedIneligible:
        globalSummary.sources.reduce((total, source) => total + source.normalized, 0) - matchingJobs.length,
      failed: globalSummary.failed,
      globallyCreated: globalSummary.created,
      globallyUpdated: globalSummary.updated,
      jobs: matchingJobs.map(({ job }) => job),
      sources: globalSummary.sources.map((source) => {
        const sourceJobs = matchingJobs.filter(
          ({ job }) => matchingIds.has(job.id) && normalizeText(job.companyName) === normalizeText(source.companyName)
        );
        return {
          ...source,
          stored: sourceJobs.length,
          skippedIneligible: Math.max(0, source.normalized - sourceJobs.length)
        };
      })
    };
  }

  async discoverAllSources(profile?: CareerProfile): Promise<GlobalDiscoverySummary> {
    await this.sourceRepository.ensureSources(this.bootstrapSources);
    const sources = await this.sourceRepository.findActive();
    const summary: GlobalDiscoverySummary = {
      checked: 0,
      created: 0,
      updated: 0,
      failed: 0,
      jobs: [],
      sources: []
    };

    for (let offset = 0; offset < sources.length; offset += sourceConcurrency) {
      const outcomes = await Promise.all(
        sources.slice(offset, offset + sourceConcurrency).map((source) => this.discoverSource(source, profile))
      );
      for (const outcome of outcomes) {
        summary.checked += 1;
        summary.created += outcome.result.created;
        summary.updated += outcome.result.updated;
        summary.failed += outcome.result.failed ? 1 : 0;
        summary.jobs.push(...outcome.jobs);
        summary.sources.push(outcome.result);
      }
    }

    return summary;
  }

  /**
   * Scans only sources that are overdue, most overdue first, and stops starting
   * new work when the time budget is spent. Running this often keeps the whole
   * catalog fresh without one long scan that a sleeping free-tier host can't finish.
   */
  async discoverDueSources(options: DueDiscoveryOptions): Promise<GlobalDiscoverySummary> {
    this.dueScan ??= this.scanDueSources(options).finally(() => {
      this.dueScan = undefined;
    });
    return this.dueScan;
  }

  private async scanDueSources(options: DueDiscoveryOptions): Promise<GlobalDiscoverySummary> {
    const now = options.now ?? new Date();
    const deadline = Date.now() + options.budgetMs;
    await this.sourceRepository.ensureSources(this.bootstrapSources);
    const due = (await this.sourceRepository.findActiveWithState()).filter(
      (source) =>
        source.lastCheckedAt === null ||
        now.getTime() - source.lastCheckedAt.getTime() >= rescanIntervalMs(source.provider, options.rescanMs)
    );
    const summary: GlobalDiscoverySummary = { checked: 0, created: 0, updated: 0, failed: 0, jobs: [], sources: [] };

    for (let offset = 0; offset < due.length && Date.now() < deadline; offset += sourceConcurrency) {
      const outcomes = await Promise.all(
        due.slice(offset, offset + sourceConcurrency).map((source) => this.discoverSource(source))
      );
      for (const outcome of outcomes) {
        summary.checked += 1;
        summary.created += outcome.result.created;
        summary.updated += outcome.result.updated;
        summary.failed += outcome.result.failed ? 1 : 0;
        summary.sources.push(outcome.result);
      }
    }
    return summary;
  }

  async discoverSourceById(sourceId: string): Promise<ProfileDiscoverySourceResult> {
    const source = await this.sourceRepository.findActiveById(sourceId);
    if (source === null) {
      throw new Error(`Active discovery source not found: ${sourceId}`);
    }

    const outcome = await this.discoverSource(source);
    if (outcome.result.failed) {
      throw new Error(outcome.result.error ?? `Discovery source failed: ${sourceId}`);
    }

    return outcome.result;
  }

  private async discoverSource(source: DiscoverySource, profile?: CareerProfile): Promise<SourceDiscoveryOutcome> {
    const startedAt = new Date();
    console.info(`[discovery] source=${source.id} provider=${source.provider} status=started`);
    const result: ProfileDiscoverySourceResult = {
      sourceId: source.id,
      companyName: source.companyName,
      provider: source.provider,
      fetched: 0,
      normalized: 0,
      stored: 0,
      created: 0,
      updated: 0,
      skippedIneligible: 0,
      failed: false,
      failedPostings: 0
    };
    const jobs: DiscoveredJob[] = [];
    const seenJobIds = new Set<string>();
    let firstPostingError: string | undefined;

    try {
      const rawJobs = await this.careerPageFetcher.fetchJobs(toCompanyWatch(source));
      result.fetched = rawJobs.length;

      for (const rawJob of rawJobs) {
        try {
          const normalizedJob = normalizeRawJobPosting(rawJob);
          if (source.stage !== undefined) normalizedJob.companyStage = source.stage;
          normalizedJob.niches = classifyJobTags(normalizedJob, nicheHintsFor(source));
          const persisted = await this.jobRepository.upsertBySourceUrl(normalizedJob);
          seenJobIds.add(persisted.job.id);
          result.normalized += 1;
          result.stored += 1;
          if (persisted.created) result.created += 1;
          else result.updated += 1;
          // Scheduled scans only need persistence and metrics. Keeping every
          // full description alive until all sources finish exhausted Render.
          if (profile !== undefined && isProfileMatch(persisted.job, profile)) {
            jobs.push(persisted);
          }
        } catch (error) {
          result.failedPostings += 1;
          firstPostingError ??= error instanceof Error ? error.message : String(error);
        }
      }
      if (result.fetched > 0 && result.stored === 0) {
        throw new Error(`Fetched ${result.fetched} postings but stored none: ${firstPostingError ?? "unknown reason"}`);
      }
      if (result.failedPostings > 0) {
        console.warn(`[discovery] source=${source.id} dropped ${result.failedPostings}/${result.fetched} postings: ${firstPostingError}`);
      }
    } catch (error) {
      result.failed = true;
      result.error = error instanceof Error ? error.message : "Unknown discovery error";
      console.error(
        `[discovery] source=${source.id} provider=${source.provider} status=failed error=${result.error}`
      );
    }

    try {
      const complete =
        !result.failed &&
        result.failedPostings === 0 &&
        result.fetched > 0 &&
        !snapshotUnreliableProviders.has(source.provider);
      const snapshot = await this.jobRepository.syncSourceSnapshot({
        sourceId: source.id,
        seenJobIds: [...seenJobIds],
        complete,
        now: new Date()
      });
      if (snapshot.skippedMassExpiry) {
        console.warn(`[discovery] source=${source.id} skipped expiring removed jobs: too many missing at once`);
      } else if (snapshot.expired > 0) {
        console.info(`[discovery] source=${source.id} expired ${snapshot.expired} removed job(s)`);
      }
    } catch (error) {
      console.error(`[discovery] source=${source.id} snapshot sync failed: ${error instanceof Error ? error.message : error}`);
    }

    await this.sourceRepository.recordRun(source.id, startedAt, new Date(), {
      fetched: result.fetched,
      normalized: result.normalized,
      created: result.created,
      updated: result.updated,
      failed: result.failedPostings + (result.failed ? 1 : 0),
      ...(result.error === undefined ? {} : { error: result.error })
    });
    if (!result.failed) {
      console.info(
        `[discovery] source=${source.id} provider=${source.provider} status=completed fetched=${result.fetched} stored=${result.stored}`
      );
    }
    return { result, jobs };
  }
}

function isProfileMatch(job: CanonicalJob, profile: CareerProfile): boolean {
  if (profile.excludedCompanies.some((company) => normalizeText(company) === normalizeText(job.companyName))) {
    return false;
  }
  const recommendation = buildRecommendation(job, profile);
  return recommendation.eligibility !== "INELIGIBLE" && isStrictProfileMatch(job, profile);
}

function toCompanyWatch(source: DiscoverySource): CompanyWatch {
  return {
    id: source.id,
    userId: "system",
    profileId: "global",
    companyName: source.companyName,
    careersUrl: source.careersUrl,
    checkCadenceDays: 1,
    isActive: true,
    createdAt: new Date()
  };
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").replace(/\s+/g, " ").trim();
}
