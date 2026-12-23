import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { defaultDiscoverySources, retiredSourceIds } from "../discovery/source-registry.js";
import { InMemoryDiscoverySourceRepository } from "../discovery/discovery-source.repository.js";
import { ProfileDiscoveryService } from "../discovery/profile-discovery.service.js";
import { InMemoryJobRepository, isLikelyRealJobSourceUrl } from "../jobs/job.repository.js";
import { InMemoryProfileRepository } from "../profiles/profile.repository.js";
import { parseWorkdayPostedAt } from "../watch-checker/career-page-fetcher.js";
import { normalizeRawJobPosting } from "./job-normalizer.js";

const posting = { companyName: "Intel", title: "Embedded Firmware Engineer", sourceUrl: "https://intel.wd1.myworkdayjobs.com/job/1" };

describe("source reliability", () => {
  for (const plus of ["&#43;", "&amp;#43;", "&#x2B;", "&plus;", "+"]) {
    it(`reads an experience requirement written with ${plus}`, () => {
      const job = normalizeRawJobPosting({
        ...posting,
        description: `Minimum Qualifications - Bachelor&#39;s degree with 5${plus} years of firmware development experience.`
      });
      assert.equal(job.minimumExperienceMonths, 60);
      assert.equal(job.seniority, "SENIOR");
      assert.ok(job.description.includes("Bachelor's degree with 5+ years"));
    });
  }

  const minimumFor = (description: string): number | undefined =>
    normalizeRawJobPosting({ ...posting, title: "Engineer", description }).minimumExperienceMonths;

  it("does not let a preferred degree or a neighbouring line excuse required years", () => {
    assert.equal(minimumFor("Requirements: BSEE; MSEE preferred 3+ years of experience with circuit design"), 36);
    assert.equal(minimumFor("BS or (MS preferred) in EE with 2+ years of meaningful work experience."), 24);
    assert.equal(minimumFor("• Technical diploma is a plus\n• 3 to 5 years of assembly experience"), 36);
    assert.equal(minimumFor("Ideally 2+ years in a security role."), undefined);
  });

  it("ignores company history and minimum age", () => {
    assert.equal(minimumFor("NVIDIA has transformed accelerated computing for over 25 years."), undefined);
    assert.equal(minimumFor("Building upon more than 30 years of computational software expertise."), undefined);
    assert.equal(minimumFor("Requirements: GED, 18 years of age or older"), undefined);
  });

  it("accepts Greenhouse postings hosted on the company's own site, but not other pages", () => {
    assert.equal(isLikelyRealJobSourceUrl("https://databricks.com/company/careers/open-positions?gh_jid=123456"), true);
    assert.equal(isLikelyRealJobSourceUrl("https://databricks.com/company/careers/open-positions"), false);
    assert.equal(isLikelyRealJobSourceUrl("https://databricks.com/company?gh_jid=abc"), false);
  });

  it("parses Workday's relative posting dates", () => {
    const daysAgo = (value: string): number => Math.abs(Math.round((Date.now() - (parseWorkdayPostedAt(value) as Date).getTime()) / 86_400_000));
    assert.equal(daysAgo("Posted Today"), 0);
    assert.equal(daysAgo("Posted Yesterday"), 1);
    assert.equal(daysAgo("Posted 5 Days Ago"), 5);
    assert.equal(daysAgo("Posted 30+ Days Ago"), 30);
    assert.equal(parseWorkdayPostedAt("Posted recently by us"), undefined);
  });

  it("reports a scan that fetched postings but stored none as failed", async () => {
    const source = { ...(defaultDiscoverySources[0] as (typeof defaultDiscoverySources)[number]) };
    const sources = new InMemoryDiscoverySourceRepository([source]);
    const service = new ProfileDiscoveryService(
      new InMemoryProfileRepository(),
      new InMemoryJobRepository(),
      { async fetchJobs() { return [{ ...posting, description: "x", sourceUrl: "https://example.com/about" }]; } },
      sources,
      []
    );
    await assert.rejects(service.discoverSourceById(source.id), /stored none/);
    assert.match(sources.runs[0]?.error ?? "", /stored none/);
  });

  it("does not register retired sources", () => {
    assert.deepEqual(defaultDiscoverySources.filter((source) => retiredSourceIds.includes(source.id)), []);
  });
});
