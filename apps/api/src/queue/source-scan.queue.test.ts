import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { enqueueSourceScan, sourceScanJobName } from "./source-scan.queue.js";

describe("source scan queue", () => {
  it("enqueues an idempotent source scan with bounded retries and retention", async () => {
    const calls: unknown[][] = [];
    const queue = {
      async add(...args: unknown[]) {
        calls.push(args);
        return { id: "job-1" };
      }
    };

    const job = await enqueueSourceScan(queue, { runId: "run:123", sourceId: "acme:greenhouse" });

    assert.deepEqual(job, { id: "job-1" });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.slice(0, 2), [
      sourceScanJobName,
      { runId: "run:123", sourceId: "acme:greenhouse" }
    ]);
    assert.deepEqual(calls[0]?.[2], {
      jobId: "source-scan-cnVuOjEyMwBhY21lOmdyZWVuaG91c2U",
      attempts: 4,
      backoff: { type: "exponential", delay: 1_000, jitter: 0.5 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 }
    });
  });
});
