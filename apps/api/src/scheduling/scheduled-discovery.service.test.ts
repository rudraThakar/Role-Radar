import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type ProfileDiscoveryService } from "../discovery/profile-discovery.service.js";
import { InMemoryJobRepository } from "../jobs/job.repository.js";
import { InMemoryNotificationRepository } from "../notifications/notification.repository.js";
import { InMemoryProfileRepository } from "../profiles/profile.repository.js";
import { type WatchCheckerService } from "../watch-checker/watch-checker.service.js";
import { ScheduledDiscoveryService } from "./scheduled-discovery.service.js";

describe("scheduled discovery service", () => {
  it("scans the shared source catalog once for multiple profiles", async () => {
    const profileRepository = new InMemoryProfileRepository();
    const profileInput = {
      name: "Engineer",
      domain: "SOFTWARE" as const,
      experienceMonths: 0,
      preferredRoles: ["Software Engineer"],
      preferredLocations: ["Bengaluru"],
      preferredWorkModes: ["HYBRID" as const],
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: ["TypeScript"],
      seeksEmploymentTypes: ["FULL_TIME" as const]
    };
    await profileRepository.create("user_1", profileInput);
    await profileRepository.create("user_2", { ...profileInput, name: "Frontend Engineer" });
    let globalScans = 0;
    const service = new ScheduledDiscoveryService(
      profileRepository,
      {
        async checkDueProfileWatches() {
          return { checked: 0, skipped: 0, created: 0, updated: 0, failed: 0, jobs: [] };
        }
      } as unknown as WatchCheckerService,
      {
        async discoverAllSources() {
          globalScans += 1;
          return { checked: 1, created: 0, updated: 0, failed: 0, jobs: [], sources: [] };
        }
      } as unknown as ProfileDiscoveryService,
      new InMemoryNotificationRepository(),
      new InMemoryJobRepository()
    );

    const summary = await service.run();

    assert.equal(globalScans, 1);
    assert.equal(summary.profilesChecked, 2);
  });

  it("creates an in-app notification when scheduled discovery finds new profile matches", async () => {
    const profileRepository = new InMemoryProfileRepository();
    const notificationRepository = new InMemoryNotificationRepository();
    const profile = await profileRepository.create("user_1", {
      name: "Backend SDE",
      domain: "SOFTWARE",
      experienceMonths: 0,
      preferredRoles: ["Backend Engineer"],
      preferredLocations: ["Bengaluru"],
      preferredWorkModes: ["HYBRID"],
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: ["Node.js"],
      seeksEmploymentTypes: ["FULL_TIME"]
    });
    const service = new ScheduledDiscoveryService(
      profileRepository,
      {
        async checkDueProfileWatches() {
          return { checked: 0, skipped: 0, created: 1, updated: 0, failed: 0, jobs: [] };
        }
      } as unknown as WatchCheckerService,
      {
        async discoverAllSources() {
          return {
            checked: 1,
            created: 2,
            updated: 0,
            failed: 0,
            jobs: [
              {
                created: true,
                job: {
                  id: "job_1",
                  companyName: "Example",
                  title: "Backend Engineer",
                  normalizedTitle: "backend engineer",
                  description: "Entry level Node.js backend engineer role in Bengaluru.",
                  employmentType: "FULL_TIME",
                  seniority: "ENTRY_LEVEL",
                  domains: ["SOFTWARE"],
                  skills: ["Node.js"],
                  locations: ["Bengaluru"],
                  workMode: "HYBRID",
                  sourceUrl: "https://example.com/jobs/1",
                  applyUrl: "https://example.com/jobs/1",
                  discoveredAt: new Date(),
                  evidence: []
                }
              },
              {
                created: true,
                job: {
                  id: "job_2",
                  companyName: "Example",
                  title: "Senior Mechanical Engineer",
                  normalizedTitle: "senior mechanical engineer",
                  description: "Senior mechanical role requiring 8 years experience.",
                  employmentType: "FULL_TIME",
                  seniority: "SENIOR",
                  domains: ["MECHANICAL"],
                  skills: [],
                  locations: ["Bengaluru"],
                  workMode: "ONSITE",
                  sourceUrl: "https://example.com/jobs/2",
                  applyUrl: "https://example.com/jobs/2",
                  discoveredAt: new Date(),
                  evidence: []
                }
              }
            ],
            sources: []
          };
        }
      } as unknown as ProfileDiscoveryService,
      notificationRepository,
      new InMemoryJobRepository()
    );

    const summary = await service.run();
    const notifications = await notificationRepository.listForUser("user_1");

    assert.equal(summary.profilesChecked, 1);
    assert.equal(summary.created, 3);
    assert.equal(summary.notificationsCreated, 1);
    assert.equal(summary.expired, 0);
    assert.equal(notifications[0]?.profileId, profile.id);
    assert.equal(notifications[0]?.jobCount, 1);
  });
});

describe("catalog match alerts", () => {
  it("notifies only profiles that match newly discovered catalog jobs", async () => {
    const profileRepository = new InMemoryProfileRepository();
    const notificationRepository = new InMemoryNotificationRepository();
    const jobRepository = new InMemoryJobRepository();
    const base = {
      experienceMonths: 0,
      preferredLocations: ["Bengaluru"],
      preferredWorkModes: [] as never[],
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: [],
      seeksEmploymentTypes: [] as never[]
    };
    const software = await profileRepository.create("user_1", { ...base, name: "Backend", domain: "SOFTWARE", preferredRoles: ["Backend Engineer"] });
    await profileRepository.create("user_2", { ...base, name: "Mechanical", domain: "MECHANICAL", preferredRoles: ["Mechanical Engineer"] });

    const service = new ScheduledDiscoveryService(
      profileRepository,
      {
        async checkDueProfileWatches() {
          return { checked: 0, skipped: 0, created: 0, updated: 0, failed: 0, jobs: [] };
        }
      } as unknown as WatchCheckerService,
      {
        async discoverAllSources() {
          await jobRepository.create({
            companyName: "ExampleCo",
            title: "Backend Engineer",
            normalizedTitle: "backend engineer",
            description: "Node.js services.",
            employmentType: "FULL_TIME",
            seniority: "ENTRY_LEVEL",
            domains: ["SOFTWARE"],
            skills: [],
            locations: ["Bengaluru, India"],
            workMode: "ONSITE",
            sourceUrl: "https://boards.greenhouse.io/exampleco/jobs/1",
            applyUrl: "https://boards.greenhouse.io/exampleco/jobs/1",
            discoveredAt: new Date()
          });
          return { checked: 1, created: 1, updated: 0, failed: 0, jobs: [], sources: [] };
        }
      } as unknown as ProfileDiscoveryService,
      notificationRepository,
      jobRepository
    );

    const summary = await service.run(new Date(Date.now() - 1_000));

    assert.equal(summary.notificationsCreated, 1);
    const notifications = await notificationRepository.listForUser("user_1");
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0]?.profileId, software.id);
    assert.equal((await notificationRepository.listForUser("user_2")).length, 0);
  });

  describe("freshness tick", () => {
    async function setup(created: number) {
      const profileRepository = new InMemoryProfileRepository();
      const notificationRepository = new InMemoryNotificationRepository();
      await profileRepository.create("user_1", {
        name: "Backend SDE",
        domain: "SOFTWARE",
        experienceMonths: 0,
        preferredRoles: ["Backend Engineer"],
        preferredLocations: ["Bengaluru"],
        preferredWorkModes: ["HYBRID"],
        targetCompanies: [],
        excludedCompanies: [],
        includedKeywords: [],
        excludedKeywords: [],
        skills: ["Node.js"],
        seeksEmploymentTypes: ["FULL_TIME"]
      });
      const calls = { watches: 0, budget: 0, findSince: 0 };
      const matchingJob = {
        id: "job_1",
        companyName: "Example",
        title: "Backend Engineer",
        normalizedTitle: "backend engineer",
        description: "Entry level Node.js backend engineer role in Bengaluru.",
        employmentType: "FULL_TIME",
        seniority: "ENTRY_LEVEL",
        domains: ["SOFTWARE"],
        skills: ["Node.js"],
        locations: ["Bengaluru"],
        workMode: "HYBRID",
        sourceUrl: "https://example.com/jobs/1",
        applyUrl: "https://example.com/jobs/1",
        discoveredAt: new Date(),
        evidence: []
      };
      const service = new ScheduledDiscoveryService(
        profileRepository,
        {
          async checkDueProfileWatches() {
            calls.watches += 1;
            return { checked: 0, skipped: 0, created: 0, updated: 0, failed: 0, jobs: [] };
          }
        } as unknown as WatchCheckerService,
        {
          async discoverDueSources(options: { budgetMs: number }) {
            calls.budget = options.budgetMs;
            return { checked: 3, created, updated: 1, failed: 0, jobs: [], sources: [] };
          }
        } as unknown as ProfileDiscoveryService,
        notificationRepository,
        {
          async findDiscoveredSince() {
            calls.findSince += 1;
            return [matchingJob];
          },
          async expireStale() {
            return 0;
          }
        } as unknown as InMemoryJobRepository
      );
      return { service, notificationRepository, calls };
    }

    it("alerts matching profiles about jobs found in the slice and checks followed companies", async () => {
      const { service, notificationRepository, calls } = await setup(1);
      const summary = await service.runFreshnessTick(120_000);

      assert.equal(calls.budget, 120_000);
      assert.equal(calls.watches, 1);
      assert.equal(summary.sourcesScanned, 3);
      assert.equal(summary.notificationsCreated, 1);
      assert.equal((await notificationRepository.listForUser("user_1"))[0]?.jobCount, 1);
    });

    it("sends nothing when neither the slice nor the watches found a new job", async () => {
      const { service, calls } = await setup(0);
      const summary = await service.runFreshnessTick(120_000);

      assert.equal(calls.findSince, 0);
      assert.equal(summary.profilesChecked, 1);
      assert.equal(summary.notificationsCreated, 0);
    });
  });
});
