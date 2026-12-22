import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Request, Response } from "express";

import type { ProfileDiscoveryService } from "./profile-discovery.service.js";
import { ProfileDiscoveryController } from "./profile-discovery.controller.js";

describe("profile discovery controller", () => {
  it("isolates active runs and status polling by user", async () => {
    let releaseFirstRun: (() => void) | undefined;
    const firstRunBlocked = new Promise<void>((resolve) => {
      releaseFirstRun = resolve;
    });
    let calls = 0;
    const service = {
      async discoverForProfile() {
        calls += 1;
        if (calls === 1) await firstRunBlocked;
        return { sourcesScanned: 0, fetched: 0, normalized: 0, created: 0, updated: 0, failed: 0, jobs: [] };
      }
    } as unknown as ProfileDiscoveryService;
    const controller = new ProfileDiscoveryController(service);

    const first = responseRecorder();
    await controller.start(authenticatedRequest("user-1", "profile-1"), first.response);
    const firstRunId = (first.body as { data: { runId: string } }).data.runId;

    const second = responseRecorder();
    await controller.start(authenticatedRequest("user-2", "profile-2"), second.response);
    const secondRunId = (second.body as { data: { runId: string } }).data.runId;

    assert.notEqual(secondRunId, firstRunId);
    await assert.rejects(
      controller.status(authenticatedRequest("user-2", "profile-2", firstRunId), responseRecorder().response),
      /Discovery run not found/
    );

    releaseFirstRun?.();
  });
});

function authenticatedRequest(userId: string, profileId: string, runId?: string): Request {
  return {
    auth: { user: { id: userId, email: `${userId}@example.com` } },
    params: { profileId, ...(runId === undefined ? {} : { runId }) }
  } as unknown as Request;
}

function responseRecorder(): { response: Response; body: unknown } {
  const recorder: { response: Response; body: unknown; statusCode: number } = {
    response: undefined as unknown as Response,
    body: undefined,
    statusCode: 200
  };
  recorder.response = {
    status(code: number) {
      recorder.statusCode = code;
      return this;
    },
    json(body: unknown) {
      recorder.body = body;
      return this;
    }
  } as unknown as Response;
  return recorder;
}
