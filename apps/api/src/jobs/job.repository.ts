import { buildJobFingerprint, canonicalizeJobUrl, companyKey, homeCountryKeys, jobCountries, normalizeText, placeAliases, specializationsForRole, splitTagSelection, type CanonicalJob, type CareerProfile, type ProfileDomain, type WorkMode } from "@roleradar/domain";
import { Prisma, type ProfileDomain as PrismaProfileDomain, type PrismaClient } from "@prisma/client";

import type { CreateJobInput } from "./job.dto.js";

export interface JobRepository {
  findAll(): Promise<CanonicalJob[]>;
  findByDomain(domain: ProfileDomain): Promise<CanonicalJob[]>;
  /** Narrows by cheap hard constraints; exact eligibility is still decided by the domain layer. */
  findCandidatesForProfile(profile: CareerProfile): Promise<CanonicalJob[]>;
  /** Jobs first stored at or after `since` and not expired; used for new-match alerts. */
  findDiscoveredSince(since: Date): Promise<CanonicalJob[]>;
  searchPublic(query: PublicJobQuery): Promise<{ jobs: CanonicalJob[]; total: number }>;
  countByNiche(): Promise<Map<string, number>>;
  /** Open jobs per company, keyed by `companyKey`. */
  countOpenByCompany(): Promise<Map<string, number>>;
  findById(jobId: string): Promise<CanonicalJob | null>;
  create(input: CreateJobInput): Promise<CanonicalJob>;
  upsertBySourceUrl(input: CreateJobInput): Promise<{ job: CanonicalJob; created: boolean }>;
  expireStale(cutoff: Date, expiredAt: Date): Promise<number>;
  /**
   * Records which source each job was seen on and, when the scan was complete,
   * expires that source's jobs that vanished from its board. Refuses to expire
   * when most of the board disappears at once (likely a provider glitch).
   */
  syncSourceSnapshot(input: SourceSnapshot): Promise<{ expired: number; skippedMassExpiry: boolean }>;
}

export interface PublicJobQuery {
  niche?: string;
  text?: string;
  workMode?: WorkMode;
  country?: string;
  offset: number;
  limit: number;
}

export interface SourceSnapshot {
  sourceId: string;
  seenJobIds: string[];
  complete: boolean;
  now: Date;
}

const massExpiryMinimumJobs = 10;
const massExpiryMaxFraction = 0.5;

export function isMassExpiry(previouslyActive: number, missing: number): boolean {
  return previouslyActive >= massExpiryMinimumJobs && missing > previouslyActive * massExpiryMaxFraction;
}

export class InMemoryJobRepository implements JobRepository {
  private readonly jobs = new Map<string, CanonicalJob>();
  private readonly lastSeenAt = new Map<string, Date>();
  private readonly sourceByJobId = new Map<string, string>();

  async findAll(): Promise<CanonicalJob[]> {
    const now = Date.now();
    return [...this.jobs.values()].filter((job) => job.expiresAt === undefined || job.expiresAt.getTime() > now);
  }

  async findByDomain(domain: ProfileDomain): Promise<CanonicalJob[]> {
    return (await this.findAll()).filter((job) => job.domains.includes(domain));
  }

  async findCandidatesForProfile(_profile: CareerProfile): Promise<CanonicalJob[]> {
    // The domain layer makes the final decision, so no prefilter is needed here.
    return this.findAll();
  }

  async findDiscoveredSince(since: Date): Promise<CanonicalJob[]> {
    return (await this.findAll()).filter((job) => job.discoveredAt >= since);
  }

  async searchPublic(query: PublicJobQuery): Promise<{ jobs: CanonicalJob[]; total: number }> {
    const matches = (await this.findAll())
      .filter((job) => query.niche === undefined || (job.niches ?? []).includes(query.niche))
      .filter((job) => query.workMode === undefined || job.workMode === query.workMode)
      .filter((job) => query.country === undefined || jobCountries(job).includes(query.country))
      .filter((job) => query.text === undefined || matchesSearchText(job, query.text))
      .sort((left, right) => right.discoveredAt.getTime() - left.discoveredAt.getTime());
    return { jobs: matches.slice(query.offset, query.offset + query.limit), total: matches.length };
  }

  async countOpenByCompany(): Promise<Map<string, number>> {
    return sumByCompany((await this.findAll()).map((job) => ({ companyName: job.companyName, count: 1 })));
  }

  async countByNiche(): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const job of await this.findAll()) {
      for (const niche of job.niches ?? []) counts.set(niche, (counts.get(niche) ?? 0) + 1);
    }
    return counts;
  }

  async findById(jobId: string): Promise<CanonicalJob | null> {
    return this.jobs.get(jobId) ?? null;
  }

  async create(input: CreateJobInput): Promise<CanonicalJob> {
    const normalizedInput = normalizeJobUrls(input);
    const job: CanonicalJob = {
      id: crypto.randomUUID(),
      ...normalizedInput,
      evidence: []
    };

    this.jobs.set(job.id, job);
    this.lastSeenAt.set(job.id, new Date());
    return job;
  }

  async upsertBySourceUrl(input: CreateJobInput): Promise<{ job: CanonicalJob; created: boolean }> {
    const normalizedInput = normalizeJobUrls(input);
    if (!isLikelyRealJobSourceUrl(normalizedInput.sourceUrl)) {
      throw new Error(`Refusing to persist non-job source URL: ${input.sourceUrl}`);
    }

    const fingerprint = buildJobFingerprint(normalizedInput);
    const existingJob = [...this.jobs.values()].find(
      (job) => job.sourceUrl === normalizedInput.sourceUrl || buildJobFingerprint(job) === fingerprint
    );
    if (existingJob === undefined) {
      return { job: await this.create(normalizedInput), created: true };
    }

    const updatedJob = mergeJob(existingJob, normalizedInput);
    this.jobs.set(updatedJob.id, updatedJob);
    this.lastSeenAt.set(updatedJob.id, new Date());
    return { job: updatedJob, created: false };
  }

  async syncSourceSnapshot(input: SourceSnapshot): Promise<{ expired: number; skippedMassExpiry: boolean }> {
    const seen = new Set(input.seenJobIds);
    for (const jobId of seen) this.sourceByJobId.set(jobId, input.sourceId);
    if (!input.complete) return { expired: 0, skippedMassExpiry: false };

    const active = [...this.jobs.values()].filter(
      (job) => this.sourceByJobId.get(job.id) === input.sourceId && job.expiresAt === undefined
    );
    const missing = active.filter((job) => !seen.has(job.id));
    if (isMassExpiry(active.length, missing.length)) return { expired: 0, skippedMassExpiry: true };
    for (const job of missing) this.jobs.set(job.id, { ...job, expiresAt: input.now });
    return { expired: missing.length, skippedMassExpiry: false };
  }

  async expireStale(cutoff: Date, expiredAt: Date): Promise<number> {
    let expired = 0;
    for (const [jobId, lastSeenAt] of this.lastSeenAt) {
      const job = this.jobs.get(jobId);
      if (job !== undefined && job.expiresAt === undefined && lastSeenAt < cutoff) {
        this.jobs.set(jobId, { ...job, expiresAt: expiredAt });
        expired += 1;
      }
    }
    return expired;
  }
}

export class PrismaJobRepository implements JobRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findAll(): Promise<CanonicalJob[]> {
    const jobs = await this.prisma.job.findMany({
      where: {
        AND: [
          { sourceUrl: { not: { startsWith: "https://jobs.example.local/" } } },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }
        ]
      },
      orderBy: { discoveredAt: "desc" },
      take: 5000
    });

    return jobs.map(toCanonicalJob).filter((job) => isLikelyRealJobSourceUrl(job.sourceUrl));
  }

  async findByDomain(domain: ProfileDomain): Promise<CanonicalJob[]> {
    const jobs = await this.prisma.job.findMany({
      where: {
        domains: { has: domain as PrismaProfileDomain },
        AND: [
          { sourceUrl: { not: { startsWith: "https://jobs.example.local/" } } },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }
        ]
      },
      orderBy: { discoveredAt: "desc" },
      take: 5000
    });

    return jobs.map(toCanonicalJob).filter((job) => isLikelyRealJobSourceUrl(job.sourceUrl));
  }

  async findDiscoveredSince(since: Date): Promise<CanonicalJob[]> {
    const jobs = await this.prisma.job.findMany({
      where: {
        discoveredAt: { gte: since },
        AND: [
          { sourceUrl: { not: { startsWith: "https://jobs.example.local/" } } },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }
        ]
      },
      orderBy: { discoveredAt: "desc" },
      take: 5000
    });
    return jobs.map(toCanonicalJob).filter((job) => isLikelyRealJobSourceUrl(job.sourceUrl));
  }

  async searchPublic(query: PublicJobQuery): Promise<{ jobs: CanonicalJob[]; total: number }> {
    const and: Prisma.JobWhereInput[] = [
      { sourceUrl: { not: { startsWith: "https://jobs.example.local/" } } },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }
    ];
    if (query.niche !== undefined) and.push({ niches: { has: query.niche } });
    if (query.workMode !== undefined) and.push({ workMode: query.workMode });
    if (query.country !== undefined) and.push({ countries: { has: query.country } });
    if (query.text !== undefined) {
      const ids = await this.findIdsByText(query.text);
      if (ids !== undefined) and.push({ id: { in: ids } });
    }
    const where: Prisma.JobWhereInput = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.job.findMany({ where, orderBy: { discoveredAt: "desc" }, skip: query.offset, take: query.limit }),
      this.prisma.job.count({ where })
    ]);
    return { jobs: rows.map(toCanonicalJob), total };
  }

  /** Ids whose title, company or location match every search word; undefined when there is nothing to search. */
  private async findIdsByText(text: string): Promise<string[] | undefined> {
    const search = parseSearchText(text);
    if (search.words.length === 0) return undefined;
    // \m anchors at a word start, so "rtl" finds "RTL Design" but not "Portland".
    const haystack = Prisma.sql`("title" || ' ' || "companyName" || ' ' || ARRAY_TO_STRING("locations", ' '))`;
    const everyWord = Prisma.join(
      search.words.map((alternatives) => Prisma.sql`${haystack} ~* ${wordStartPattern(alternatives)}`),
      " AND "
    );
    const inField =
      search.fields.length === 0
        ? Prisma.sql`FALSE`
        : Prisma.sql`("niches" && ARRAY[${Prisma.join(search.fields)}]::TEXT[] AND ${
            search.otherWords.length === 0
              ? Prisma.sql`TRUE`
              : Prisma.join(
                  search.otherWords.map((alternatives) => Prisma.sql`${haystack} ~* ${wordStartPattern(alternatives)}`),
                  " AND "
                )
          })`;
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Job"
      WHERE ("expiresAt" IS NULL OR "expiresAt" > NOW()) AND ((${everyWord}) OR ${inField})
      ORDER BY "discoveredAt" DESC
      LIMIT ${maximumSearchMatches}
    `;
    return rows.map((row) => row.id);
  }

  async countOpenByCompany(): Promise<Map<string, number>> {
    const rows = await this.prisma.job.groupBy({
      by: ["companyName"],
      where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      _count: { _all: true }
    });
    return sumByCompany(rows.map((row) => ({ companyName: row.companyName, count: row._count._all })));
  }

  async countByNiche(): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ niche: string; count: bigint }>>`
      SELECT n AS niche, COUNT(*)::bigint AS count
      FROM "Job", UNNEST("niches") AS n
      WHERE ("expiresAt" IS NULL OR "expiresAt" > NOW())
        AND "sourceUrl" NOT LIKE 'https://jobs.example.local/%'
      GROUP BY n
    `;
    return new Map(rows.map((row) => [row.niche, Number(row.count)]));
  }

  async findCandidatesForProfile(profile: CareerProfile): Promise<CanonicalJob[]> {
    const jobs = await this.prisma.job.findMany({
      where: buildCandidateWhere(profile),
      orderBy: { discoveredAt: "desc" },
      take: 5000
    });

    return jobs.map(toCanonicalJob).filter((job) => isLikelyRealJobSourceUrl(job.sourceUrl));
  }

  async findById(jobId: string): Promise<CanonicalJob | null> {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId }
    });

    return job === null ? null : toCanonicalJob(job);
  }

  async create(input: CreateJobInput): Promise<CanonicalJob> {
    const normalizedInput = normalizeJobUrls(input);
    if (!isLikelyRealJobSourceUrl(normalizedInput.sourceUrl)) {
      throw new Error(`Refusing to persist non-job source URL: ${input.sourceUrl}`);
    }

    const job = await this.prisma.job.create({
      data: toPrismaJobWriteInput(normalizedInput)
    });

    return toCanonicalJob(job);
  }

  async upsertBySourceUrl(input: CreateJobInput): Promise<{ job: CanonicalJob; created: boolean }> {
    const normalizedInput = normalizeJobUrls(input);
    if (!isLikelyRealJobSourceUrl(normalizedInput.sourceUrl)) {
      throw new Error(`Refusing to persist non-job source URL: ${input.sourceUrl}`);
    }

    const exactJob = await this.prisma.job.findUnique({
      where: { sourceUrl: normalizedInput.sourceUrl }
    });
    const fingerprint = buildJobFingerprint(normalizedInput);
    const candidates =
      exactJob === null
        ? await this.prisma.job.findMany({
            where: {
              normalizedTitle: normalizedInput.normalizedTitle,
              companyName: { equals: normalizedInput.companyName, mode: "insensitive" }
            },
            take: 25
          })
        : [];
    const duplicateJob = candidates.find((candidate) => buildJobFingerprint(toCanonicalJob(candidate)) === fingerprint);
    const existingJob = exactJob ?? duplicateJob ?? null;

    if (existingJob === null) {
      return { job: await this.create(normalizedInput), created: true };
    }

    const mergedInput = mergeJob(toCanonicalJob(existingJob), normalizedInput);
    const job = await this.prisma.job.update({
      where: { id: existingJob.id },
      data: {
        ...toPrismaJobWriteInput(toCreateJobInput(mergedInput)),
        companyStage: normalizedInput.companyStage ?? existingJob.companyStage,
        minimumExperienceMonths: normalizedInput.minimumExperienceMonths ?? null,
        maximumExperienceMonths: normalizedInput.maximumExperienceMonths ?? null,
        discoveredAt: existingJob.discoveredAt,
        expiresAt: null
      }
    });

    return { job: toCanonicalJob(job), created: false };
  }

  async syncSourceSnapshot(input: SourceSnapshot): Promise<{ expired: number; skippedMassExpiry: boolean }> {
    if (input.seenJobIds.length > 0) {
      await this.prisma.job.updateMany({ where: { id: { in: input.seenJobIds } }, data: { sourceId: input.sourceId } });
    }
    if (!input.complete) return { expired: 0, skippedMassExpiry: false };

    const activeWhere = { sourceId: input.sourceId, expiresAt: null };
    const previouslyActive = await this.prisma.job.count({ where: activeWhere });
    const missingWhere = { ...activeWhere, id: { notIn: input.seenJobIds } };
    const missing = await this.prisma.job.count({ where: missingWhere });
    if (missing === 0) return { expired: 0, skippedMassExpiry: false };
    if (isMassExpiry(previouslyActive, missing)) return { expired: 0, skippedMassExpiry: true };

    const result = await this.prisma.job.updateMany({ where: missingWhere, data: { expiresAt: input.now } });
    return { expired: result.count, skippedMassExpiry: false };
  }

  async expireStale(cutoff: Date, expiredAt: Date): Promise<number> {
    const result = await this.prisma.job.updateMany({
      where: {
        expiresAt: null,
        updatedAt: { lt: cutoff }
      },
      data: { expiresAt: expiredAt }
    });
    return result.count;
  }
}

// Mirrors the hard rules in evaluateEligibility so the database discards
// impossible rows before they are loaded. Rows with unknown values pass through:
// the domain layer stays the single authority for the final decision.
export function buildCandidateWhere(profile: CareerProfile): Prisma.JobWhereInput {
  const and: Prisma.JobWhereInput[] = [
    { sourceUrl: { not: { startsWith: "https://jobs.example.local/" } } },
    { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    { OR: [{ minimumExperienceMonths: null }, { minimumExperienceMonths: { lte: profile.experienceMonths } }] },
    // Mirrors the overqualified rule (stated range ends more than a year below the profile).
    { OR: [{ maximumExperienceMonths: null }, { maximumExperienceMonths: { gte: profile.experienceMonths - 12 } }] }
  ];

  if (profile.domain !== "GENERAL") {
    // Same rule as isStrictProfileMatch: the right domain, or a title in a target role's field.
    const fields = [...new Set(profile.preferredRoles.flatMap(specializationsForRole))];
    const inDomain = { domains: { has: profile.domain as PrismaProfileDomain } };
    and.push(fields.length === 0 ? inDomain : { OR: [inDomain, { niches: { hasSome: fields } }] });
  }
  if (profile.includeInternationalRoles !== true) {
    // Empty means "not backfilled yet": let the domain layer decide those rows.
    and.push({
      OR: [{ countries: { hasSome: homeCountryKeys(profile.citizenshipCountry ?? "India") } }, { countries: { isEmpty: true } }]
    });
  }
  if (profile.preferredNiches !== undefined && profile.preferredNiches.length > 0) {
    for (const group of splitTagSelection(profile.preferredNiches)) and.push({ niches: { hasSome: group } });
  }
  if (profile.experienceMonths < 48) {
    and.push({ seniority: { not: "SENIOR" } });
  }
  if (profile.seeksEmploymentTypes.length > 0) {
    and.push({ employmentType: { in: [...profile.seeksEmploymentTypes, "UNKNOWN"] } });
  }
  if (profile.preferredWorkModes.length > 0) {
    and.push({ workMode: { in: [...profile.preferredWorkModes, "UNKNOWN"] } });
  }
  if (profile.excludedCompanies.length > 0) {
    and.push({
      NOT: profile.excludedCompanies.map((companyName) => ({ companyName: { equals: companyName, mode: "insensitive" as const } }))
    });
  }

  return { AND: and };
}

function sumByCompany(rows: Array<{ companyName: string; count: number }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(companyKey(row.companyName), (counts.get(companyKey(row.companyName)) ?? 0) + row.count);
  return counts;
}

// Bounded so the follow-up "id IN (...)" stays well under Postgres' parameter limit.
const maximumSearchMatches = 5000;

export interface SearchText {
  /** Every word must match; each entry lists accepted spellings of one word. */
  words: string[][];
  /** Fields of work the query names ("rtl", "firmware engineer"). */
  fields: string[];
  /** Words left over once the field is recognised: places and companies. */
  otherWords: string[][];
}

const searchNoise = new Set(["job", "jobs", "in", "at", "for", "the", "and", "role", "roles", "engineer", "engineers"]);

export function parseSearchText(text: string): SearchText {
  const tokens = normalizeText(text).split(" ").filter((token) => token.length > 0).slice(0, 8);
  const meaningful = tokens.filter((token) => !searchNoise.has(token));
  const used = meaningful.length > 0 ? meaningful : tokens;
  const spell = (token: string): string[] => placeAliases(token);
  // A word belongs to the field when removing it changes which fields are recognised.
  const fields: string[] = specializationsForRole(tokens.join(" "));
  const otherWords = fields.length === 0
    ? []
    : used.filter((token) => {
        const without = specializationsForRole(tokens.filter((other) => other !== token).join(" "));
        return without.length === fields.length && specializationsForRole(token).length === 0;
      });
  return { words: used.map(spell), fields, otherWords: otherWords.map(spell) };
}

function wordStartPattern(alternatives: string[]): string {
  const escaped = alternatives.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return String.raw`\m(${escaped.join("|")})`;
}

export function matchesSearchText(job: Pick<CanonicalJob, "title" | "companyName" | "locations" | "niches">, text: string): boolean {
  const search = parseSearchText(text);
  const haystack = ` ${normalizeText(`${job.title} ${job.companyName} ${job.locations.join(" ")}`)}`;
  const hasAll = (words: string[][]): boolean => words.every((alternatives) => alternatives.some((word) => haystack.includes(` ${word}`)));
  return hasAll(search.words) || (search.fields.some((field) => (job.niches ?? []).includes(field)) && hasAll(search.otherWords));
}

function normalizeJobUrls(input: CreateJobInput): CreateJobInput {
  return {
    ...input,
    sourceUrl: canonicalizeJobUrl(input.sourceUrl),
    applyUrl: canonicalizeJobUrl(input.applyUrl)
  };
}

function mergeJob(existing: CanonicalJob, incoming: CreateJobInput): CanonicalJob {
  const useIncomingUrl = sourcePreference(incoming.sourceUrl) > sourcePreference(existing.sourceUrl);
  return {
    ...existing,
    ...incoming,
    id: existing.id,
    // Prefer the current text; keep the stored one only when the new copy is just a stub.
    description: incoming.description.length * 2 >= existing.description.length ? incoming.description : existing.description,
    // Classification and experience come from the latest posting text so
    // improved rules replace stale values instead of accumulating them.
    domains: incoming.domains,
    // Niches are recomputed from the latest posting (and its source), so they replace rather than accumulate.
    niches: incoming.niches ?? existing.niches ?? [],
    skills: unique([...existing.skills, ...incoming.skills]),
    locations: unique([...existing.locations, ...incoming.locations]),
    sourceUrl: useIncomingUrl ? incoming.sourceUrl : existing.sourceUrl,
    applyUrl: useIncomingUrl ? incoming.applyUrl : existing.applyUrl,
    discoveredAt: existing.discoveredAt,
    evidence: existing.evidence
  };
}

function sourcePreference(sourceUrl: string): number {
  try {
    const hostname = new URL(sourceUrl).hostname.toLowerCase();
    if (hostname.includes("myworkdayjobs.com")) return 3;
    if (hostname.includes("greenhouse.io") || hostname === "jobs.lever.co" || hostname === "jobs.ashbyhq.com") return 3;
    return 2;
  } catch {
    return 0;
  }
}

function unique<TValue>(values: TValue[]): TValue[] {
  return [...new Set(values)];
}

function toCreateJobInput(job: CanonicalJob): CreateJobInput {
  const { id: _id, evidence: _evidence, ...input } = job;
  return input;
}

function toPrismaJobWriteInput(input: CreateJobInput): Omit<CreateJobInput, "domains"> & {
  domains: PrismaProfileDomain[];
  eligibleGraduationYears: number[];
  countries: string[];
  niches: string[];
} {
  return {
    ...input,
    countries: jobCountries(input),
    niches: input.niches ?? [],
    // Prisma's generated enum is refreshed by `db:generate` after migrations.
    // Keep this cast at the persistence boundary so the domain package remains
    // the single source of truth for supported profile domains.
    domains: input.domains as PrismaProfileDomain[],
    eligibleGraduationYears: input.eligibleGraduationYears ?? []
  };
}

type PrismaJob = Awaited<ReturnType<PrismaClient["job"]["findUnique"]>>;

function toCanonicalJob(job: NonNullable<PrismaJob>): CanonicalJob {
  const canonicalJob: CanonicalJob = {
    id: job.id,
    companyName: job.companyName,
    title: job.title,
    normalizedTitle: job.normalizedTitle,
    description: job.description,
    employmentType: job.employmentType,
    seniority: job.seniority,
    domains: job.domains,
    niches: job.niches,
    skills: job.skills,
    locations: job.locations,
    workMode: job.workMode,
    sourceUrl: job.sourceUrl,
    applyUrl: job.applyUrl,
    discoveredAt: job.discoveredAt,
    evidence: []
  };

  if (job.companyStage === "STARTUP" || job.companyStage === "ESTABLISHED") canonicalJob.companyStage = job.companyStage;
  if (job.minimumExperienceMonths !== null) canonicalJob.minimumExperienceMonths = job.minimumExperienceMonths;
  if (job.maximumExperienceMonths !== null) canonicalJob.maximumExperienceMonths = job.maximumExperienceMonths;
  if (job.eligibleGraduationYears.length > 0) canonicalJob.eligibleGraduationYears = job.eligibleGraduationYears;
  if (job.salaryMin !== null) canonicalJob.salaryMin = job.salaryMin;
  if (job.salaryMax !== null) canonicalJob.salaryMax = job.salaryMax;
  if (job.salaryCurrency !== null) canonicalJob.salaryCurrency = job.salaryCurrency;
  if (job.publishedAt !== null) canonicalJob.publishedAt = job.publishedAt;
  if (job.expiresAt !== null) canonicalJob.expiresAt = job.expiresAt;

  return canonicalJob;
}

export function isLikelyRealJobSourceUrl(sourceUrl: string): boolean {
  try {
    const url = new URL(sourceUrl);
    const hostname = url.hostname.toLowerCase();
    const pathname = url.pathname.toLowerCase();

    if (hostname.includes("myworkdayjobs.com")) return pathname.includes("/job/");
    if (hostname === "boards.greenhouse.io" || hostname === "job-boards.greenhouse.io") return pathname.includes("/jobs/");
    if (hostname === "jobs.lever.co") return pathname.split("/").filter(Boolean).length >= 2;
    if (hostname === "jobs.ashbyhq.com") return pathname.split("/").filter(Boolean).length >= 2;
    if (hostname === "apply.workable.com") return /^\/j\/[^/]+/.test(pathname);
    if (hostname === "jobs.smartrecruiters.com") return pathname.split("/").filter(Boolean).length >= 2;
    if (/^(www\.)?adzuna\.[a-z.]+$/.test(hostname)) return /^\/(land\/ad|details)\/[^/]+/.test(pathname);
    if (hostname === "careers.amd.com") return /^\/careers-home\/jobs\/\d+/.test(pathname) || /^\/jobs\/\d+/.test(pathname);

    // Companies that embed a Greenhouse board link to their own site and
    // identify the posting only by its Greenhouse job id.
    if (/^\d+$/.test(url.searchParams.get("gh_jid") ?? "")) return true;

    return /\/job(s)?\/[^/?#]+/.test(pathname);
  } catch {
    return false;
  }
}
