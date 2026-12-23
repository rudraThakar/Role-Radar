import { jobTagCatalog, jobTags, type CanonicalJob, type JobTag, type WorkMode, workModes } from "@roleradar/domain";

import type { JobRepository, PublicJobQuery } from "../jobs/job.repository.js";
import { HttpError } from "../shared/http-error.js";

export const publicPageSize = 30;
export const publicMaxPageSize = 60;
const nicheCountsTtlMs = 5 * 60_000;

export interface NicheSummary {
  niche: JobTag;
  label: string;
  group: string;
  count: number;
}

export interface PublicJobPage {
  data: Array<Omit<CanonicalJob, "evidence" | "description"> & { description: string }>;
  page: { total: number; offset: number; limit: number; nextOffset: number | null };
}

export class PublicBoardService {
  private nicheCache: { expiresAt: number; value: NicheSummary[] } | undefined;

  constructor(private readonly jobRepository: JobRepository) {}

  async listNiches(): Promise<NicheSummary[]> {
    const cached = this.nicheCache;
    if (cached !== undefined && cached.expiresAt > Date.now()) return cached.value;

    const counts = await this.jobRepository.countByNiche();
    const value = jobTagCatalog.map((tag) => ({ ...tag, count: counts.get(tag.niche) ?? 0 }));
    this.nicheCache = { expiresAt: Date.now() + nicheCountsTtlMs, value };
    return value;
  }

  async searchJobs(params: {
    niche?: string | undefined;
    q?: string | undefined;
    workMode?: string | undefined;
    country?: string | undefined;
    offset?: number | undefined;
    limit?: number | undefined;
  }): Promise<PublicJobPage> {
    if (params.niche !== undefined && !(jobTags as readonly string[]).includes(params.niche)) {
      throw new HttpError(400, `niche must be one of: ${jobTags.join(", ")}`);
    }
    if (params.workMode !== undefined && !(workModes as readonly string[]).includes(params.workMode)) {
      throw new HttpError(400, `workMode must be one of: ${workModes.join(", ")}`);
    }

    const limit = Math.min(Math.max(params.limit ?? publicPageSize, 1), publicMaxPageSize);
    const offset = Math.max(params.offset ?? 0, 0);
    const query: PublicJobQuery = { offset, limit };
    if (params.niche !== undefined) query.niche = params.niche;
    if (params.q !== undefined && params.q.trim().length > 0) query.text = params.q.trim().slice(0, 80);
    if (params.workMode !== undefined) query.workMode = params.workMode as WorkMode;
    if (params.country !== undefined && params.country.trim().length > 0) query.country = params.country.trim().toLowerCase();

    const { jobs, total } = await this.jobRepository.searchPublic(query);
    const data = jobs.map(({ evidence: _evidence, ...job }) => ({ ...job, description: preview(job.description) }));
    return { data, page: { total, offset, limit, nextOffset: offset + data.length < total ? offset + data.length : null } };
  }
}

function preview(description: string): string {
  const normalized = description.replace(/\s+/g, " ").trim();
  return normalized.length <= 400 ? normalized : `${normalized.slice(0, 397).trimEnd()}...`;
}
