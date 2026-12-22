import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeRawJobPosting } from "../ingestion/job-normalizer.js";
import { InMemoryJobRepository } from "../jobs/job.repository.js";
import { PublicBoardService } from "./public-board.service.js";

async function seed(): Promise<PublicBoardService> {
  const repository = new InMemoryJobRepository();
  const postings = [
    { title: "Solidity Smart Contract Engineer", companyName: "ChainCo", locations: ["Remote - India"], description: "Write smart contracts for DeFi." },
    { title: "Battery Storage Software Engineer", companyName: "GridCo", locations: ["Bengaluru, India"], description: "Renewable energy and battery storage platform." },
    { title: "Accountant", companyName: "PlainCo", locations: ["Mumbai, India"], description: "Bookkeeping." }
  ];
  for (const [index, posting] of postings.entries()) {
    await repository.upsertBySourceUrl(
      normalizeRawJobPosting({ ...posting, sourceUrl: `https://boards.greenhouse.io/x/jobs/${index + 1}` })
    );
  }
  return new PublicBoardService(repository);
}

describe("public niche board", () => {
  it("counts jobs per niche", async () => {
    const counts = Object.fromEntries((await (await seed()).listNiches()).map((n) => [n.niche, n.count]));
    assert.equal(counts.WEB3, 1);
    assert.equal(counts.CLIMATE, 1);
    assert.equal(counts.GAMING, 0);
  });

  it("filters by niche, text and work mode", async () => {
    const service = await seed();
    const web3 = await service.searchJobs({ niche: "WEB3" });
    assert.deepEqual(web3.data.map((job) => job.companyName), ["ChainCo"]);
    assert.equal((await service.searchJobs({ q: "gridco" })).page.total, 1);
    assert.equal((await service.searchJobs({ niche: "REMOTE" })).data[0]?.companyName, "ChainCo");
    assert.equal((await service.searchJobs({})).page.total, 3);
  });

  it("rejects unknown niches and caps page size", async () => {
    const service = await seed();
    await assert.rejects(service.searchJobs({ niche: "NOPE" }), /niche must be one of/);
    assert.equal((await service.searchJobs({ limit: 9999 })).page.limit, 60);
  });
});
