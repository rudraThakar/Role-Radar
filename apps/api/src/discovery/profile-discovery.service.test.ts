import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryJobRepository } from "../jobs/job.repository.js";
import { InMemoryProfileRepository } from "../profiles/profile.repository.js";
import type { CareerPageFetcher } from "../watch-checker/career-page-fetcher.js";
import { InMemoryDiscoverySourceRepository } from "./discovery-source.repository.js";
import { ProfileDiscoveryService } from "./profile-discovery.service.js";
import type { DiscoverySource } from "./source-registry.js";

const source: DiscoverySource = {
  id: "example-greenhouse",
  companyName: "ExampleCo",
  careersUrl: "https://boards.greenhouse.io/exampleco",
  provider: "GREENHOUSE",
  domains: ["SOFTWARE"],
  locations: ["Bengaluru", "Remote"],
  roleKeywords: ["backend", "software"]
};

describe("profile discovery service", () => {
  it("discovers one source independently for queued processing", async () => {
    const sourceRepository = new InMemoryDiscoverySourceRepository([source]);
    const service = new ProfileDiscoveryService(
      new InMemoryProfileRepository(),
      new InMemoryJobRepository(),
      { async fetchJobs() { return []; } },
      sourceRepository,
      []
    );

    const result = await service.discoverSourceById(source.id);

    assert.equal(result.sourceId, source.id);
    assert.equal(result.failed, false);
    assert.equal(sourceRepository.runs.length, 1);
  });

  it("rejects a queued source that is not active", async () => {
    const service = new ProfileDiscoveryService(
      new InMemoryProfileRepository(),
      new InMemoryJobRepository(),
      { async fetchJobs() { return []; } },
      new InMemoryDiscoverySourceRepository([source]),
      []
    );

    await assert.rejects(service.discoverSourceById("missing-source"), /Active discovery source not found/);
  });

  it("rejects a failed queued scan so the queue can retry it", async () => {
    const service = new ProfileDiscoveryService(
      new InMemoryProfileRepository(),
      new InMemoryJobRepository(),
      { async fetchJobs() { throw new Error("provider unavailable"); } },
      new InMemoryDiscoverySourceRepository([source]),
      []
    );

    await assert.rejects(service.discoverSourceById(source.id), /provider unavailable/);
  });

  it("stores the shared source pool but returns only profile-eligible jobs", async () => {
    const profileRepository = new InMemoryProfileRepository();
    const jobRepository = new InMemoryJobRepository();
    const userId = "user_1";
    const profile = await profileRepository.create(userId, {
      name: "Backend SDE",
      domain: "SOFTWARE",
      graduationYear: 2027,
      experienceMonths: 0,
      preferredRoles: ["Backend Engineer"],
      preferredLocations: ["Bengaluru"],
      preferredWorkModes: ["HYBRID", "REMOTE"],
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: ["Node.js", "TypeScript"],
      seeksEmploymentTypes: ["FULL_TIME"]
    });
    const fetcher: CareerPageFetcher = {
      async fetchJobs() {
        return [
          {
            companyName: "ExampleCo",
            title: "Backend Engineer New Grad",
            description: "New grad backend role using Node.js and TypeScript in Bengaluru. Hybrid role.",
            sourceUrl: "https://boards.greenhouse.io/exampleco/jobs/1",
            locations: ["Bengaluru"]
          },
          {
            companyName: "ExampleCo",
            title: "Senior Backend Engineer",
            description: "Requires 5 years of backend engineering experience with Node.js.",
            sourceUrl: "https://boards.greenhouse.io/exampleco/jobs/2",
            locations: ["Bengaluru"]
          }
        ];
      }
    };
    const sourceRepository = new InMemoryDiscoverySourceRepository([source]);
    const service = new ProfileDiscoveryService(profileRepository, jobRepository, fetcher, sourceRepository, []);

    const summary = await service.discoverForProfile(userId, profile.id);
    const storedJobs = await jobRepository.findAll();

    assert.equal(summary.checked, 1);
    assert.equal(summary.created, 1);
    assert.equal(summary.globallyCreated, 2);
    assert.equal(summary.skippedIneligible, 1);
    assert.equal(summary.sources[0]?.stored, 1);
    assert.equal(storedJobs.length, 2);
    assert.equal(summary.jobs[0]?.title, "Backend Engineer New Grad");
  });

  it("continues when one discovery source fails", async () => {
    const profileRepository = new InMemoryProfileRepository();
    const jobRepository = new InMemoryJobRepository();
    const userId = "user_1";
    const profile = await profileRepository.create(userId, {
      name: "Backend SDE",
      domain: "SOFTWARE",
      experienceMonths: 0,
      preferredRoles: ["Backend Engineer"],
      preferredLocations: ["Remote"],
      preferredWorkModes: ["REMOTE"],
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: ["Node.js"],
      seeksEmploymentTypes: ["FULL_TIME"]
    });
    const secondSource: DiscoverySource = {
      ...source,
      id: "second-source",
      companyName: "SecondCo"
    };
    const fetcher: CareerPageFetcher = {
      async fetchJobs(watch) {
        if (watch.companyName === "ExampleCo") {
          throw new Error("platform unavailable");
        }

        return [
          {
            companyName: watch.companyName,
            title: "Remote Backend Engineer",
            description: "Remote backend role with Node.js.",
            sourceUrl: "https://boards.greenhouse.io/secondco/jobs/1",
            locations: ["Remote"]
          }
        ];
      }
    };
    const service = new ProfileDiscoveryService(
      profileRepository,
      jobRepository,
      fetcher,
      new InMemoryDiscoverySourceRepository([source, secondSource]),
      []
    );

    const summary = await service.discoverForProfile(userId, profile.id);

    assert.equal(summary.checked, 2);
    assert.equal(summary.failed, 1);
    assert.equal(summary.created, 1);
    assert.equal(summary.sources[0]?.failed, true);
    assert.equal(summary.sources[1]?.stored, 1);
  });

  it("limits concurrent source scans to stay within the worker memory budget", async () => {
    const profileRepository = new InMemoryProfileRepository();
    const jobRepository = new InMemoryJobRepository();
    const userId = "user_1";
    const profile = await profileRepository.create(userId, {
      name: "Backend SDE",
      domain: "SOFTWARE",
      experienceMonths: 0,
      preferredRoles: ["Backend Engineer"],
      preferredLocations: ["Remote"],
      preferredWorkModes: ["REMOTE"],
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: ["Node.js"],
      seeksEmploymentTypes: ["FULL_TIME"]
    });
    const sources = Array.from({ length: 6 }, (_, index): DiscoverySource => ({
      ...source,
      id: `source-${index}`,
      companyName: `Company ${index}`
    }));
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const fetcher: CareerPageFetcher = {
      async fetchJobs() {
        activeRequests += 1;
        maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
        await new Promise((resolve) => setTimeout(resolve, 10));
        activeRequests -= 1;
        return [];
      }
    };
    const service = new ProfileDiscoveryService(
      profileRepository,
      jobRepository,
      fetcher,
      new InMemoryDiscoverySourceRepository(sources),
      []
    );

    const summary = await service.discoverForProfile(userId, profile.id);

    assert.equal(summary.checked, 6);
    assert.equal(maximumActiveRequests <= 2, true);
    assert.deepEqual(summary.sources.map((result) => result.sourceId), sources.map((candidate) => candidate.id));
  });

  describe("removed postings", () => {
    const board = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        companyName: "ExampleCo",
        title: `Backend Engineer ${index}`,
        description: "Backend role using Node.js in Bengaluru.",
        sourceUrl: `https://boards.greenhouse.io/exampleco/jobs/${index + 1}`,
        locations: ["Bengaluru"]
      }));

    async function scan(jobRepository: InMemoryJobRepository, count: number): Promise<void> {
      const service = new ProfileDiscoveryService(
        new InMemoryProfileRepository(),
        jobRepository,
        { async fetchJobs() { return board(count); } },
        new InMemoryDiscoverySourceRepository([source]),
        []
      );
      await service.discoverSourceById(source.id);
    }

    it("expires a posting that disappeared from a complete scan", async () => {
      const jobRepository = new InMemoryJobRepository();
      await scan(jobRepository, 4);
      await scan(jobRepository, 3);

      assert.equal((await jobRepository.findAll()).length, 3);
    });

    it("keeps everything when most of a large board vanishes at once", async () => {
      const jobRepository = new InMemoryJobRepository();
      await scan(jobRepository, 20);
      await scan(jobRepository, 2);

      assert.equal((await jobRepository.findAll()).length, 20);
    });

    it("never expires on an empty scan", async () => {
      const jobRepository = new InMemoryJobRepository();
      await scan(jobRepository, 3);
      await scan(jobRepository, 0);

      assert.equal((await jobRepository.findAll()).length, 3);
    });
  });

  describe("due-source slices", () => {
    const hour = 60 * 60 * 1000;
    const now = new Date("2026-12-23T12:00:00Z");
    const make = (id: string, provider: DiscoverySource["provider"] = "GREENHOUSE"): DiscoverySource => ({
      ...source,
      id,
      provider,
      careersUrl: `https://boards.greenhouse.io/${id}`
    });

    async function scannedIds(
      sources: DiscoverySource[],
      checkedAgoMs: Record<string, number>,
      budgetMs: number
    ): Promise<string[]> {
      const sourceRepository = new InMemoryDiscoverySourceRepository(sources);
      for (const [id, ago] of Object.entries(checkedAgoMs)) {
        await sourceRepository.recordRun(id, now, new Date(now.getTime() - ago), {
          fetched: 0, normalized: 0, created: 0, updated: 0, failed: 0
        });
      }
      const seen: string[] = [];
      const service = new ProfileDiscoveryService(
        new InMemoryProfileRepository(),
        new InMemoryJobRepository(),
        { async fetchJobs(watch) { seen.push(watch.id); return []; } },
        sourceRepository,
        []
      );
      await service.discoverDueSources({ budgetMs, now });
      return seen;
    }

    it("scans only overdue sources, never-scanned and stalest first", async () => {
      const seen = await scannedIds(
        [make("fresh"), make("stale"), make("never")],
        { fresh: 30 * 60 * 1000, stale: 5 * hour },
        60_000
      );
      assert.deepEqual(seen, ["never", "stale"]);
    });

    it("re-scans quota-limited providers less often", async () => {
      const seen = await scannedIds(
        [make("adzuna-q", "ADZUNA"), make("adzuna-old", "ADZUNA")],
        { "adzuna-q": 3 * hour, "adzuna-old": 9 * hour },
        60_000
      );
      assert.deepEqual(seen, ["adzuna-old"]);
    });

    it("starts no new batch once the time budget is spent", async () => {
      const seen = await scannedIds([make("a"), make("b")], {}, 0);
      assert.deepEqual(seen, []);
    });
  });
});
