import { randomUUID } from "node:crypto";

import {
  enqueueSourceScans,
  type SourceScanBulkQueueWriter
} from "../queue/source-scan.queue.js";
import type { DiscoverySourceRepository } from "./discovery-source.repository.js";
import type { QueuedDiscoveryRunRepository } from "./queued-discovery-run.repository.js";
import type { QueuedDiscoveryRunSummary } from "./queued-discovery-run.repository.js";
import { defaultDiscoverySources, type DiscoverySource } from "./source-registry.js";

export interface QueuedDiscoveryDispatch {
  runId: string;
  sourcesQueued: number;
}

export interface QueuedDiscoveryMetrics {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
}

export interface QueuedDiscoveryDispatcher {
  dispatch(): Promise<QueuedDiscoveryDispatch>;
  retryFailed(runId: string): Promise<QueuedDiscoveryDispatch>;
  metrics(): Promise<QueuedDiscoveryMetrics>;
  status(runId: string): Promise<QueuedDiscoveryRunSummary | null>;
}

export class QueuedDiscoveryRunNotFoundError extends Error {}
export class QueuedDiscoveryRunHasNoFailuresError extends Error {}

export class QueuedDiscoveryService {
  constructor(
    private readonly sourceRepository: DiscoverySourceRepository,
    private readonly queue: SourceScanBulkQueueWriter,
    private readonly runRepository: QueuedDiscoveryRunRepository,
    private readonly bootstrapSources: DiscoverySource[] = defaultDiscoverySources,
    private readonly createRunId: () => string = randomUUID
  ) {}

  async dispatch(): Promise<QueuedDiscoveryDispatch> {
    await this.sourceRepository.ensureSources(this.bootstrapSources);
    const sources = await this.sourceRepository.findActive();
    return this.dispatchSources(sources.map((source) => source.id));
  }

  async retryFailed(originalRunId: string): Promise<QueuedDiscoveryDispatch> {
    const originalRun = await this.runRepository.findById(originalRunId);
    if (originalRun === null) {
      throw new QueuedDiscoveryRunNotFoundError(`Queued discovery run not found: ${originalRunId}`);
    }
    const failedSourceIds = originalRun.sources
      .filter((source) => source.status === "FAILED")
      .map((source) => source.sourceId);
    if (failedSourceIds.length === 0) {
      throw new QueuedDiscoveryRunHasNoFailuresError(`Queued discovery run ${originalRunId} has no failed sources`);
    }
    return this.dispatchSources(failedSourceIds);
  }

  private async dispatchSources(sourceIds: string[]): Promise<QueuedDiscoveryDispatch> {
    const runId = this.createRunId();
    await this.runRepository.create(runId, sourceIds);
    if (sourceIds.length === 0) return { runId, sourcesQueued: 0 };

    try {
      await enqueueSourceScans(
        this.queue,
        sourceIds.map((sourceId) => ({ runId, sourceId }))
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown queue dispatch error";
      await this.runRepository.markDispatchFailed(runId, message);
      throw error;
    }
    return { runId, sourcesQueued: sourceIds.length };
  }

  status(runId: string): Promise<QueuedDiscoveryRunSummary | null> {
    return this.runRepository.findById(runId);
  }

  async metrics(): Promise<QueuedDiscoveryMetrics> {
    if (this.queue.getJobCounts === undefined) {
      throw new Error("Queue metrics are not supported by this queue writer");
    }
    const counts = await this.queue.getJobCounts("waiting", "active", "delayed", "failed", "completed");
    return {
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      failed: counts.failed ?? 0,
      completed: counts.completed ?? 0
    };
  }
}
