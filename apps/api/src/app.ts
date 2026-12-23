import compression from "compression";
import express, { type Express } from "express";

import { createAuthMiddleware } from "./auth/auth.middleware.js";
import { createAuthRouter } from "./auth/auth.routes.js";
import { AuthService } from "./auth/auth.service.js";
import { PrismaRefreshSessionRepository, type RefreshSessionRepository } from "./auth/refresh-session.repository.js";
import { PrismaUserRepository, type UserRepository } from "./auth/user.repository.js";
import { PrismaCompanyWatchRepository, type CompanyWatchRepository } from "./company-watches/company-watch.repository.js";
import { createCompanyWatchRouter } from "./company-watches/company-watch.routes.js";
import { CompanyWatchService } from "./company-watches/company-watch.service.js";
import { createProfileDiscoveryRouter } from "./discovery/profile-discovery.routes.js";
import {
  PrismaDiscoverySourceRepository,
  type DiscoverySourceRepository
} from "./discovery/discovery-source.repository.js";
import { ProfileDiscoveryService } from "./discovery/profile-discovery.service.js";
import {
  QueuedDiscoveryService,
  type QueuedDiscoveryDispatcher
} from "./discovery/queued-discovery.service.js";
import { PrismaQueuedDiscoveryRunRepository } from "./discovery/queued-discovery-run.repository.js";
import { PrismaNotificationRepository, type NotificationRepository } from "./notifications/notification.repository.js";
import { createNotificationRouter } from "./notifications/notification.routes.js";
import { NotificationService } from "./notifications/notification.service.js";
import { createJobIngestionRouter } from "./ingestion/job-ingestion.routes.js";
import { JobIngestionService } from "./ingestion/job-ingestion.service.js";
import { PrismaJobStateRepository, type JobStateRepository } from "./job-states/job-state.repository.js";
import { createJobStateRouter } from "./job-states/job-state.routes.js";
import { JobStateService } from "./job-states/job-state.service.js";
import { createJobRouter } from "./jobs/job.routes.js";
import { PublicBoardService } from "./public-board/public-board.service.js";
import { createPublicBoardRouter } from "./public-board/public-board.routes.js";
import { PrismaJobRepository, type JobRepository } from "./jobs/job.repository.js";
import { JobService } from "./jobs/job.service.js";
import { createProfileRouter } from "./profiles/profile.routes.js";
import { PrismaProfileRepository, type ProfileRepository } from "./profiles/profile.repository.js";
import { ProfileService } from "./profiles/profile.service.js";
import { CompanyCatalog } from "./companies/company-catalog.js";
import { createCombinedFeedRouter, createRecommendationRouter } from "./recommendations/recommendation.routes.js";
import { RecommendationService } from "./recommendations/recommendation.service.js";
import { createSourceScanQueue } from "./queue/source-scan.queue.js";
import { PrismaResumeRepository, type ResumeRepository } from "./resumes/resume.repository.js";
import { createResumeRouter } from "./resumes/resume.routes.js";
import { ResumeService } from "./resumes/resume.service.js";
import { createResumeFileStorageFromEnv, type ResumeFileStorage } from "./resumes/resume-file-storage.js";
import { createScheduledDiscoveryRouter } from "./scheduling/scheduled-discovery.routes.js";
import { ScheduledDiscoveryService } from "./scheduling/scheduled-discovery.service.js";
import { createCorsMiddleware } from "./shared/cors.js";
import { errorHandler } from "./shared/error-handler.js";
import { createInternalSecretMiddleware } from "./shared/internal-secret.middleware.js";
import { prisma } from "./shared/prisma.js";
import { checkApplicationReadiness } from "./shared/readiness.js";
import { createRateLimiter } from "./shared/rate-limit.js";
import { securityHeaders } from "./shared/security-headers.js";
import { PlatformCareerPageFetcher, type CareerPageFetcher } from "./watch-checker/career-page-fetcher.js";
import { WatchCheckerService } from "./watch-checker/watch-checker.service.js";

export interface AppDependencies {
  companyWatchRepository?: CompanyWatchRepository;
  jobRepository?: JobRepository;
  jobStateRepository?: JobStateRepository;
  profileRepository?: ProfileRepository;
  resumeRepository?: ResumeRepository;
  resumeFileStorage?: ResumeFileStorage;
  refreshSessionRepository?: RefreshSessionRepository;
  notificationRepository?: NotificationRepository;
  userRepository?: UserRepository;
  careerPageFetcher?: CareerPageFetcher;
  discoverySourceRepository?: DiscoverySourceRepository;
  queuedDiscoveryService?: QueuedDiscoveryDispatcher;
  readinessCheck?: () => Promise<void>;
  redisReadinessCheck?: () => Promise<void>;
  jwtSecret?: string;
  cronSecret?: string;
}

export function createApp(dependencies: AppDependencies = {}): Express {
  const app = express();
  const userRepository = dependencies.userRepository ?? new PrismaUserRepository(prisma);
  const refreshSessionRepository = dependencies.refreshSessionRepository ?? new PrismaRefreshSessionRepository(prisma);
  const notificationRepository = dependencies.notificationRepository ?? new PrismaNotificationRepository(prisma);
  const companyWatchRepository = dependencies.companyWatchRepository ?? new PrismaCompanyWatchRepository(prisma);
  const jobRepository = dependencies.jobRepository ?? new PrismaJobRepository(prisma);
  const jobStateRepository = dependencies.jobStateRepository ?? new PrismaJobStateRepository(prisma);
  const profileRepository = dependencies.profileRepository ?? new PrismaProfileRepository(prisma);
  const resumeRepository = dependencies.resumeRepository ?? new PrismaResumeRepository(prisma);
  const resumeFileStorage = dependencies.resumeFileStorage ?? createResumeFileStorageFromEnv();
  const careerPageFetcher = dependencies.careerPageFetcher ?? new PlatformCareerPageFetcher();
  const discoverySourceRepository =
    dependencies.discoverySourceRepository ?? new PrismaDiscoverySourceRepository(prisma);
  const queuedDiscoveryService =
    dependencies.queuedDiscoveryService ?? createQueuedDiscoveryService(discoverySourceRepository, process.env.REDIS_URL);
  const readinessCheck = dependencies.readinessCheck ?? checkDatabaseReadiness;
  const redisReadinessCheck = dependencies.redisReadinessCheck ?? createRedisReadinessCheck(process.env.REDIS_URL);
  const authService = new AuthService(
    userRepository,
    refreshSessionRepository,
    dependencies.jwtSecret ?? requiredEnv("JWT_SECRET"),
    process.env.GOOGLE_CLIENT_ID
  );
  const authenticate = createAuthMiddleware(authService);
  const authorizeCatalogWrite = createInternalSecretMiddleware(
    dependencies.cronSecret ?? process.env.CRON_SECRET
  );
  const jobStateService = new JobStateService(profileRepository, jobRepository, jobStateRepository);
  const companyCatalog = new CompanyCatalog(discoverySourceRepository);
  const watchCheckerService = new WatchCheckerService(
    companyWatchRepository,
    jobRepository,
    careerPageFetcher,
    profileRepository,
    companyCatalog
  );
  const companyWatchService = new CompanyWatchService(profileRepository, companyWatchRepository, watchCheckerService, companyCatalog);
  const profileDiscoveryService = new ProfileDiscoveryService(
    profileRepository,
    jobRepository,
    careerPageFetcher,
    discoverySourceRepository
  );
  const jobIngestionService = new JobIngestionService(profileRepository, jobRepository);
  const jobService = new JobService(jobRepository);
  const publicBoardService = new PublicBoardService(jobRepository);
  const profileService = new ProfileService(profileRepository);
  const recommendationService = new RecommendationService(profileRepository, jobRepository, jobStateRepository, companyWatchRepository);
  const resumeService = new ResumeService(profileRepository, resumeRepository);
  const notificationService = new NotificationService(notificationRepository);
  const scheduledDiscoveryService = new ScheduledDiscoveryService(
    profileRepository,
    watchCheckerService,
    profileDiscoveryService,
    notificationRepository,
    jobRepository,
    companyWatchRepository
  );

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(securityHeaders);
  app.use(createCorsMiddleware(process.env.CORS_ORIGIN));
  app.use(compression());
  app.use(express.json());

  app.get("/health", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "roleradar-api"
    });
  });

  app.get("/ready", async (_request, response) => {
    const readiness = await checkApplicationReadiness(readinessCheck, redisReadinessCheck);
    response.status(readiness.ready ? 200 : 503).json({
      status: readiness.ready ? "ready" : "not_ready",
      service: "roleradar-api",
      ...readiness.components
    });
  });

  app.get("/api/v1", (_request, response) => {
    response.status(200).json({
      name: "RoleRadar API",
      version: "v1"
    });
  });

  app.use(
    "/api/v1/auth",
    createRateLimiter({ maximumRequests: 10, windowMs: 15 * 60 * 1_000 }),
    createAuthRouter(authService, authenticate)
  );
  app.use("/api/v1/notifications", createNotificationRouter(notificationService, authenticate));
  app.use("/api/v1/public", createPublicBoardRouter(publicBoardService, companyCatalog));
  app.use("/api/v1/jobs", createJobRouter(jobService, authenticate, authorizeCatalogWrite));
  app.use("/api/v1/feed", createCombinedFeedRouter(recommendationService, authenticate));
  app.use(
    "/api/v1/profiles/:profileId/recommendations",
    createRecommendationRouter(recommendationService, authenticate)
  );
  app.use("/api/v1/profiles/:profileId/jobs", createJobStateRouter(jobStateService, authenticate));
  app.use("/api/v1/profiles/:profileId/resumes", createResumeRouter(resumeService, resumeFileStorage, authenticate));
  app.use("/api/v1/profiles/:profileId/company-watches", createCompanyWatchRouter(companyWatchService, authenticate));
  app.use("/api/v1/profiles/:profileId/discovery", createProfileDiscoveryRouter(profileDiscoveryService, authenticate));
  app.use(
    "/api/v1/profiles/:profileId/ingestion",
    createJobIngestionRouter(jobIngestionService, authenticate, authorizeCatalogWrite)
  );
  app.use("/api/v1/profiles", createProfileRouter(profileService, authenticate));
  app.use(
    "/api/v1/internal/schedules",
    createScheduledDiscoveryRouter(
      scheduledDiscoveryService,
      dependencies.cronSecret ?? process.env.CRON_SECRET,
      queuedDiscoveryService
    )
  );
  app.use(errorHandler);

  return app;
}

function createQueuedDiscoveryService(
  sourceRepository: DiscoverySourceRepository,
  redisUrl: string | undefined
): QueuedDiscoveryDispatcher | undefined {
  if (redisUrl === undefined || redisUrl.trim().length === 0) return undefined;

  return {
    async dispatch() {
      const queue = createSourceScanQueue(redisUrl);
      try {
        return await new QueuedDiscoveryService(
          sourceRepository,
          queue,
          new PrismaQueuedDiscoveryRunRepository(prisma)
        ).dispatch();
      } finally {
        await queue.close();
      }
    },
    async retryFailed(runId) {
      const queue = createSourceScanQueue(redisUrl);
      try {
        return await new QueuedDiscoveryService(
          sourceRepository,
          queue,
          new PrismaQueuedDiscoveryRunRepository(prisma)
        ).retryFailed(runId);
      } finally {
        await queue.close();
      }
    },
    async metrics() {
      const queue = createSourceScanQueue(redisUrl);
      try {
        return await new QueuedDiscoveryService(
          sourceRepository,
          queue,
          new PrismaQueuedDiscoveryRunRepository(prisma)
        ).metrics();
      } finally {
        await queue.close();
      }
    },
    status(runId) {
      return new PrismaQueuedDiscoveryRunRepository(prisma).findById(runId);
    }
  };
}

async function checkDatabaseReadiness(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

function createRedisReadinessCheck(redisUrl: string | undefined): (() => Promise<void>) | undefined {
  if (redisUrl === undefined || redisUrl.trim().length === 0) return undefined;
  return async () => {
    const queue = createSourceScanQueue(redisUrl);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        queue.waitUntilReady(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error("Redis readiness check timed out")), 2_000);
        })
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      await queue.close();
    }
  };
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`${name} environment variable is required`);
  }

  return value;
}
