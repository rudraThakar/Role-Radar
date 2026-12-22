CREATE TABLE "QueuedDiscoveryRun" (
  "id" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "sourcesTotal" INTEGER NOT NULL,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "QueuedDiscoveryRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QueuedDiscoverySourceRun" (
  "runId" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QueuedDiscoverySourceRun_pkey" PRIMARY KEY ("runId", "sourceId")
);

CREATE INDEX "QueuedDiscoveryRun_status_createdAt_idx" ON "QueuedDiscoveryRun"("status", "createdAt");
CREATE INDEX "QueuedDiscoverySourceRun_status_updatedAt_idx" ON "QueuedDiscoverySourceRun"("status", "updatedAt");

ALTER TABLE "QueuedDiscoverySourceRun"
  ADD CONSTRAINT "QueuedDiscoverySourceRun_runId_fkey"
  FOREIGN KEY ("runId") REFERENCES "QueuedDiscoveryRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
