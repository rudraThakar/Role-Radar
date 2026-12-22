export interface QueueConfig {
  redisUrl: string;
  workerConcurrency: number;
  rateLimit: { max: number; durationMs: number };
}

export function readQueueConfig(environment: NodeJS.ProcessEnv): QueueConfig {
  const redisUrl = environment.REDIS_URL?.trim();
  if (redisUrl === undefined || redisUrl.length === 0) {
    throw new Error("REDIS_URL environment variable is required");
  }

  const concurrencyText = environment.SOURCE_SCAN_CONCURRENCY ?? "2";
  const workerConcurrency = Number(concurrencyText);
  if (!Number.isInteger(workerConcurrency) || workerConcurrency < 1 || workerConcurrency > 20) {
    throw new Error("SOURCE_SCAN_CONCURRENCY must be an integer between 1 and 20");
  }

  const rateLimitMax = readBoundedInteger(environment, "SOURCE_SCAN_RATE_LIMIT_MAX", 5, 1, 100);
  const rateLimitDurationMs = readBoundedInteger(
    environment,
    "SOURCE_SCAN_RATE_LIMIT_DURATION_MS",
    1_000,
    100,
    60_000
  );

  return { redisUrl, workerConcurrency, rateLimit: { max: rateLimitMax, durationMs: rateLimitDurationMs } };
}

function readBoundedInteger(
  environment: NodeJS.ProcessEnv,
  name: string,
  defaultValue: number,
  minimum: number,
  maximum: number
): number {
  const value = Number(environment[name] ?? defaultValue);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}
