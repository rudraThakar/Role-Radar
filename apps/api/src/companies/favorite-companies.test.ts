import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryCompanyWatchRepository } from "../company-watches/company-watch.repository.js";
import { CompanyWatchService } from "../company-watches/company-watch.service.js";
import { parseCreateCompanyWatchInput } from "../company-watches/company-watch.dto.js";
import { InMemoryDiscoverySourceRepository } from "../discovery/discovery-source.repository.js";
import type { DiscoverySource } from "../discovery/source-registry.js";
import { normalizeRawJobPosting } from "../ingestion/job-normalizer.js";
import { InMemoryJobStateRepository } from "../job-states/job-state.repository.js";
import { InMemoryJobRepository } from "../jobs/job.repository.js";
import { InMemoryProfileRepository } from "../profiles/profile.repository.js";
import { RecommendationService } from "../recommendations/recommendation.service.js";
import { WatchCheckerService } from "../watch-checker/watch-checker.service.js";
import { CompanyCatalog } from "./company-catalog.js";

const source: DiscoverySource = {
  id: "ti", companyName: "Texas Instruments", careersUrl: "https://ti.example/jobs", provider: "GREENHOUSE", domains: [], locations: [], roleKeywords: []
};
const profileInput = {
  name: "RTL", domain: "DIGITAL_HARDWARE" as const, experienceMonths: 0, preferredRoles: ["RTL Design Engineer"],
  preferredLocations: ["Bengaluru"], preferredWorkModes: [], targetCompanies: [], excludedCompanies: [], includedKeywords: [],
  excludedKeywords: [], skills: [], seeksEmploymentTypes: ["FULL_TIME" as const]
};

async function setup() {
  const profiles = new InMemoryProfileRepository();
  const watches = new InMemoryCompanyWatchRepository();
  const jobs = new InMemoryJobRepository();
  const catalog = new CompanyCatalog(new InMemoryDiscoverySourceRepository([source]), []);
  const add = (companyName: string, title: string, id: string) =>
    jobs.create(
      normalizeRawJobPosting({
        companyName, title, description: "Freshers welcome.", locations: ["Bengaluru, India"], sourceUrl: `https://x.example/jobs/${id}`
      })
    );
  await add("Texas Instruments Inc.", "ASIC Design Engineer", "1");
  await add("Texas Instruments", "Firmware Engineer", "2");
  await add("Intel", "RTL Design Engineer", "3");
  await add("Intel", "Firmware Engineer", "4");
  return {
    profiles, watches, jobs, catalog,
    service: new CompanyWatchService(profiles, watches, undefined, catalog),
    feed: new RecommendationService(profiles, jobs, new InMemoryJobStateRepository(), watches)
  };
}

const titles = (page: { data: Array<{ job: { title: string; companyName: string } }> }): string[] =>
  page.data.map(({ job }) => `${job.title} @ ${job.companyName}`).sort();

describe("favourite companies", () => {
  it("follows a known company by name alone and explains what to do for an unknown one", async () => {
    const { profiles, service } = await setup();
    const profile = await profiles.create("u", profileInput);
    const watch = await service.createCompanyWatch("u", profile.id, parseCreateCompanyWatchInput({ companyName: "texas instruments inc" }));
    assert.equal(watch.companyName, "Texas Instruments");
    assert.equal(watch.careersUrl, source.careersUrl);
    await assert.rejects(
      service.createCompanyWatch("u", profile.id, parseCreateCompanyWatchInput({ companyName: "Unknown Co" })),
      /don't track Unknown Co yet/
    );
    assert.equal(parseCreateCompanyWatchInput({ companyName: "X", careersUrl: "careers.x.com/jobs" }).careersUrl, "https://careers.x.com/jobs");
  });

  it("can follow a company on every profile at once", async () => {
    const { profiles, watches, service } = await setup();
    const first = await profiles.create("u", profileInput);
    const second = await profiles.create("u", { ...profileInput, name: "Second" });
    await service.createCompanyWatch("u", first.id, { companyName: "Texas Instruments", checkCadenceDays: 1, roles: ["Firmware"], applyToAllProfiles: true });
    assert.deepEqual((await watches.findForProfile("u", first.id))[0]?.roles, ["Firmware"]);
    assert.deepEqual((await watches.findForProfile("u", second.id))[0]?.roles, []);
  });

  it("shows only followed companies, using each company's chosen roles", async () => {
    const { profiles, service, feed } = await setup();
    const profile = await profiles.create("u", profileInput);
    await service.createCompanyWatch("u", profile.id, { companyName: "Texas Instruments", checkCadenceDays: 1 });

    const everywhere = await feed.listRecommendations("u", profile.id);
    assert.deepEqual(titles(everywhere), ["ASIC Design Engineer @ Texas Instruments Inc.", "RTL Design Engineer @ Intel"]);
    assert.equal(everywhere.data.find(({ job }) => job.companyName !== "Intel")?.isFavoriteCompany, true);

    const favorites = await feed.listRecommendations("u", profile.id, { favoritesOnly: true });
    assert.deepEqual(titles(favorites), ["ASIC Design Engineer @ Texas Instruments Inc."]);
    assert.deepEqual(favorites.companies, [{ companyName: "Texas Instruments", openJobs: 2, matchingJobs: 1 }]);

    await service.createCompanyWatch("u", profile.id, { companyName: "Texas Instruments", checkCadenceDays: 1, roles: ["Firmware Engineer"] });
    assert.deepEqual(titles(await feed.listRecommendations("u", profile.id, { favoritesOnly: true })), ["Firmware Engineer @ Texas Instruments"]);
  });

  it("merges all profiles into one feed without repeating a job", async () => {
    const { profiles, feed } = await setup();
    await profiles.create("u", profileInput);
    await profiles.create("u", { ...profileInput, name: "Chips", preferredRoles: ["VLSI"] });
    await profiles.create("u", { ...profileInput, name: "FW", domain: "EMBEDDED", preferredRoles: ["Firmware Engineer"] });
    await profiles.create("someone-else", { ...profileInput, name: "Other" });
    const page = await feed.listCombined("u");
    assert.equal(page.page.total, 4);
    const asic = page.data.find(({ job }) => job.title === "ASIC Design Engineer");
    assert.deepEqual(asic?.matchedProfiles?.map(({ name }) => name), ["RTL", "Chips"]);
  });

  it("does not refetch catalog companies, and reports a page with no readable jobs as not tracked", async () => {
    const { profiles, watches, jobs, catalog } = await setup();
    const profile = await profiles.create("u", profileInput);
    let fetches = 0;
    const checker = new WatchCheckerService(watches, jobs, { async fetchJobs() { fetches += 1; return []; } }, profiles, catalog);
    await watches.create("u", profile.id, { companyName: "Texas Instruments", careersUrl: source.careersUrl, checkCadenceDays: 1 });
    assert.equal((await checker.checkProfileWatches("u", profile.id)).checked, 1);
    assert.equal(fetches, 0);

    await watches.create("u", profile.id, { companyName: "Script Only", careersUrl: "https://s.example", checkCadenceDays: 1 });
    const summary = await checker.checkDueProfileWatches("u", profile.id);
    assert.equal(summary.failed, 1);
    const broken = (await watches.findForProfile("u", profile.id)).find((watch) => watch.companyName === "Script Only");
    assert.match(broken?.lastError ?? "", /not being tracked/);
    // The failed attempt is not repeated until the next day.
    await checker.checkDueProfileWatches("u", profile.id);
    assert.equal(fetches, 1);
  });
});
