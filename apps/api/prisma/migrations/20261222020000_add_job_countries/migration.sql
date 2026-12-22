-- Denormalised country keys for SQL-side work-authorization filtering.
-- Existing rows start empty (treated as "not backfilled" by the feed query)
-- and are filled by `npm run reclassify`.
ALTER TABLE "Job" ADD COLUMN "countries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Job" ALTER COLUMN "countries" DROP DEFAULT;
CREATE INDEX "Job_countries_gin_idx" ON "Job" USING GIN ("countries");
