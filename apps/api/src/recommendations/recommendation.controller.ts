import type { Request, Response } from "express";

import { requireAuthUser } from "../auth/auth.middleware.js";
import { HttpError } from "../shared/http-error.js";
import type { FeedOptions, RecommendationService } from "./recommendation.service.js";

export class RecommendationController {
  constructor(private readonly recommendationService: RecommendationService) {}

  async listRecommendations(request: Request, response: Response): Promise<void> {
    const user = requireAuthUser(request);
    const profileId = requiredProfileId(request);
    const result = await this.recommendationService.listRecommendations(user.id, profileId, feedOptions(request));
    response.status(200).json(result);
  }

  async listCombined(request: Request, response: Response): Promise<void> {
    const user = requireAuthUser(request);
    response.status(200).json(await this.recommendationService.listCombined(user.id, feedOptions(request)));
  }
}

function feedOptions(request: Request): FeedOptions {
  const offset = queryInt(request.query.offset);
  const limit = queryInt(request.query.limit);
  return {
    ...(offset === undefined ? {} : { offset }),
    ...(limit === undefined ? {} : { limit }),
    favoritesOnly: request.query.favorites === "true",
    filters: {
      q: queryText(request.query.q),
      location: queryText(request.query.location),
      domain: queryText(request.query.domain),
      seniority: queryText(request.query.seniority),
      workMode: queryText(request.query.workMode),
      companyType: queryText(request.query.companyType)
    }
  };
}

function requiredProfileId(request: Request): string {
  const profileId = request.params.profileId;
  if (profileId === undefined || profileId.trim().length === 0) {
    throw new HttpError(400, "profileId route parameter is required");
  }

  return profileId;
}


function queryInt(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function queryText(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 80 ? value : undefined;
}
