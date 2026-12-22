import { Worker } from "bullmq";

import {
  createSourceScanProcessor,
  sourceScanJobName,
  type SourceScanner,
  type SourceScanJobData,
  type SourceScanResult
} from "./source-scan.processor.js";
import { sourceScanQueueName } from "./source-scan.queue.js";
import type { QueuedDiscoveryRunRepository } from "../discovery/queued-discovery-run.repository.js";

export function createSourceScanWorker(
  redisUrl: string,
  concurrency: number,
  rateLimit: { max: number; durationMs: number },
  scanner: SourceScanner,
  runRepository?: QueuedDiscoveryRunRepository
) {
  const worker = new Worker<SourceScanJobData, SourceScanResult, typeof sourceScanJobName>(
    sourceScanQueueName,
    createSourceScanProcessor(scanner, runRepository),
    {
      connection: { url: redisUrl, maxRetriesPerRequest: null },
      concurrency,
      limiter: { max: rateLimit.max, duration: rateLimit.durationMs }
    }
  );

  worker.on("completed", (job, result) => {
    console.info(JSON.stringify({
      event: "source_scan_completed",
      queueJobId: job.id,
      runId: result.runId,
      sourceId: result.sourceId,
      fetched: result.fetched,
      created: result.created,
      updated: result.updated,
      skippedDuplicate: result.skippedDuplicate ?? false
    }));
  });
  worker.on("failed", (job, error) => {
    console.error(JSON.stringify({
      event: "source_scan_failed",
      queueJobId: job?.id,
      runId: job?.data.runId,
      sourceId: job?.data.sourceId,
      attempt: job?.attemptsMade,
      error: error.message
    }));
  });
  worker.on("error", (error) => {
    console.error(JSON.stringify({ event: "source_scan_worker_error", error: error.message }));
  });

  return worker;
}
