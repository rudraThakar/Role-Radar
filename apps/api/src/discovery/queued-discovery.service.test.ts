import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryDiscoverySourceRepository } from "./discovery-source.repository.js";
import { InMemoryQueuedDiscoveryRunRepository } from "./queued-discovery-run.repository.js";
import { QueuedDiscoveryService } from "./queued-discovery.service.js";
import type { DiscoverySource } from "./source-registry.js";

const sources: DiscoverySource[] = [
  {
    id: "acme-greenhouse",
    companyName: "Acme",
    careersUrl: "https://boards.greenhouse.io/acme",
    provider: "GREENHOUSE",
    domains: ["SOFTWARE"],
    locations: ["Remote"],
    roleKeywords: ["software"]
  },
  {
    id: "example-lever",
    companyName: "Example",
    careersUrl: "https://jobs.lever.co/example",
    provider: "LEVER",
    domains: ["SOFTWARE"],
    locations: ["India"],
    roleKeywords: ["backend"]
  }
];

describe("queued discovery service", () => {
  it("enqueues one correlated job per active source in one bulk call", async () => {
    const bulkCalls: unknown[][] = [];
    const queue = {
      async addBulk(jobs: unknown[]) {
        bulkCalls.push(jobs);
        return jobs.map((_, index) => ({ id: `job-${index + 1}` }));
      }
    };
    const service = new QueuedDiscoveryService(
      new InMemoryDiscoverySourceRepository(),
      queue,
      new InMemoryQueuedDiscoveryRunRepository(),
      sources,
      () => "run-123"
    );

    const result = await service.dispatch();

    assert.deepEqual(result, { runId: "run-123", sourcesQueued: 2 });
    assert.equal(bulkCalls.length, 1);
    assert.deepEqual(
      bulkCalls[0]?.map((job) => (job as { data: unknown }).data),
      [
        { runId: "run-123", sourceId: "acme-greenhouse" },
        { runId: "run-123", sourceId: "example-lever" }
      ]
    );
  });

  it("returns an empty run without calling Redis when no sources are active", async () => {
    let bulkCallCount = 0;
    const service = new QueuedDiscoveryService(
      new InMemoryDiscoverySourceRepository(),
      {
        async addBulk() {
          bulkCallCount += 1;
          return [];
        }
      },
      new InMemoryQueuedDiscoveryRunRepository(),
      [],
      () => "run-empty"
    );

    const result = await service.dispatch();

    assert.deepEqual(result, { runId: "run-empty", sourcesQueued: 0 });
    assert.equal(bulkCallCount, 0);
  });

  it("persists a dispatch failure before rethrowing the Redis error", async () => {
    const runs = new InMemoryQueuedDiscoveryRunRepository();
    const service = new QueuedDiscoveryService(
      new InMemoryDiscoverySourceRepository(),
      { async addBulk() { throw new Error("redis unavailable"); } },
      runs,
      sources,
      () => "run-failed"
    );

    await assert.rejects(service.dispatch(), /redis unavailable/);
    assert.equal((await runs.findById("run-failed"))?.status, "DISPATCH_FAILED");
  });

  it("replays only terminally failed sources in a new durable run", async () => {
    const runs = new InMemoryQueuedDiscoveryRunRepository();
    await runs.create("original-run", ["source-ok", "source-failed"]);
    await runs.claimAttempt("original-run", "source-ok", 1);
    await runs.markSucceeded("original-run", "source-ok", 1);
    await runs.claimAttempt("original-run", "source-failed", 1);
    await runs.markAttemptFailed("original-run", "source-failed", 1, "rate limited", true);
    const queuedJobs: unknown[][] = [];
    const service = new QueuedDiscoveryService(
      new InMemoryDiscoverySourceRepository(),
      { async addBulk(jobs: unknown[]) { queuedJobs.push(jobs); return jobs; } },
      runs,
      [],
      () => "retry-run"
    );

    const result = await service.retryFailed("original-run");

    assert.deepEqual(result, { runId: "retry-run", sourcesQueued: 1 });
    assert.deepEqual(
      queuedJobs[0]?.map((job) => (job as { data: unknown }).data),
      [{ runId: "retry-run", sourceId: "source-failed" }]
    );
    assert.deepEqual((await runs.findById("retry-run"))?.sources, [
      { sourceId: "source-failed", status: "QUEUED", attempts: 0, lastError: null }
    ]);
  });

  it("rejects replay when the original run has no failed sources", async () => {
    const runs = new InMemoryQueuedDiscoveryRunRepository();
    await runs.create("successful-run", []);
    const service = new QueuedDiscoveryService(
      new InMemoryDiscoverySourceRepository(),
      { async addBulk() { return []; } },
      runs,
      [],
      () => "unused"
    );

    await assert.rejects(service.retryFailed("successful-run"), /has no failed sources/);
  });

  it("returns aggregate queue counts for operational visibility", async () => {
    const service = new QueuedDiscoveryService(
      new InMemoryDiscoverySourceRepository(),
      {
        async addBulk() { return []; },
        async getJobCounts() {
          return { waiting: 3, active: 2, delayed: 1, failed: 4, completed: 10 };
        }
      },
      new InMemoryQueuedDiscoveryRunRepository(),
      []
    );

    assert.deepEqual(await service.metrics(), {
      waiting: 3,
      active: 2,
      delayed: 1,
      failed: 4,
      completed: 10
    });
  });
});
