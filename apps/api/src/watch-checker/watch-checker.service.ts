import type { CanonicalJob, CareerProfile } from "@roleradar/domain";

import type { CompanyWatch } from "../company-watches/company-watch.types.js";
import type { CompanyCatalog } from "../companies/company-catalog.js";
import { isLikelyRealJobSourceUrl, type JobRepository } from "../jobs/job.repository.js";
import type { CompanyWatchRepository } from "../company-watches/company-watch.repository.js";
import { normalizeRawJobPosting } from "../ingestion/job-normalizer.js";
import type { ProfileRepository } from "../profiles/profile.repository.js";
import { matchesProfile, profileForWatch } from "../recommendations/recommendation.service.js";
import type { CareerPageFetcher } from "./career-page-fetcher.js";

export interface WatchCheckSummary {
  checked: number;
  skipped: number;
  created: number;
  updated: number;
  failed: number;
  filtered?: number;
  jobs: CanonicalJob[];
}

export class WatchCheckerService {
  constructor(
    private readonly companyWatchRepository: CompanyWatchRepository,
    private readonly jobRepository: JobRepository,
    private readonly careerPageFetcher: CareerPageFetcher,
    private readonly profileRepository?: ProfileRepository,
    private readonly catalog?: Pick<CompanyCatalog, "resolve">
  ) {}

  async checkDueWatches(now = new Date()): Promise<WatchCheckSummary> {
    const watches = await this.companyWatchRepository.findActive();
    return this.checkWatches(
      watches.filter((watch) => isDue(watch, now)),
      now,
      watches.filter((watch) => !isDue(watch, now)).length
    );
  }

  async checkProfileWatches(userId: string, profileId: string, now = new Date()): Promise<WatchCheckSummary> {
    const watches = await this.companyWatchRepository.findForProfile(userId, profileId);
    const profile = await this.getProfile(userId, profileId);
    return this.checkWatches(
      watches.filter((watch) => watch.isActive),
      now,
      0,
      profile
    );
  }

  async checkDueProfileWatches(userId: string, profileId: string, now = new Date()): Promise<WatchCheckSummary> {
    const watches = await this.companyWatchRepository.findForProfile(userId, profileId);
    const activeWatches = watches.filter((watch) => watch.isActive);
    return this.checkWatches(
      activeWatches.filter((watch) => isDue(watch, now)),
      now,
      activeWatches.filter((watch) => !isDue(watch, now)).length,
      await this.getProfile(userId, profileId)
    );
  }

  private async checkWatches(
    watches: CompanyWatch[],
    now: Date,
    skipped = 0,
    profile?: CareerProfile
  ): Promise<WatchCheckSummary> {
    const summary: WatchCheckSummary = {
      checked: 0,
      skipped,
      created: 0,
      updated: 0,
      failed: 0,
      filtered: 0,
      jobs: []
    };

    for (const watch of watches) {
      try {
        const known = await this.catalog?.resolve(watch.companyName);
        if (known !== undefined) {
          // Shared discovery already scans this company for everyone; fetching it
          // again per user would only slow the free host and trip rate limits.
          if (known.status === "UNREACHABLE") {
            throw new Error(`${known.companyName}'s careers site is not responding. We keep retrying.`);
          }
          await this.companyWatchRepository.markSucceeded(watch.userId, watch.profileId, watch.id, known.lastCheckedAt ?? now);
          summary.checked += 1;
          continue;
        }

        const rawJobs = await this.careerPageFetcher.fetchJobs(watch);
        const target = profile === undefined ? undefined : profileForWatch(profile, watch);
        let readable = 0;
        for (const rawJob of rawJobs) {
          const normalizedJob = normalizeRawJobPosting(rawJob);
          if (!isLikelyRealJobSourceUrl(normalizedJob.sourceUrl)) continue;
          readable += 1;
          if (target !== undefined && !matchesProfile({ id: "candidate", ...normalizedJob, evidence: [] }, target)) {
            summary.filtered = (summary.filtered ?? 0) + 1;
            continue;
          }
          const result = await this.jobRepository.upsertBySourceUrl(normalizedJob);
          summary.jobs.push(result.job);
          if (result.created) {
            summary.created += 1;
          } else {
            summary.updated += 1;
          }
        }
        if (readable === 0) {
          // Saying "checked" here would let the user believe the company is covered.
          throw new Error(
            "We couldn't read any jobs from this page, so this company is not being tracked. Try the page that lists its open jobs."
          );
        }

        await this.companyWatchRepository.markSucceeded(watch.userId, watch.profileId, watch.id, now);
        summary.checked += 1;
      } catch (error) {
        summary.failed += 1;
        await this.companyWatchRepository.markFailed(
          watch.userId,
          watch.profileId,
          watch.id,
          now,
          error instanceof Error ? error.message : "Unknown connector failure"
        );
        console.error(`Failed to check ${watch.companyName}:`, error instanceof Error ? error.message : error);
      }
    }

    return summary;
  }

  private async getProfile(userId: string, profileId: string): Promise<CareerProfile | undefined> {
    if (this.profileRepository === undefined) return undefined;
    const profile = await this.profileRepository.findById(userId, profileId);
    return profile ?? undefined;
  }
}

function isDue(watch: CompanyWatch, now: Date): boolean {
  // A failed attempt counts as an attempt, or a broken page would be fetched on every tick.
  const lastAttempt = Math.max(watch.lastCheckedAt?.getTime() ?? 0, watch.lastFailureAt?.getTime() ?? 0);
  return lastAttempt === 0 || lastAttempt + watch.checkCadenceDays * 24 * 60 * 60 * 1000 <= now.getTime();
}
