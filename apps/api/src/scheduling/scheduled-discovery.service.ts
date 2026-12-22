import type { CanonicalJob } from "@roleradar/domain";

import type { NotificationRepository } from "../notifications/notification.repository.js";
import type { ProfileRepository } from "../profiles/profile.repository.js";
import type { ProfileDiscoveryService } from "../discovery/profile-discovery.service.js";
import type { JobRepository } from "../jobs/job.repository.js";
import { matchesProfile } from "../recommendations/recommendation.service.js";
import type { WatchCheckerService } from "../watch-checker/watch-checker.service.js";

const staleJobWindowMs = 30 * 24 * 60 * 60 * 1000;

export interface ScheduledDiscoverySummary {
  profilesChecked: number;
  created: number;
  updated: number;
  failed: number;
  expired: number;
  notificationsCreated: number;
}

export interface FreshnessTickSummary extends ScheduledDiscoverySummary {
  sourcesScanned: number;
}

export class ScheduledDiscoveryService {
  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly watchCheckerService: WatchCheckerService,
    private readonly profileDiscoveryService: ProfileDiscoveryService,
    private readonly notificationRepository: NotificationRepository,
    private readonly jobRepository: JobRepository
  ) {}

  async run(now = new Date()): Promise<ScheduledDiscoverySummary> {
    const summary: ScheduledDiscoverySummary = {
      profilesChecked: 0,
      created: 0,
      updated: 0,
      failed: 0,
      expired: 0,
      notificationsCreated: 0
    };

    const runStartedAt = new Date(now.getTime());
    const globalDiscovery = await this.profileDiscoveryService.discoverAllSources();
    const newJobs = await this.jobRepository.findDiscoveredSince(runStartedAt);
    summary.created = globalDiscovery.created;
    summary.updated = globalDiscovery.updated;
    summary.failed = globalDiscovery.failed;

    await this.checkProfiles(summary, newJobs, now);

    summary.expired = await this.jobRepository.expireStale(new Date(now.getTime() - staleJobWindowMs), now);

    return summary;
  }

  /**
   * One small slice of discovery: scans only overdue sources within a time
   * budget, then alerts profiles about jobs found in this slice. Meant to run
   * every few minutes so new postings reach users within the hour.
   */
  async runFreshnessTick(budgetMs: number, now = new Date()): Promise<FreshnessTickSummary> {
    const summary: FreshnessTickSummary = {
      profilesChecked: 0,
      created: 0,
      updated: 0,
      failed: 0,
      expired: 0,
      notificationsCreated: 0,
      sourcesScanned: 0
    };

    const tickStartedAt = new Date(now.getTime());
    const discovery = await this.profileDiscoveryService.discoverDueSources({ budgetMs, now });
    summary.sourcesScanned = discovery.checked;
    summary.created = discovery.created;
    summary.updated = discovery.updated;
    summary.failed = discovery.failed;

    if (discovery.created > 0) {
      const newJobs = await this.jobRepository.findDiscoveredSince(tickStartedAt);
      await this.checkProfiles(summary, newJobs, now, false);
    }
    summary.expired = await this.jobRepository.expireStale(new Date(now.getTime() - staleJobWindowMs), now);
    return summary;
  }

  private async checkProfiles(
    summary: ScheduledDiscoverySummary,
    newJobs: CanonicalJob[],
    now: Date,
    includeWatches = true
  ): Promise<void> {
    for (const { userId, profile } of await this.profileRepository.findAllOwned()) {
      summary.profilesChecked += 1;
      const watchSummary = includeWatches
        ? await this.watchCheckerService.checkDueProfileWatches(userId, profile.id, now)
        : { created: 0, updated: 0, failed: 0 };
      // New jobs from the shared catalog count too, not only the user's own watches.
      const catalogMatches = newJobs.filter((job) => matchesProfile(job, profile)).length;
      const newProfileMatches = Math.max(watchSummary.created, catalogMatches);
      summary.created += watchSummary.created;
      summary.updated += watchSummary.updated;
      summary.failed += watchSummary.failed;

      if (newProfileMatches > 0) {
        await this.notificationRepository.create({
          userId,
          profileId: profile.id,
          type: "NEW_MATCHES",
          jobCount: newProfileMatches,
          message: `${newProfileMatches} new matching job${newProfileMatches === 1 ? "" : "s"} found for ${profile.name}.`
        });
        summary.notificationsCreated += 1;
      }
    }
  }
}
