-- Which discovery source last saw the job; lets a complete board scan expire
-- postings that were removed from the board.
ALTER TABLE "Job" ADD COLUMN "sourceId" TEXT;
CREATE INDEX "Job_sourceId_idx" ON "Job"("sourceId");
