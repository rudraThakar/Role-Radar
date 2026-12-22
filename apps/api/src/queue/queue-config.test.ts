import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readQueueConfig } from "./queue-config.js";

describe("queue config", () => {
  it("requires a Redis URL", () => {
    assert.throws(() => readQueueConfig({}), /REDIS_URL environment variable is required/);
  });

  it("uses conservative concurrency and bounds configured values", () => {
    assert.equal(readQueueConfig({ REDIS_URL: "redis://localhost:6379" }).workerConcurrency, 2);
    assert.equal(
      readQueueConfig({ REDIS_URL: "redis://localhost:6379", SOURCE_SCAN_CONCURRENCY: "8" }).workerConcurrency,
      8
    );
    assert.throws(
      () => readQueueConfig({ REDIS_URL: "redis://localhost:6379", SOURCE_SCAN_CONCURRENCY: "100" }),
      /SOURCE_SCAN_CONCURRENCY must be an integer between 1 and 20/
    );
  });

  it("uses conservative rate limits and validates configured values", () => {
    const defaults = readQueueConfig({ REDIS_URL: "redis://localhost:6379" });
    assert.deepEqual(defaults.rateLimit, { max: 5, durationMs: 1_000 });

    const configured = readQueueConfig({
      REDIS_URL: "redis://localhost:6379",
      SOURCE_SCAN_RATE_LIMIT_MAX: "12",
      SOURCE_SCAN_RATE_LIMIT_DURATION_MS: "5000"
    });
    assert.deepEqual(configured.rateLimit, { max: 12, durationMs: 5_000 });

    assert.throws(
      () => readQueueConfig({ REDIS_URL: "redis://localhost:6379", SOURCE_SCAN_RATE_LIMIT_MAX: "0" }),
      /SOURCE_SCAN_RATE_LIMIT_MAX must be an integer between 1 and 100/
    );
    assert.throws(
      () => readQueueConfig({ REDIS_URL: "redis://localhost:6379", SOURCE_SCAN_RATE_LIMIT_DURATION_MS: "50" }),
      /SOURCE_SCAN_RATE_LIMIT_DURATION_MS must be an integer between 100 and 60000/
    );
  });
});
