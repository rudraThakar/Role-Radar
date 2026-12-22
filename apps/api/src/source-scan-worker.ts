import { PrismaDiscoverySourceRepository } from "./discovery/discovery-source.repository.js";
import { ProfileDiscoveryService } from "./discovery/profile-discovery.service.js";
import { PrismaQueuedDiscoveryRunRepository } from "./discovery/queued-discovery-run.repository.js";
import { PrismaJobRepository } from "./jobs/job.repository.js";
import { PrismaProfileRepository } from "./profiles/profile.repository.js";
import { readQueueConfig } from "./queue/queue-config.js";
import { createSourceScanWorker } from "./queue/source-scan.worker.js";
import { prisma } from "./shared/prisma.js";
import { PlatformCareerPageFetcher } from "./watch-checker/career-page-fetcher.js";

const config = readQueueConfig(process.env);
const discoveryService = new ProfileDiscoveryService(
  new PrismaProfileRepository(prisma),
  new PrismaJobRepository(prisma),
  new PlatformCareerPageFetcher(),
  new PrismaDiscoverySourceRepository(prisma)
);
const worker = createSourceScanWorker(
  config.redisUrl,
  config.workerConcurrency,
  config.rateLimit,
  discoveryService,
  new PrismaQueuedDiscoveryRunRepository(prisma)
);

await worker.waitUntilReady();

console.info(JSON.stringify({
  event: "source_scan_worker_started",
  concurrency: config.workerConcurrency,
  rateLimitMax: config.rateLimit.max,
  rateLimitDurationMs: config.rateLimit.durationMs,
  redis: "connected"
}));

let isShuttingDown = false;

async function shutDown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.info(JSON.stringify({ event: "source_scan_worker_stopping", signal }));

  const forceExitTimer = setTimeout(() => process.exit(1), 30_000);
  forceExitTimer.unref();

  try {
    await worker.close();
    await prisma.$disconnect();
    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (error) {
    console.error(JSON.stringify({
      event: "source_scan_worker_shutdown_failed",
      error: error instanceof Error ? error.message : "Unknown shutdown error"
    }));
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutDown("SIGINT"));
process.on("SIGTERM", () => void shutDown("SIGTERM"));
