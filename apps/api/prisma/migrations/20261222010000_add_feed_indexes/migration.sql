-- Feed queries filter on array membership, expiry and experience; index them.
CREATE INDEX "Job_domains_gin_idx" ON "Job" USING GIN ("domains");
CREATE INDEX "Job_locations_gin_idx" ON "Job" USING GIN ("locations");
CREATE INDEX "Job_expiresAt_idx" ON "Job" ("expiresAt");
CREATE INDEX "Job_minimumExperienceMonths_idx" ON "Job" ("minimumExperienceMonths");
CREATE INDEX "Job_normalizedTitle_companyName_idx" ON "Job" ("normalizedTitle", "companyName");
