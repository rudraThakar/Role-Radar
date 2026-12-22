import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { NextFunction, Request, Response } from "express";

import { createRateLimiter } from "./rate-limit.js";

describe("rate limiter", () => {
  it("rejects requests above the per-key limit and resets after the window", () => {
    let now = 1_000;
    const limiter = createRateLimiter({ maximumRequests: 2, windowMs: 1_000, now: () => now });

    assert.equal(invoke(limiter, "203.0.113.10"), 200);
    assert.equal(invoke(limiter, "203.0.113.10"), 200);
    assert.equal(invoke(limiter, "203.0.113.10"), 429);
    assert.equal(invoke(limiter, "203.0.113.11"), 200);

    now = 2_001;
    assert.equal(invoke(limiter, "203.0.113.10"), 200);
  });
});

function invoke(limiter: ReturnType<typeof createRateLimiter>, ip: string): number {
  let statusCode = 200;
  let nextCalled = false;
  const request = { ip } as Request;
  const response = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json() {
      return this;
    }
  } as unknown as Response;
  limiter(request, response, (() => { nextCalled = true; }) as NextFunction);
  if (statusCode === 200) assert.equal(nextCalled, true);
  return statusCode;
}
