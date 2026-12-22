import type { PrismaClient } from "@prisma/client";

export type QueuedDiscoveryRunStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "COMPLETED_WITH_FAILURES" | "DISPATCH_FAILED";

export interface QueuedDiscoveryRunSummary {
  id: string;
  status: QueuedDiscoveryRunStatus;
  sourcesTotal: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  sources: QueuedDiscoverySourceRunSummary[];
}

export interface QueuedDiscoverySourceRunSummary {
  sourceId: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
  attempts: number;
  lastError: string | null;
}

export interface QueuedDiscoveryRunRepository {
  create(runId: string, sourceIds: string[]): Promise<void>;
  claimAttempt(runId: string, sourceId: string, attempt: number): Promise<boolean>;
  markSucceeded(runId: string, sourceId: string, attempt: number): Promise<void>;
  markAttemptFailed(runId: string, sourceId: string, attempt: number, error: string, terminal: boolean): Promise<void>;
  markDispatchFailed(runId: string, error: string): Promise<void>;
  findById(runId: string): Promise<QueuedDiscoveryRunSummary | null>;
}

type SourceState = { status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED"; attempts: number; error?: string };

export class InMemoryQueuedDiscoveryRunRepository implements QueuedDiscoveryRunRepository {
  private readonly runs = new Map<string, { status: QueuedDiscoveryRunStatus; sources: Map<string, SourceState> }>();

  async create(runId: string, sourceIds: string[]): Promise<void> {
    this.runs.set(runId, {
      status: sourceIds.length === 0 ? "COMPLETED" : "QUEUED",
      sources: new Map(sourceIds.map((sourceId) => [sourceId, { status: "QUEUED", attempts: 0 }]))
    });
  }

  async claimAttempt(runId: string, sourceId: string, attempt: number): Promise<boolean> {
    const run = this.requireRun(runId);
    const source = this.requireSource(run, sourceId);
    if (source.status === "SUCCEEDED" || source.attempts >= attempt) return false;
    source.status = "RUNNING";
    source.attempts = attempt;
    run.status = "RUNNING";
    return true;
  }

  async markSucceeded(runId: string, sourceId: string, attempt: number): Promise<void> {
    const run = this.requireRun(runId);
    const source = this.requireSource(run, sourceId);
    if (source.status !== "RUNNING" || source.attempts !== attempt) return;
    source.status = "SUCCEEDED";
    this.finalize(run);
  }

  async markAttemptFailed(
    runId: string,
    sourceId: string,
    attempt: number,
    error: string,
    terminal: boolean
  ): Promise<void> {
    const run = this.requireRun(runId);
    const source = this.requireSource(run, sourceId);
    if (source.status !== "RUNNING" || source.attempts !== attempt) return;
    source.status = terminal ? "FAILED" : "QUEUED";
    source.error = error;
    this.finalize(run);
  }

  async markDispatchFailed(runId: string, _error: string): Promise<void> {
    this.requireRun(runId).status = "DISPATCH_FAILED";
  }

  async findById(runId: string): Promise<QueuedDiscoveryRunSummary | null> {
    const run = this.runs.get(runId);
    if (run === undefined) return null;
    const states = [...run.sources.values()];
    return {
      id: runId,
      status: run.status,
      sourcesTotal: states.length,
      sourcesSucceeded: states.filter((source) => source.status === "SUCCEEDED").length,
      sourcesFailed: states.filter((source) => source.status === "FAILED").length,
      sources: [...run.sources.entries()].map(([sourceId, source]) => ({
        sourceId,
        status: source.status,
        attempts: source.attempts,
        lastError: source.error ?? null
      }))
    };
  }

  private finalize(run: { status: QueuedDiscoveryRunStatus; sources: Map<string, SourceState> }): void {
    const states = [...run.sources.values()];
    if (!states.every((source) => source.status === "SUCCEEDED" || source.status === "FAILED")) return;
    run.status = states.some((source) => source.status === "FAILED") ? "COMPLETED_WITH_FAILURES" : "COMPLETED";
  }

  private requireRun(runId: string) {
    const run = this.runs.get(runId);
    if (run === undefined) throw new Error(`Queued discovery run not found: ${runId}`);
    return run;
  }

  private requireSource(run: { sources: Map<string, SourceState> }, sourceId: string): SourceState {
    const source = run.sources.get(sourceId);
    if (source === undefined) throw new Error(`Queued discovery source not found: ${sourceId}`);
    return source;
  }
}

export class PrismaQueuedDiscoveryRunRepository implements QueuedDiscoveryRunRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(runId: string, sourceIds: string[]): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`
        INSERT INTO "QueuedDiscoveryRun" ("id", "status", "sourcesTotal", "createdAt")
        VALUES (${runId}, ${sourceIds.length === 0 ? "COMPLETED" : "QUEUED"}, ${sourceIds.length}, NOW())
      `;
      for (const sourceId of sourceIds) {
        await transaction.$executeRaw`
          INSERT INTO "QueuedDiscoverySourceRun" ("runId", "sourceId", "status", "attempts", "createdAt", "updatedAt")
          VALUES (${runId}, ${sourceId}, 'QUEUED', 0, NOW(), NOW())
        `;
      }
    });
  }

  async claimAttempt(runId: string, sourceId: string, attempt: number): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.$queryRaw<Array<{ sourceId: string }>>`
        UPDATE "QueuedDiscoverySourceRun"
        SET "status" = 'RUNNING', "attempts" = ${attempt}, "updatedAt" = NOW()
        WHERE "runId" = ${runId} AND "sourceId" = ${sourceId}
          AND "status" <> 'SUCCEEDED' AND "attempts" < ${attempt}
        RETURNING "sourceId"
      `;
      if (claimed.length === 0) return false;
      await transaction.$executeRaw`
        UPDATE "QueuedDiscoveryRun" SET "status" = 'RUNNING' WHERE "id" = ${runId}
      `;
      return true;
    });
  }

  async markSucceeded(runId: string, sourceId: string, attempt: number): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.$queryRaw<Array<{ sourceId: string }>>`
        UPDATE "QueuedDiscoverySourceRun" SET "status" = 'SUCCEEDED', "lastError" = NULL, "updatedAt" = NOW()
        WHERE "runId" = ${runId} AND "sourceId" = ${sourceId}
          AND "status" = 'RUNNING' AND "attempts" = ${attempt}
        RETURNING "sourceId"
      `;
      if (updated.length > 0) await finalizePrismaRun(transaction, runId);
    });
  }

  async markAttemptFailed(
    runId: string,
    sourceId: string,
    attempt: number,
    error: string,
    terminal: boolean
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.$queryRaw<Array<{ sourceId: string }>>`
        UPDATE "QueuedDiscoverySourceRun" SET "status" = ${terminal ? "FAILED" : "QUEUED"}, "lastError" = ${error}, "updatedAt" = NOW()
        WHERE "runId" = ${runId} AND "sourceId" = ${sourceId}
          AND "status" = 'RUNNING' AND "attempts" = ${attempt}
        RETURNING "sourceId"
      `;
      if (terminal && updated.length > 0) await finalizePrismaRun(transaction, runId);
    });
  }

  async markDispatchFailed(runId: string, error: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "QueuedDiscoveryRun" SET "status" = 'DISPATCH_FAILED', "error" = ${error}, "completedAt" = NOW()
      WHERE "id" = ${runId}
    `;
  }

  async findById(runId: string): Promise<QueuedDiscoveryRunSummary | null> {
    const rows = await this.prisma.$queryRaw<Omit<QueuedDiscoveryRunSummary, "sources">[]>`
      SELECT r."id", r."status", r."sourcesTotal",
        COUNT(*) FILTER (WHERE s."status" = 'SUCCEEDED')::int AS "sourcesSucceeded",
        COUNT(*) FILTER (WHERE s."status" = 'FAILED')::int AS "sourcesFailed"
      FROM "QueuedDiscoveryRun" r
      LEFT JOIN "QueuedDiscoverySourceRun" s ON s."runId" = r."id"
      WHERE r."id" = ${runId}
      GROUP BY r."id"
    `;
    const run = rows[0];
    if (run === undefined) return null;
    const sources = await this.prisma.$queryRaw<QueuedDiscoverySourceRunSummary[]>`
      SELECT "sourceId", "status", "attempts", "lastError"
      FROM "QueuedDiscoverySourceRun"
      WHERE "runId" = ${runId}
      ORDER BY "createdAt", "sourceId"
    `;
    return { ...run, sources };
  }
}

async function finalizePrismaRun(transaction: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0], runId: string) {
  await transaction.$executeRaw`
    UPDATE "QueuedDiscoveryRun" r SET
      "status" = CASE
        WHEN EXISTS (SELECT 1 FROM "QueuedDiscoverySourceRun" s WHERE s."runId" = r."id" AND s."status" = 'FAILED')
          THEN 'COMPLETED_WITH_FAILURES'
        ELSE 'COMPLETED'
      END,
      "completedAt" = NOW()
    WHERE r."id" = ${runId}
      AND NOT EXISTS (
        SELECT 1 FROM "QueuedDiscoverySourceRun" s
        WHERE s."runId" = r."id" AND s."status" NOT IN ('SUCCEEDED', 'FAILED')
      )
  `;
}
