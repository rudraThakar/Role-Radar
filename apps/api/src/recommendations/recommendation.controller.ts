import type { Request, Response } from "express";

import { requireAuthUser } from "../auth/auth.middleware.js";
import { HttpError } from "../shared/http-error.js";
import type { RecommendationService } from "./recommendation.service.js";

export class RecommendationController {
  constructor(private readonly recommendationService: RecommendationService) {}

  async listRecommendations(request: Request, response: Response): Promise<void> {
    const user = requireAuthUser(request);
    const profileId = requiredProfileId(request);
    const offset = queryInt(request.query.offset);
    const limit = queryInt(request.query.limit);
    const result = await this.recommendationService.listRecommendations(user.id, profileId, {
      ...(offset === undefined ? {} : { offset }),
      ...(limit === undefined ? {} : { limit }),
      filters: {
        location: queryText(request.query.location),
        domain: queryText(request.query.domain),
        seniority: queryText(request.query.seniority),
        workMode: queryText(request.query.workMode),
        companyType: queryText(request.query.companyType)
      }
    });
    response.status(200).json(result);
  }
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
