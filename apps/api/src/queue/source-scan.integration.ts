import assert from "node:assert/strict";

import { QueueEvents, type Job } from "bullmq";

import { PrismaQueuedDiscoveryRunRepository } from "../discovery/queued-discovery-run.repository.js";
import { prisma } from "../shared/prisma.js";
import { createSourceScanQueue, enqueueSourceScan, sourceScanQueueName } from "./source-scan.queue.js";
import { sourceScanJobName, type SourceScanJobData, type SourceScanResult } from "./source-scan.processor.js";
import { createSourceScanWorker } from "./source-scan.worker.js";

const redisUrl = process.env.REDIS_URL;
if (redisUrl === undefined || redisUrl.trim().length === 0) {
  throw new Error("REDIS_URL is required for the source-scan integration check");
}

const runId = `queue-integration-${crypto.randomUUID()}`;
const sourceId = "integration-source";
const repository = new PrismaQueuedDiscoveryRunRepository(prisma);
const queue = createSourceScanQueue(redisUrl);
const events = new QueueEvents(sourceScanQueueName, {
  connection: { url: redisUrl, maxRetriesPerRequest: null }
});
const worker = createSourceScanWorker(
  redisUrl,
  1,
  { max: 5, durationMs: 1_000 },
  {
    async discoverSourceById(requestedSourceId) {
      return {
        sourceId: requestedSourceId,
        fetched: 2,
        normalized: 2,
        created: 1,
        updated: 1,
        failedPostings: 0
      };
    }
  },
  repository
);

try {
  await events.waitUntilReady();
  await repository.create(runId, [sourceId]);
  const job = await enqueueSourceScan(queue, { runId, sourceId }) as Job<
    SourceScanJobData,
    SourceScanResult,
    typeof sourceScanJobName
  >;
  await job.waitUntilFinished(events, 10_000);

  const run = await repository.findById(runId);
  assert.equal(run?.status, "COMPLETED");
  assert.equal(run?.sourcesSucceeded, 1);
  assert.equal(run?.sources[0]?.attempts, 1);
  console.info(JSON.stringify({ event: "source_scan_integration_passed", runId }));
} finally {
  await worker.close(true);
  await events.close();
  await queue.close();
  await prisma.$executeRaw`DELETE FROM "QueuedDiscoveryRun" WHERE "id" = ${runId}`;
  await prisma.$disconnect();
}
