import {
  buildRecommendation,
  classifyJobDomain,
  normalizeText,
  roleTitleMatches,
  sharesSpecialization,
  type CanonicalJob,
  type CareerProfile,
  type RecommendationExplanation
} from "@roleradar/domain";

import type { JobRepository } from "../jobs/job.repository.js";
import type { JobStateRepository } from "../job-states/job-state.repository.js";
import type { JobStateValue } from "../job-states/job-state.types.js";
import type { ProfileRepository } from "../profiles/profile.repository.js";
import { HttpError } from "../shared/http-error.js";

export interface JobRecommendation extends RecommendationExplanation {
  job: CanonicalJob;
  state?: JobStateValue;
}

export interface FeedFilters {
  location?: string | undefined;
  domain?: string | undefined;
  seniority?: string | undefined;
  workMode?: string | undefined;
  companyType?: string | undefined;
}

export function matchesFeedFilters(job: CanonicalJob, filters: FeedFilters): boolean {
  const location = filters.location?.trim().toLowerCase() ?? "";
  const matchesLocation =
    location.length === 0 ||
    job.locations.some((value) => value.toLowerCase().includes(location)) ||
    (job.workMode === "REMOTE" && "remote".includes(location));

  return (
    matchesLocation &&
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
    private readonly jobStateRepository: JobStateRepository
  ) {}

  async listRecommendations(
    userId: string,
    profileId: string,
    options: { offset?: number; limit?: number; filters?: FeedFilters } = {}
  ): Promise<RecommendationPage> {
    const profile = await this.profileRepository.findById(userId, profileId);
    if (profile === null) {
      throw new HttpError(404, "Profile not found");
    }

    const limit = Math.min(Math.max(options.limit ?? defaultPageSize, 1), maxPageSize);
    const offset = Math.max(options.offset ?? 0, 0);

    const [ranked, states] = await Promise.all([
      this.rankedFor(profile),
      this.jobStateRepository.findForProfile(userId, profileId)
    ]);
    const stateByJobId = new Map(states.map((jobState) => [jobState.jobId, jobState.state]));

    const visible: JobRecommendation[] = [];
    for (const recommendation of ranked) {
      const state = stateByJobId.get(recommendation.job.id);
      if (state === "HIDDEN") continue;
      if (options.filters !== undefined && !matchesFeedFilters(recommendation.job, options.filters)) continue;
      visible.push(state === undefined ? recommendation : { ...recommendation, state });
    }

    const data = visible.slice(offset, offset + limit);
    const nextOffset = offset + data.length < visible.length ? offset + data.length : null;
    return { data, page: { total: visible.length, offset, limit, nextOffset } };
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
