import { Router } from "express";

import { asyncHandler } from "../shared/async-handler.js";
import { createRateLimiter } from "../shared/rate-limit.js";
import type { PublicBoardService } from "./public-board.service.js";

// Unauthenticated, read-only job board: browse by niche without an account.
export function createPublicBoardRouter(service: PublicBoardService): Router {
  const router = Router();
  router.use(createRateLimiter({ maximumRequests: 120, windowMs: 60_000 }));

  router.get(
    "/niches",
    asyncHandler(async (_request, response) => {
      response.set("Cache-Control", "public, max-age=300").status(200).json({ data: await service.listNiches() });
    })
  );

  router.get(
    "/jobs",
    asyncHandler(async (request, response) => {
      const { niche, q, workMode, country, offset, limit } = request.query;
      const result = await service.searchJobs({
        niche: str(niche),
        q: str(q),
        workMode: str(workMode),
        country: str(country),
        offset: int(offset),
        limit: int(limit)
      });
      response.set("Cache-Control", "public, max-age=60").status(200).json(result);
    })
  );

  return router;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function int(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}
