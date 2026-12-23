import {
  buildRecommendation,
  classifyJobDomain,
  companyKey,
  normalizeText,
  roleTitleMatches,
  sharesSpecialization,
  type CanonicalJob,
  type CareerProfile,
  type RecommendationExplanation
} from "@roleradar/domain";

import type { CompanyWatchRepository } from "../company-watches/company-watch.repository.js";
import type { CompanyWatch } from "../company-watches/company-watch.types.js";
import { matchesSearchText, type JobRepository } from "../jobs/job.repository.js";
import type { JobStateRepository } from "../job-states/job-state.repository.js";
import type { JobStateValue } from "../job-states/job-state.types.js";
import type { ProfileRepository } from "../profiles/profile.repository.js";
import { HttpError } from "../shared/http-error.js";

export interface JobRecommendation extends RecommendationExplanation {
  job: CanonicalJob;
  state?: JobStateValue;
  /** The employer is one the user follows on this profile. */
  isFavoriteCompany?: boolean;
  /** Combined feed only: every profile this job matches. */
  matchedProfiles?: Array<{ id: string; name: string }>;
}

export interface FavoriteCompanySummary {
  companyName: string;
  openJobs: number;
  matchingJobs: number;
}

export interface FeedFilters {
  location?: string | undefined;
  domain?: string | undefined;
  seniority?: string | undefined;
  workMode?: string | undefined;
  companyType?: string | undefined;
  /** Words to find in the title, company or location. */
  q?: string | undefined;
}

export function matchesFeedFilters(job: CanonicalJob, filters: FeedFilters): boolean {
  const location = filters.location?.trim().toLowerCase() ?? "";
  const matchesLocation =
    location.length === 0 ||
    job.locations.some((value) => value.toLowerCase().includes(location)) ||
    (job.workMode === "REMOTE" && "remote".includes(location));

  return (
    matchesLocation &&
    (filters.q === undefined || filters.q.trim() === "" || matchesSearchText(job, filters.q)) &&
    (filters.domain === undefined || filters.domain === "" || (job.domains as string[]).includes(filters.domain)) &&
    (filters.seniority === undefined || filters.seniority === "" || job.seniority === filters.seniority) &&
    (filters.workMode === undefined || filters.workMode === "" || job.workMode === filters.workMode) &&
    (filters.companyType === undefined ||
      filters.companyType === "" ||
      (filters.companyType === "STARTUP" ? job.companyStage === "STARTUP" : job.companyStage !== "STARTUP"))
  );
}

export interface RecommendationPage {
  data: JobRecommendation[];
  page: { total: number; offset: number; limit: number; nextOffset: number | null };
  /** Favourite-companies feed only: what each followed company has open. */
  companies?: FavoriteCompanySummary[];
}

export const defaultPageSize = 40;
export const maxPageSize = 100;
const rankingCacheTtlMs = 60_000;
// Render free has 512 MB RAM; each entry can hold thousands of ranked jobs.
const rankingCacheMaxEntries = 25;

interface RankedEntry {
  expiresAt: number;
  ranked: JobRecommendation[];
}

export class RecommendationService {
  // Ranking is the expensive part (score every candidate). It depends only on
  // the profile and the job set, so cache it briefly; per-user job state is
  // applied on every request so save/hide takes effect immediately.
  private readonly rankingCache = new Map<string, RankedEntry>();
  private readonly inFlight = new Map<string, Promise<JobRecommendation[]>>();

  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly jobRepository: JobRepository,
    private readonly jobStateRepository: JobStateRepository,
    private readonly companyWatchRepository?: Pick<CompanyWatchRepository, "findForProfile">
  ) {}

  async listRecommendations(userId: string, profileId: string, options: FeedOptions = {}): Promise<RecommendationPage> {
    const profile = await this.profileRepository.findById(userId, profileId);
    if (profile === null) {
      throw new HttpError(404, "Profile not found");
    }

    const { visible, companies } = await this.visibleFor(userId, profile, options);
    return { ...paginate(visible, options), ...(companies === undefined ? {} : { companies }) };
  }

  /** One feed across all of a user's profiles; a job matching several appears once. */
  async listCombined(userId: string, options: FeedOptions = {}): Promise<RecommendationPage> {
    const merged = new Map<string, JobRecommendation>();
    const companies = new Map<string, FavoriteCompanySummary>();
    for (const profile of await this.profileRepository.findAll(userId)) {
      const feed = await this.visibleFor(userId, profile, options);
      for (const recommendation of feed.visible) {
        const existing = merged.get(recommendation.job.id);
        const matchedProfiles = [...(existing?.matchedProfiles ?? []), { id: profile.id, name: profile.name }];
        const better = existing === undefined || recommendation.score > existing.score ? recommendation : existing;
        const isFavoriteCompany = existing?.isFavoriteCompany === true || recommendation.isFavoriteCompany === true;
        merged.set(recommendation.job.id, { ...better, matchedProfiles, ...(isFavoriteCompany ? { isFavoriteCompany } : {}) });
      }
      for (const company of feed.companies ?? []) {
        const key = companyKey(company.companyName);
        const previous = companies.get(key);
        companies.set(key, { ...company, matchingJobs: Math.max(company.matchingJobs, previous?.matchingJobs ?? 0) });
      }
    }
    const visible = [...merged.values()].sort((left, right) => right.score - left.score);
    return { ...paginate(visible, options), ...(options.favoritesOnly === true ? { companies: [...companies.values()] } : {}) };
  }

  private async visibleFor(
    userId: string,
    profile: CareerProfile,
    options: FeedOptions
  ): Promise<{ visible: JobRecommendation[]; companies?: FavoriteCompanySummary[] }> {
    const [watches, states] = await Promise.all([
      this.companyWatchRepository?.findForProfile(userId, profile.id) ?? [],
      this.jobStateRepository.findForProfile(userId, profile.id)
    ]);
    const followed = watches.filter((watch) => watch.isActive);
    const favoriteKeys = new Set(followed.map((watch) => companyKey(watch.companyName)));
    const withFavorites: CareerProfile = {
      ...profile,
      targetCompanies: [...new Set([...profile.targetCompanies, ...followed.map((watch) => watch.companyName)])].sort()
    };
    const ranked =
      options.favoritesOnly === true ? await this.rankedAtFavorites(withFavorites, followed) : await this.rankedFor(withFavorites);

    const stateByJobId = new Map(states.map((jobState) => [jobState.jobId, jobState.state]));
    const visible: JobRecommendation[] = [];
    for (const recommendation of ranked) {
      const state = stateByJobId.get(recommendation.job.id);
      if (state === "HIDDEN") continue;
      if (options.filters !== undefined && !matchesFeedFilters(recommendation.job, options.filters)) continue;
      visible.push({
        ...recommendation,
        ...(state === undefined ? {} : { state }),
        ...(favoriteKeys.has(companyKey(recommendation.job.companyName)) ? { isFavoriteCompany: true } : {})
      });
    }
    if (options.favoritesOnly !== true) return { visible };

    const open = await this.jobRepository.countOpenByCompany();
    const matching = new Map<string, number>();
    for (const { job } of visible) matching.set(companyKey(job.companyName), (matching.get(companyKey(job.companyName)) ?? 0) + 1);
    const companies = followed.map((watch) => ({
      companyName: watch.companyName,
      openJobs: open.get(companyKey(watch.companyName)) ?? 0,
      matchingJobs: matching.get(companyKey(watch.companyName)) ?? 0
    }));
    return { visible, companies };
  }

  private async rankedAtFavorites(profile: CareerProfile, watches: CompanyWatch[]): Promise<JobRecommendation[]> {
    // Companies sharing the same roles share one ranking pass.
    const groups = new Map<string, { target: CareerProfile; companies: Set<string> }>();
    for (const watch of watches) {
      const target = profileForWatch(profile, watch);
      const key = JSON.stringify(target.preferredRoles);
      const group = groups.get(key) ?? { target, companies: new Set<string>() };
      group.companies.add(companyKey(watch.companyName));
      groups.set(key, group);
    }
    const found = new Map<string, JobRecommendation>();
    for (const { target, companies } of groups.values()) {
      for (const recommendation of await this.rankedFor(target)) {
        if (companies.has(companyKey(recommendation.job.companyName))) found.set(recommendation.job.id, recommendation);
      }
    }
    return [...found.values()].sort((left, right) => right.score - left.score);
  }

  private rankedFor(profile: CareerProfile): Promise<JobRecommendation[]> {
    const key = JSON.stringify(profile);
    const now = Date.now();
    const cached = this.rankingCache.get(key);
    if (cached !== undefined && cached.expiresAt > now) {
      return Promise.resolve(cached.ranked);
    }

    const pending = this.inFlight.get(key);
    if (pending !== undefined) return pending;

    const computation = this.computeRanking(profile)
      .then((ranked) => {
        if (this.rankingCache.size >= rankingCacheMaxEntries) {
          const oldest = this.rankingCache.keys().next().value;
          if (oldest !== undefined) this.rankingCache.delete(oldest);
        }
        this.rankingCache.set(key, { expiresAt: Date.now() + rankingCacheTtlMs, ranked });
        return ranked;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, computation);
    return computation;
  }

  private async computeRanking(profile: CareerProfile): Promise<JobRecommendation[]> {
    const jobs = await this.jobRepository.findCandidatesForProfile(profile);
    const ranked = jobs
      .map((job): JobRecommendation => ({ job, ...buildRecommendation(job, profile) }))
      .filter((recommendation) => recommendation.eligibility !== "INELIGIBLE")
      .filter((recommendation) => isStrictProfileMatch(recommendation.job, profile))
      .sort((left, right) => right.score - left.score)
      // The feed only previews descriptions; full text made responses multi-MB.
      .map((recommendation) => ({
        ...recommendation,
        job: { ...recommendation.job, description: previewDescription(recommendation.job.description) }
      }));

    return diversifyByCompany(ranked);
  }
}

export interface FeedOptions {
  offset?: number;
  limit?: number;
  filters?: FeedFilters;
  /** Only jobs at companies the user follows, using each company's chosen roles. */
  favoritesOnly?: boolean;
}

function paginate(visible: JobRecommendation[], options: FeedOptions): RecommendationPage {
  const limit = Math.min(Math.max(options.limit ?? defaultPageSize, 1), maxPageSize);
  const offset = Math.max(options.offset ?? 0, 0);
  const data = visible.slice(offset, offset + limit);
  const nextOffset = offset + data.length < visible.length ? offset + data.length : null;
  return { data, page: { total: visible.length, offset, limit, nextOffset } };
}

/** The profile as it applies to one followed company: same limits, that company's roles. */
export function profileForWatch(profile: CareerProfile, watch: Pick<CompanyWatch, "roles">): CareerProfile {
  return watch.roles === undefined || watch.roles.length === 0 ? profile : { ...profile, preferredRoles: watch.roles };
}

/** True when the job passes every hard rule for the profile (same gate as the feed). */
export function matchesProfile(job: CanonicalJob, profile: CareerProfile): boolean {
  return buildRecommendation(job, profile).eligibility !== "INELIGIBLE" && isStrictProfileMatch(job, profile);
}

export function isStrictProfileMatch(job: CanonicalJob, profile: CareerProfile): boolean {
  // The title names the same field of work as a target role. This is stronger
  // evidence than the keyword-based domain tag, so it decides on its own.
  if (profile.preferredRoles.some((role) => sharesSpecialization(job.title, role))) return true;

  // "General" profiles are defined purely by their target roles.
  if (profile.domain !== "GENERAL" && !job.domains.includes(profile.domain)) {
    return false;
  }

  if (profile.preferredRoles.length === 0) {
    // Without target roles only the title can prove the field; a passing
    // mention in the description is not enough.
    return profile.domain !== "GENERAL" && classifyJobDomain({ title: job.title, description: "", skills: [] }).domains.includes(profile.domain);
  }

  const jobRoleText = normalizeText(job.title);
  return profile.preferredRoles.some((role) => {
    const normalizedRole = normalizeText(role);
    return roleTitleMatches(jobRoleText, normalizedRole);
  });
}

function previewDescription(description: string): string {
  const normalized = description.replace(/\s+/g, " ").trim();
  return normalized.length <= 600 ? normalized : `${normalized.slice(0, 597).trimEnd()}...`;
}

const startupLocationBoost = 6;
const repeatCompanyPenalty = 5;

// Keeps one employer from filling the first page: each additional job from the
// same company is ranked a little lower, and startups in the user's preferred
// location get a boost. The reported score itself is not altered.
export function diversifyByCompany(recommendations: JobRecommendation[]): JobRecommendation[] {
  const seenPerCompany = new Map<string, number>();

  return recommendations
    .map((recommendation) => {
      const company = normalizeText(recommendation.job.companyName);
      const position = seenPerCompany.get(company) ?? 0;
      seenPerCompany.set(company, position + 1);

      const locationMatches = Number(recommendation.evidence.locationMatches ?? 0);
      const boost = recommendation.job.companyStage === "STARTUP" && locationMatches > 0 ? startupLocationBoost : 0;
      return { recommendation, rank: recommendation.score + boost - position * repeatCompanyPenalty };
    })
    .sort((left, right) => right.rank - left.rank || right.recommendation.score - left.recommendation.score)
    .map(({ recommendation }) => recommendation);
}
