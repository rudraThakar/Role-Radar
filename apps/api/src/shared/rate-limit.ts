import type { RequestHandler } from "express";

interface RateLimiterOptions {
  maximumRequests: number;
  windowMs: number;
  now?: () => number;
}

interface RateLimitWindow {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const windows = new Map<string, RateLimitWindow>();
  const now = options.now ?? Date.now;
  let requestsSinceCleanup = 0;

  return (request, response, next) => {
    const currentTime = now();
    const key = request.ip ?? request.socket.remoteAddress ?? "unknown";
    const previous = windows.get(key);
    const window = previous === undefined || previous.resetAt <= currentTime
      ? { count: 0, resetAt: currentTime + options.windowMs }
      : previous;
    window.count += 1;
    windows.set(key, window);

    const remaining = Math.max(0, options.maximumRequests - window.count);
    const resetSeconds = Math.max(1, Math.ceil((window.resetAt - currentTime) / 1_000));
    response.setHeader("RateLimit-Limit", String(options.maximumRequests));
    response.setHeader("RateLimit-Remaining", String(remaining));
    response.setHeader("RateLimit-Reset", String(resetSeconds));

    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 1_000) {
      requestsSinceCleanup = 0;
      for (const [candidateKey, candidate] of windows) {
        if (candidate.resetAt <= currentTime) windows.delete(candidateKey);
      }
    }

    if (window.count > options.maximumRequests) {
      response.setHeader("Retry-After", String(resetSeconds));
      response.status(429).json({ error: "Too many requests; try again later" });
      return;
    }
    next();
  };
}
