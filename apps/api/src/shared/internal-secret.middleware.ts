import { timingSafeEqual } from "node:crypto";

import type { RequestHandler } from "express";

import { HttpError } from "./http-error.js";

export function createInternalSecretMiddleware(secret: string | undefined): RequestHandler {
  return (request, _response, next) => {
    if (secret === undefined || secret.length === 0) {
      throw new HttpError(503, "Internal API authorization is not configured");
    }

    const supplied = request.header("x-cron-secret");
    if (supplied === undefined || !safeEqual(supplied, secret)) {
      throw new HttpError(401, "Valid internal secret is required");
    }
    next();
  };
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}
