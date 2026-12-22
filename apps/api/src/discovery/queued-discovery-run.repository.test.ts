import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryQueuedDiscoveryRunRepository } from "./queued-discovery-run.repository.js";

describe("queued discovery run repository", () => {
  it("tracks source attempts and completes a run after every source is terminal", async () => {
    const repository = new InMemoryQueuedDiscoveryRunRepository();
    await repository.create("run-1", ["source-a", "source-b"]);

    await repository.claimAttempt("run-1", "source-a", 1);
    await repository.markSucceeded("run-1", "source-a", 1);
    await repository.claimAttempt("run-1", "source-b", 1);
    await repository.markAttemptFailed("run-1", "source-b", 1, "temporary", false);

    assert.deepEqual(await repository.findById("run-1"), {
      id: "run-1",
      status: "RUNNING",
      sourcesTotal: 2,
      sourcesSucceeded: 1,
      sourcesFailed: 0,
      sources: [
        { sourceId: "source-a", status: "SUCCEEDED", attempts: 1, lastError: null },
        { sourceId: "source-b", status: "QUEUED", attempts: 1, lastError: "temporary" }
      ]
    });

    await repository.claimAttempt("run-1", "source-b", 2);
    await repository.markAttemptFailed("run-1", "source-b", 2, "permanent", true);

    assert.deepEqual(await repository.findById("run-1"), {
      id: "run-1",
      status: "COMPLETED_WITH_FAILURES",
      sourcesTotal: 2,
      sourcesSucceeded: 1,
      sourcesFailed: 1,
      sources: [
        { sourceId: "source-a", status: "SUCCEEDED", attempts: 1, lastError: null },
        { sourceId: "source-b", status: "FAILED", attempts: 2, lastError: "permanent" }
      ]
    });
  });

  it("marks a run failed when dispatch cannot reach the queue", async () => {
    const repository = new InMemoryQueuedDiscoveryRunRepository();
    await repository.create("run-2", ["source-a"]);

    await repository.markDispatchFailed("run-2", "redis unavailable");

    assert.equal((await repository.findById("run-2"))?.status, "DISPATCH_FAILED");
  });

  it("ignores a stale failure after a newer attempt succeeds", async () => {
    const repository = new InMemoryQueuedDiscoveryRunRepository();
    await repository.create("run-race", ["source-a"]);
    await repository.claimAttempt("run-race", "source-a", 1);
    await repository.claimAttempt("run-race", "source-a", 2);
    await repository.markSucceeded("run-race", "source-a", 2);

    await repository.markAttemptFailed("run-race", "source-a", 1, "late timeout", true);

    assert.equal((await repository.findById("run-race"))?.status, "COMPLETED");
    assert.equal((await repository.findById("run-race"))?.sources[0]?.status, "SUCCEEDED");
  });

  it("ignores stale success after a newer attempt takes ownership", async () => {
    const repository = new InMemoryQueuedDiscoveryRunRepository();
    await repository.create("run-stale-success", ["source-a"]);
    await repository.claimAttempt("run-stale-success", "source-a", 1);
    await repository.claimAttempt("run-stale-success", "source-a", 2);

    await repository.markSucceeded("run-stale-success", "source-a", 1);

    const run = await repository.findById("run-stale-success");
    assert.equal(run?.status, "RUNNING");
    assert.equal(run?.sources[0]?.status, "RUNNING");
    assert.equal(run?.sources[0]?.attempts, 2);
  });
});
