import { randomUUID } from "node:crypto";

import type { Request, Response } from "express";

import {
  QueuedDiscoveryRunHasNoFailuresError,
  QueuedDiscoveryRunNotFoundError,
  type QueuedDiscoveryDispatcher
} from "../discovery/queued-discovery.service.js";
import { HttpError } from "../shared/http-error.js";
import type { ScheduledDiscoveryService } from "./scheduled-discovery.service.js";

type RunStatus = "RUNNING" | "COMPLETED" | "FAILED";

interface ScheduledRun {
  id: string;
  status: RunStatus;
  startedAt: Date;
  completedAt?: Date;
  summary?: Awaited<ReturnType<ScheduledDiscoveryService["run"]>>;
  error?: string;
}

export class ScheduledDiscoveryController {
  private currentRun: ScheduledRun | undefined;

  constructor(
    private readonly scheduledDiscoveryService: ScheduledDiscoveryService,
    private readonly cronSecret: string | undefined,
    private readonly queuedDiscoveryService?: QueuedDiscoveryDispatcher
  ) {}

  async start(request: Request, response: Response): Promise<void> {
    this.requireCronSecret(request);

    if (this.currentRun?.status === "RUNNING") {
      response.status(202).json({ data: toPublicRun(this.currentRun) });
      return;
    }

    const run: ScheduledRun = {
      id: randomUUID(),
      status: "RUNNING",
      startedAt: new Date()
    };
    this.currentRun = run;
    void this.execute(run);
    response.status(202).json({ data: toPublicRun(run) });
  }

  async status(request: Request, response: Response): Promise<void> {
    this.requireCronSecret(request);
    const runId = request.params.runId;
    if (runId === undefined || this.currentRun?.id !== runId) {
      throw new HttpError(404, "Scheduled discovery run not found");
    }
    response.status(200).json({ data: toPublicRun(this.currentRun) });
  }

  async enqueue(request: Request, response: Response): Promise<void> {
    this.requireCronSecret(request);
    if (this.queuedDiscoveryService === undefined) {
      throw new HttpError(503, "Queued discovery is not configured");
    }

    const run = await this.queuedDiscoveryService.dispatch();
    response.status(202).json({ data: run });
  }

  async queuedStatus(request: Request, response: Response): Promise<void> {
    this.requireCronSecret(request);
    if (this.queuedDiscoveryService === undefined) {
      throw new HttpError(503, "Queued discovery is not configured");
    }
    const runId = request.params.runId;
    const run = runId === undefined ? null : await this.queuedDiscoveryService.status(runId);
    if (run === null) throw new HttpError(404, "Queued discovery run not found");
    response.status(200).json({ data: run });
  }

  async retryFailed(request: Request, response: Response): Promise<void> {
    this.requireCronSecret(request);
    if (this.queuedDiscoveryService === undefined) {
      throw new HttpError(503, "Queued discovery is not configured");
    }
    const runId = request.params.runId;
    if (runId === undefined) throw new HttpError(404, "Queued discovery run not found");
    try {
      const run = await this.queuedDiscoveryService.retryFailed(runId);
      response.status(202).json({ data: run });
    } catch (error) {
      if (error instanceof QueuedDiscoveryRunNotFoundError) {
        throw new HttpError(404, error.message);
      }
      if (error instanceof QueuedDiscoveryRunHasNoFailuresError) {
        throw new HttpError(409, error.message);
      }
      throw error;
    }
  }

  async queueMetrics(request: Request, response: Response): Promise<void> {
    this.requireCronSecret(request);
    if (this.queuedDiscoveryService === undefined) {
      throw new HttpError(503, "Queued discovery is not configured");
    }
    response.status(200).json({ data: await this.queuedDiscoveryService.metrics() });
  }

  private async execute(run: ScheduledRun): Promise<void> {
    try {
      run.summary = await this.scheduledDiscoveryService.run();
      run.status = "COMPLETED";
    } catch (error) {
      run.status = "FAILED";
      run.error = error instanceof Error ? error.message : "Unknown scheduled discovery error";
    } finally {
      run.completedAt = new Date();
    }
  }

  private requireCronSecret(request: Request): void {
    if (this.cronSecret === undefined || request.header("x-cron-secret") !== this.cronSecret) {
      throw new HttpError(401, "Valid cron secret is required");
    }
  }
}

function toPublicRun(run: ScheduledRun) {
  return {
    runId: run.id,
    status: run.status,
    startedAt: run.startedAt,
    ...(run.completedAt === undefined ? {} : { completedAt: run.completedAt }),
    ...(run.summary === undefined ? {} : { summary: run.summary }),
    ...(run.error === undefined ? {} : { error: run.error })
  };
}
