import { classifyJobNiches, jobCountries } from "@roleradar/domain";

import { nicheHintsFor } from "./discovery/niche-sources.js";
import { normalizeRawJobPosting } from "./ingestion/job-normalizer.js";
import { prisma } from "./shared/prisma.js";

const batchSize = 200;

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

// Re-derives domains, seniority and experience for stored jobs after the
// classification rules change, so old rows stop leaking into the wrong feeds.
async function main(): Promise<void> {
  let cursor: string | undefined;
  let updated = 0;

  for (;;) {
    const jobs = await prisma.job.findMany({
      take: batchSize,
      orderBy: { id: "asc" },
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 })
    });
    if (jobs.length === 0) break;

    for (const job of jobs) {
      const normalized = normalizeRawJobPosting({
        companyName: job.companyName,
        title: job.title,
        description: job.description,
        sourceUrl: job.sourceUrl,
        locations: job.locations,
        // Boards state these explicitly; re-inferring them from text would lose that.
        ...(job.workMode === "UNKNOWN" ? {} : { workMode: job.workMode }),
        ...(job.employmentType === "UNKNOWN" ? {} : { employmentType: job.employmentType })
      });
      const next = {
        title: normalized.title,
        normalizedTitle: normalized.normalizedTitle,
        description: normalized.description,
        countries: jobCountries(job),
        niches: classifyJobNiches(normalized, job.sourceId === null ? [] : nicheHintsFor({ id: job.sourceId, careersUrl: "" })),
        domains: normalized.domains,
        seniority: normalized.seniority,
        employmentType: normalized.employmentType,
        minimumExperienceMonths: normalized.minimumExperienceMonths ?? null,
        maximumExperienceMonths: normalized.maximumExperienceMonths ?? null
      };
      // Builds run this on every deploy; writing only changed rows keeps it fast on a large table.
      const unchanged =
        job.title === next.title &&
        job.normalizedTitle === next.normalizedTitle &&
        job.description === next.description &&
        sameList(job.countries, next.countries) &&
        sameList(job.niches, next.niches) &&
        sameList(job.domains, next.domains) &&
        job.seniority === next.seniority &&
        job.employmentType === next.employmentType &&
        job.minimumExperienceMonths === next.minimumExperienceMonths &&
        job.maximumExperienceMonths === next.maximumExperienceMonths;
      if (unchanged) continue;

      await prisma.job.update({ where: { id: job.id }, data: { ...next, domains: next.domains as never } });
      updated += 1;
    }

    cursor = jobs[jobs.length - 1]?.id;
  }

  console.log(`Reclassified ${updated} jobs`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
