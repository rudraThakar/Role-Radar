import { companyKey } from "@roleradar/domain";

import type { CompanyWatchRepository } from "../company-watches/company-watch.repository.js";
import type { NotificationRepository } from "../notifications/notification.repository.js";
import type { ProfileRepository } from "../profiles/profile.repository.js";
import type { ProfileDiscoveryService } from "../discovery/profile-discovery.service.js";
import type { JobRepository } from "../jobs/job.repository.js";
import { matchesProfile, profileForWatch } from "../recommendations/recommendation.service.js";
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

const alertLookbackMs = 6 * 60 * 60 * 1000;

export class ScheduledDiscoveryService {
  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly watchCheckerService: WatchCheckerService,
    private readonly profileDiscoveryService: ProfileDiscoveryService,
    private readonly notificationRepository: NotificationRepository,
    private readonly jobRepository: JobRepository,
    private readonly companyWatchRepository?: Pick<CompanyWatchRepository, "findForProfile">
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
    summary.created = globalDiscovery.created;
    summary.updated = globalDiscovery.updated;
    summary.failed = globalDiscovery.failed;

    await this.checkProfiles(summary, runStartedAt, now);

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

    await this.checkProfiles(summary, tickStartedAt, now);
    summary.expired = await this.jobRepository.expireStale(new Date(now.getTime() - staleJobWindowMs), now);
    return summary;
  }

  private async checkProfiles(summary: ScheduledDiscoverySummary, startedAt: Date, now: Date): Promise<void> {
    // Follow-up checks of users' own career links run first, so the jobs they add are alerted too.
    const owned = await this.profileRepository.findAllOwned();
    const createdByWatches = new Map<string, number>();
    for (const { userId, profile } of owned) {
      summary.profilesChecked += 1;
      const watchSummary = await this.watchCheckerService.checkDueProfileWatches(userId, profile.id, now);
      createdByWatches.set(profile.id, watchSummary.created);
      summary.created += watchSummary.created;
      summary.updated += watchSummary.updated;
      summary.failed += watchSummary.failed;
    }

    // Look back past this run: jobs found by a user's own scan, or by a run cut
    // short by a restart, still have to reach everyone they match.
    const recentJobs = await this.jobRepository.findDiscoveredSince(
      new Date(Math.min(startedAt.getTime(), now.getTime() - alertLookbackMs))
    );
    if (recentJobs.length === 0 && summary.created === 0) return;

    const lastAlerts = new Map<string, number>();
    for (const userId of new Set(owned.map((entry) => entry.userId))) {
      for (const { profileId, createdAt } of await this.notificationRepository.listForUser(userId)) {
        lastAlerts.set(profileId, Math.max(lastAlerts.get(profileId) ?? 0, createdAt.getTime()));
      }
    }
    for (const { userId, profile } of owned) {
      const lastAlert = lastAlerts.get(profile.id) ?? 0;
      const newJobs = recentJobs.filter((job) => job.discoveredAt.getTime() > lastAlert);
      const watches = (await this.companyWatchRepository?.findForProfile(userId, profile.id)) ?? [];
      const atFavorites = newJobs.filter((job) =>
        watches.some(
          (watch) =>
            watch.isActive &&
            companyKey(watch.companyName) === companyKey(job.companyName) &&
            matchesProfile(job, profileForWatch(profile, watch))
        )
      );
      const favoriteIds = new Set(atFavorites.map((job) => job.id));
      const matches = newJobs.filter((job) => favoriteIds.has(job.id) || matchesProfile(job, profile)).length;
      const total = Math.max(createdByWatches.get(profile.id) ?? 0, matches);
      if (total === 0) continue;

      const companies = [...new Set(atFavorites.map((job) => job.companyName))];
      const named = companies.slice(0, 3).join(", ") + (companies.length > 3 ? ` and ${companies.length - 3} more` : "");
      await this.notificationRepository.create({
        userId,
        profileId: profile.id,
        type: "NEW_MATCHES",
        jobCount: total,
        message:
          `${total} new matching job${total === 1 ? "" : "s"} found for ${profile.name}` +
          (atFavorites.length === 0 ? "." : `, including ${atFavorites.length} at companies you follow (${named}).`)
      });
      summary.notificationsCreated += 1;
    }
  }
}
