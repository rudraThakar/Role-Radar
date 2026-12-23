import { Router } from "express";

import type { QueuedDiscoveryDispatcher } from "../discovery/queued-discovery.service.js";
import { asyncHandler } from "../shared/async-handler.js";
import { ScheduledDiscoveryController } from "./scheduled-discovery.controller.js";
import type { ScheduledDiscoveryService } from "./scheduled-discovery.service.js";

export function createScheduledDiscoveryRouter(
  scheduledDiscoveryService: ScheduledDiscoveryService,
  cronSecret: string | undefined,
  queuedDiscoveryService?: QueuedDiscoveryDispatcher
): Router {
  const router = Router();
  const controller = new ScheduledDiscoveryController(scheduledDiscoveryService, cronSecret, queuedDiscoveryService);
  router.post("/discovery", asyncHandler(controller.start.bind(controller)));
  router.post("/discovery/tick", asyncHandler(controller.startTick.bind(controller)));
  router.post("/discovery/queue", asyncHandler(controller.enqueue.bind(controller)));
  router.get("/discovery/queue/metrics", asyncHandler(controller.queueMetrics.bind(controller)));
  router.post("/discovery/queue/:runId/retry-failed", asyncHandler(controller.retryFailed.bind(controller)));
  router.get("/discovery/queue/:runId", asyncHandler(controller.queuedStatus.bind(controller)));
  router.get("/discovery/:runId", asyncHandler(controller.status.bind(controller)));
  return router;
}
