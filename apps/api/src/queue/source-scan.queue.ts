import { Queue, type BulkJobOptions, type JobsOptions } from "bullmq";

import {
  sourceScanJobName,
  type SourceScanJobData,
  type SourceScanResult
} from "./source-scan.processor.js";

export { sourceScanJobName };

export const sourceScanQueueName = "source-scan";

export type SourceScanQueue = Queue<SourceScanJobData, SourceScanResult, typeof sourceScanJobName>;

export interface SourceScanQueueWriter {
  add(name: typeof sourceScanJobName, data: SourceScanJobData, options: JobsOptions): Promise<unknown>;
}

export interface SourceScanBulkJob {
  name: typeof sourceScanJobName;
  data: SourceScanJobData;
  opts: BulkJobOptions;
}

export interface SourceScanBulkQueueWriter {
  addBulk(jobs: SourceScanBulkJob[]): Promise<unknown[]>;
  getJobCounts?(
    ...types: Array<"waiting" | "active" | "delayed" | "failed" | "completed">
  ): Promise<Record<string, number>>;
}

export function createSourceScanQueue(redisUrl: string): SourceScanQueue {
  return new Queue<SourceScanJobData, SourceScanResult, typeof sourceScanJobName>(sourceScanQueueName, {
    connection: {
      url: redisUrl,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1
    }
  });
}

export function enqueueSourceScan(queue: SourceScanQueueWriter, data: SourceScanJobData): Promise<unknown> {
  return queue.add(sourceScanJobName, data, sourceScanJobOptions(data));
}

export function enqueueSourceScans(
  queue: SourceScanBulkQueueWriter,
  jobs: SourceScanJobData[]
): Promise<unknown[]> {
  return queue.addBulk(jobs.map((data) => ({
    name: sourceScanJobName,
    data,
    opts: sourceScanJobOptions(data)
  })));
}

function sourceScanJobOptions(data: SourceScanJobData): JobsOptions {
  const encodedIdentity = Buffer.from(`${data.runId}\0${data.sourceId}`).toString("base64url");
  return {
    jobId: `source-scan-${encodedIdentity}`,
    attempts: 4,
    backoff: { type: "exponential", delay: 1_000, jitter: 0.5 },
    removeOnComplete: { count: 1_000 },
    removeOnFail: { count: 5_000 }
  };
}
