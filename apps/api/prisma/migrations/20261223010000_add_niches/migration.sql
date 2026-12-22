-- Niche tags (remote, web3, climate, ...) on jobs and per-profile niche preferences.
ALTER TABLE "Job" ADD COLUMN "niches" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Job" ALTER COLUMN "niches" DROP DEFAULT;
CREATE INDEX "Job_niches_gin_idx" ON "Job" USING GIN ("niches");
ALTER TABLE "CareerProfile" ADD COLUMN "preferredNiches" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "CareerProfile" ALTER COLUMN "preferredNiches" DROP DEFAULT;
