export const sourceScanJobName = "scan";

export interface SourceScanJobData {
  runId: string;
  sourceId: string;
}

export interface SourceScanResult extends SourceScanJobData {
  fetched: number;
  normalized: number;
  created: number;
  updated: number;
  failedPostings: number;
  skippedDuplicate?: boolean;
}

interface SourceScanJob {
  name: string;
  data: SourceScanJobData;
  attemptsStarted?: number;
  opts?: { attempts?: number };
}

export interface SourceScanner {
  discoverSourceById(sourceId: string): Promise<Omit<SourceScanResult, "runId">>;
}

interface SourceScanRunTracker {
  claimAttempt(runId: string, sourceId: string, attempt: number): Promise<boolean>;
  markSucceeded(runId: string, sourceId: string, attempt: number): Promise<void>;
  markAttemptFailed(runId: string, sourceId: string, attempt: number, error: string, terminal: boolean): Promise<void>;
}

export function createSourceScanProcessor(scanner: SourceScanner, tracker?: SourceScanRunTracker) {
  return async (job: SourceScanJob): Promise<SourceScanResult> => {
    if (job.name !== sourceScanJobName) {
      throw new Error(`Unsupported source scan job: ${job.name}`);
    }

    const attempt = job.attemptsStarted ?? 1;
    if (tracker !== undefined && !(await tracker.claimAttempt(job.data.runId, job.data.sourceId, attempt))) {
      return duplicateResult(job.data);
    }

    try {
      const result = await scanner.discoverSourceById(job.data.sourceId);
      await tracker?.markSucceeded(job.data.runId, job.data.sourceId, attempt);
      return { runId: job.data.runId, ...result };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown source scan error";
      const terminal = attempt >= (job.opts?.attempts ?? 1);
      await tracker?.markAttemptFailed(job.data.runId, job.data.sourceId, attempt, message, terminal);
      throw error;
    }
  };
}

function duplicateResult(data: SourceScanJobData): SourceScanResult {
  return {
    ...data,
    fetched: 0,
    normalized: 0,
    created: 0,
    updated: 0,
    failedPostings: 0,
    skippedDuplicate: true
  };
}
