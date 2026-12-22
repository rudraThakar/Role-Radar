import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { buildAggregatorSources } from "../discovery/aggregator-sources.js";
import { isLikelyRealJobSourceUrl } from "../jobs/job.repository.js";
import { adzunaToRawJob, PlatformCareerPageFetcher } from "./career-page-fetcher.js";

const watch = {
  id: "adzuna-in-software-engineer",
  userId: "system",
  profileId: "global",
  companyName: "Adzuna (India)",
  careersUrl: "https://api.adzuna.com/v1/api/jobs/in/search?what=software%20engineer",
  checkCadenceDays: 1,
  isActive: true,
  createdAt: new Date()
};

describe("adzuna aggregator", () => {
  const original = { id: process.env.ADZUNA_APP_ID, key: process.env.ADZUNA_APP_KEY };
  afterEach(() => {
    if (original.id === undefined) delete process.env.ADZUNA_APP_ID;
    else process.env.ADZUNA_APP_ID = original.id;
    if (original.key === undefined) delete process.env.ADZUNA_APP_KEY;
    else process.env.ADZUNA_APP_KEY = original.key;
  });

  it("is disabled without credentials", () => {
    assert.deepEqual(buildAggregatorSources({}), []);
    assert.ok(buildAggregatorSources({ ADZUNA_APP_ID: "a", ADZUNA_APP_KEY: "b" }).length > 10);
  });

  it("maps results to postings and never leaks the key in errors", async () => {
    process.env.ADZUNA_APP_ID = "id1";
    process.env.ADZUNA_APP_KEY = "secret-key";
    const requested: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      requested.push(String(input));
      return new Response(
        JSON.stringify({
          results: [
            {
              title: "Backend Developer",
              description: "Build <b>APIs</b> in Node.js",
              redirect_url: "https://www.adzuna.in/land/ad/123?se=abc",
              created: "2026-12-01T00:00:00Z",
              contract_time: "full_time",
              company: { display_name: "Acme" },
              location: { display_name: "Pune, Maharashtra" }
            },
            { title: "No company", redirect_url: "https://www.adzuna.in/land/ad/9" }
          ]
        }),
        { headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    const jobs = await new PlatformCareerPageFetcher(fetcher).fetchJobs(watch);

    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]?.companyName, "Acme");
    assert.deepEqual(jobs[0]?.locations, ["Pune, Maharashtra, India"]);
    assert.equal(jobs[0]?.employmentType, "FULL_TIME");
    assert.match(jobs[0]?.description ?? "", /Build APIs in Node\.js/);
    assert.match(requested[0] ?? "", /\/search\/1\?what=software\+engineer|what=software%20engineer/);

    const failing = (async () => new Response("nope", { status: 401 })) as typeof fetch;
    await assert.rejects(new PlatformCareerPageFetcher(failing).fetchJobs(watch), (error: Error) => {
      assert.match(error.message, /Adzuna returned 401/);
      assert.ok(!error.message.includes("secret-key"));
      return true;
    });
  });

  it("fails clearly without credentials and accepts Adzuna job links", async () => {
    delete process.env.ADZUNA_APP_ID;
    delete process.env.ADZUNA_APP_KEY;
    await assert.rejects(new PlatformCareerPageFetcher((async () => new Response("{}")) as typeof fetch).fetchJobs(watch), /not configured/);
    assert.equal(isLikelyRealJobSourceUrl("https://www.adzuna.in/land/ad/123?se=abc"), true);
    assert.equal(adzunaToRawJob({ title: "x" }, "in"), undefined);
  });
});
