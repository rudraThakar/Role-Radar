import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createSourceScanProcessor } from "./source-scan.processor.js";
import { InMemoryQueuedDiscoveryRunRepository } from "../discovery/queued-discovery-run.repository.js";

describe("source scan processor", () => {
  it("processes exactly one discovery source and returns correlated metrics", async () => {
    const scannedSourceIds: string[] = [];
    const processor = createSourceScanProcessor({
      async discoverSourceById(sourceId) {
        scannedSourceIds.push(sourceId);
        return {
          sourceId,
          fetched: 12,
          normalized: 10,
          created: 7,
          updated: 3,
          failedPostings: 2
        };
      }
    });

    const result = await processor({
      name: "scan",
      data: { runId: "run-123", sourceId: "acme-greenhouse" }
    });

    assert.deepEqual(scannedSourceIds, ["acme-greenhouse"]);
    assert.deepEqual(result, {
      runId: "run-123",
      sourceId: "acme-greenhouse",
      fetched: 12,
      normalized: 10,
      created: 7,
      updated: 3,
      failedPostings: 2
    });
  });

  it("rejects unsupported job names without scanning a source", async () => {
    let scanCount = 0;
    const processor = createSourceScanProcessor({
      async discoverSourceById() {
        scanCount += 1;
        throw new Error("should not scan");
      }
    });

    await assert.rejects(
      processor({ name: "unknown", data: { runId: "run-123", sourceId: "acme-greenhouse" } }),
      /Unsupported source scan job: unknown/
    );
    assert.equal(scanCount, 0);
  });

  it("persists retryable and terminal attempt failures", async () => {
    const runs = new InMemoryQueuedDiscoveryRunRepository();
    await runs.create("run-123", ["acme-greenhouse"]);
    const processor = createSourceScanProcessor(
      { async discoverSourceById() { throw new Error("provider unavailable"); } },
      runs
    );

    await assert.rejects(
      processor({
        name: "scan",
        data: { runId: "run-123", sourceId: "acme-greenhouse" },
        attemptsStarted: 1,
        opts: { attempts: 2 }
      }),
      /provider unavailable/
    );
    assert.equal((await runs.findById("run-123"))?.status, "RUNNING");

    await assert.rejects(
      processor({
        name: "scan",
        data: { runId: "run-123", sourceId: "acme-greenhouse" },
        attemptsStarted: 2,
        opts: { attempts: 2 }
      }),
      /provider unavailable/
    );
    assert.equal((await runs.findById("run-123"))?.status, "COMPLETED_WITH_FAILURES");
  });

  it("does not rescan a source after duplicate delivery of a completed job", async () => {
    const runs = new InMemoryQueuedDiscoveryRunRepository();
    await runs.create("run-duplicate", ["acme-greenhouse"]);
    let scanCount = 0;
    const processor = createSourceScanProcessor(
      {
        async discoverSourceById(sourceId) {
          scanCount += 1;
          return { sourceId, fetched: 1, normalized: 1, created: 1, updated: 0, failedPostings: 0 };
        }
      },
      runs
    );
    const job = { name: "scan", data: { runId: "run-duplicate", sourceId: "acme-greenhouse" } };

    await processor(job);
    const duplicateResult = await processor(job);

    assert.equal(scanCount, 1);
    assert.deepEqual(duplicateResult, {
      runId: "run-duplicate",
      sourceId: "acme-greenhouse",
      fetched: 0,
      normalized: 0,
      created: 0,
      updated: 0,
      failedPostings: 0,
      skippedDuplicate: true
    });
    assert.equal((await runs.findById("run-duplicate"))?.sources[0]?.attempts, 1);
  });

  it("atomically rejects concurrent delivery of the same attempt", async () => {
    const runs = new InMemoryQueuedDiscoveryRunRepository();
    await runs.create("run-concurrent", ["acme-greenhouse"]);
    let scanCount = 0;
    const processor = createSourceScanProcessor(
      {
        async discoverSourceById(sourceId) {
          scanCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 10));
          return { sourceId, fetched: 1, normalized: 1, created: 1, updated: 0, failedPostings: 0 };
        }
      },
      runs
    );
    const job = {
      name: "scan",
      data: { runId: "run-concurrent", sourceId: "acme-greenhouse" },
      attemptsStarted: 1,
      opts: { attempts: 4 }
    };

    const results = await Promise.all([processor(job), processor(job)]);

    assert.equal(scanCount, 1);
    assert.equal(results.filter((result) => result.skippedDuplicate === true).length, 1);
    assert.equal((await runs.findById("run-concurrent"))?.sources[0]?.attempts, 1);
  });
});
