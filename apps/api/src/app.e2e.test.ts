import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import { InMemoryRefreshSessionRepository } from "./auth/refresh-session.repository.js";
import { InMemoryUserRepository } from "./auth/user.repository.js";
import { InMemoryCompanyWatchRepository } from "./company-watches/company-watch.repository.js";
import { InMemoryDiscoverySourceRepository } from "./discovery/discovery-source.repository.js";
import { QueuedDiscoveryService } from "./discovery/queued-discovery.service.js";
import { InMemoryQueuedDiscoveryRunRepository } from "./discovery/queued-discovery-run.repository.js";
import { InMemoryJobStateRepository } from "./job-states/job-state.repository.js";
import { InMemoryJobRepository } from "./jobs/job.repository.js";
import { InMemoryNotificationRepository } from "./notifications/notification.repository.js";
import { InMemoryProfileRepository } from "./profiles/profile.repository.js";
import { InMemoryResumeRepository } from "./resumes/resume.repository.js";
import type { ResumeFileStorage } from "./resumes/resume-file-storage.js";
import type { CareerPageFetcher } from "./watch-checker/career-page-fetcher.js";
import { createApp } from "./app.js";

const storedResumeKeys: string[] = [];
const resumeFileStorage: ResumeFileStorage = {
  async upload(input) {
    const key = `test://resumes/${input.userId}/${input.profileId}/${input.originalFilename}`;
    storedResumeKeys.push(key);
    return key;
  }
};
const careerPageFetcher: CareerPageFetcher = {
  async fetchJobs() {
    return [
      {
        companyName: "Acme India",
        title: "Junior Backend Engineer",
        description:
          "Entry-level backend software engineer role using Node.js, TypeScript and PostgreSQL. Fresh graduates may apply.",
        sourceUrl: "https://careers.acme.example/jobs/backend-engineer-india",
        applyUrl: "https://careers.acme.example/jobs/backend-engineer-india",
        locations: ["Bengaluru, India"],
        skills: ["Node.js", "TypeScript", "PostgreSQL"]
      }
    ];
  }
};
const discoverySource = {
  id: "acme-test",
  companyName: "Acme India",
  careersUrl: "https://careers.acme.example/jobs",
  provider: "HTML" as const,
  domains: ["SOFTWARE" as const],
  locations: ["Bengaluru"],
  roleKeywords: ["backend"]
};
const discoverySourceRepository = new InMemoryDiscoverySourceRepository([discoverySource]);
const queuedJobs: unknown[] = [];
const queuedDiscoveryService = new QueuedDiscoveryService(
  new InMemoryDiscoverySourceRepository([discoverySource]),
  {
    async addBulk(jobs) {
      queuedJobs.push(...jobs);
      return jobs.map((_, index) => ({ id: `queued-job-${index}` }));
    },
    async getJobCounts() {
      return { waiting: queuedJobs.length, active: 0, delayed: 0, failed: 0, completed: 0 };
    }
  },
  new InMemoryQueuedDiscoveryRunRepository(),
  [],
  () => "queued-run-e2e"
);

const app = createApp({
  careerPageFetcher,
  cronSecret: "e2e-cron-secret",
  discoverySourceRepository,
  companyWatchRepository: new InMemoryCompanyWatchRepository(),
  jobRepository: new InMemoryJobRepository(),
  jobStateRepository: new InMemoryJobStateRepository(),
  jwtSecret: "e2e-test-secret-that-is-at-least-32-characters",
  notificationRepository: new InMemoryNotificationRepository(),
  profileRepository: new InMemoryProfileRepository(),
  queuedDiscoveryService,
  readinessCheck: async () => undefined,
  redisReadinessCheck: async () => undefined,
  refreshSessionRepository: new InMemoryRefreshSessionRepository(),
  resumeFileStorage,
  resumeRepository: new InMemoryResumeRepository(),
  userRepository: new InMemoryUserRepository()
});

let baseUrl = "";
let server: ReturnType<typeof app.listen>;

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
});

test("core user journey works through the HTTP API", async () => {
  const readiness = await request<{ status: string; database: string; redis: string }>("/ready");
  assert.equal(readiness.status, 200);
  assert.equal(readiness.body.database, "reachable");
  assert.equal(readiness.body.redis, "reachable");

  const registration = await request<AuthResult>("/api/v1/auth/register", {
    method: "POST",
    body: {
      email: "journey@example.com",
      password: "correct-horse-battery-staple",
      name: "Journey User"
    }
  });
  assert.equal(registration.status, 201);
  assert.equal(registration.body.data.user.email, "journey@example.com");
  assert.equal("refreshToken" in registration.body.data, false);
  assert.ok(registration.body.data.csrfToken.length > 20);
  const refreshCookie = registration.headers.get("set-cookie");
  assert.match(refreshCookie ?? "", /roleradar\.refresh=/);
  assert.match(refreshCookie ?? "", /HttpOnly/i);
  const accessToken = registration.body.data.accessToken;

  const refreshWithoutCsrf = await request<{ error: string }>("/api/v1/auth/refresh", {
    method: "POST",
    headers: { cookie: refreshCookie ?? "" }
  });
  assert.equal(refreshWithoutCsrf.status, 403);

  const refreshed = await request<AuthResult>("/api/v1/auth/refresh", {
    method: "POST",
    headers: {
      cookie: refreshCookie ?? "",
      "x-csrf-token": registration.body.data.csrfToken
    }
  });
  assert.equal(refreshed.status, 200);
  assert.equal("refreshToken" in refreshed.body.data, false);

  const publicCatalogWrite = await request<{ error: string }>("/api/v1/jobs", {
    method: "POST",
    accessToken,
    body: {}
  });
  assert.equal(publicCatalogWrite.status, 401);

  const internalCatalogWrite = await request<{ error: string }>("/api/v1/jobs", {
    method: "POST",
    accessToken,
    headers: { "x-cron-secret": "e2e-cron-secret" },
    body: {}
  });
  assert.equal(internalCatalogWrite.status, 400);

  const profileResponse = await request<{ data: { id: string; domain: string } }>("/api/v1/profiles", {
    method: "POST",
    accessToken,
    body: {
      name: "Backend SDE",
      domain: "SOFTWARE",
      graduationYear: 2027,
      experienceMonths: 0,
      preferredRoles: ["Backend Engineer"],
      preferredLocations: ["Bengaluru"],
      preferredWorkModes: ["ONSITE", "HYBRID"],
      citizenshipCountry: "India",
      includeInternationalRoles: false,
      targetCompanies: [],
      excludedCompanies: [],
      includedKeywords: [],
      excludedKeywords: [],
      skills: ["Node.js", "TypeScript", "PostgreSQL"],
      seeksEmploymentTypes: ["FULL_TIME"]
    }
  });
  assert.equal(profileResponse.status, 201);
  assert.equal(profileResponse.body.data.domain, "SOFTWARE");
  const profileId = profileResponse.body.data.id;

  const form = new FormData();
  form.set("resume", new Blob(["%PDF-1.4\n% RoleRadar E2E resume"], { type: "application/pdf" }), "resume.pdf");
  const resumeResponse = await fetch(`${baseUrl}/api/v1/profiles/${profileId}/resumes`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
    body: form
  });
  const resumeBody = (await resumeResponse.json()) as { data: { isActive: boolean; originalFilename: string } };
  assert.equal(resumeResponse.status, 201);
  assert.equal(resumeBody.data.originalFilename, "resume.pdf");
  assert.equal(resumeBody.data.isActive, true);
  assert.equal(storedResumeKeys.length, 1);

  const discovery = await request<{ data: { created: number; jobs: Array<{ id: string }> } }>(
    `/api/v1/profiles/${profileId}/discovery/check-now`,
    { method: "POST", accessToken }
  );
  assert.equal(discovery.status, 200);
  assert.equal(discovery.body.data.created, 1);
  assert.equal(discovery.body.data.jobs.length > 0, true);

  const recommendations = await request<{
    data: Array<{ eligibility: string; job: { id: string; title: string; locations: string[] } }>;
  }>(`/api/v1/profiles/${profileId}/recommendations`, { accessToken });
  assert.equal(recommendations.status, 200);
  assert.equal(recommendations.body.data.length, 1);
  assert.equal(recommendations.body.data[0]?.eligibility, "ELIGIBLE");
  assert.match(recommendations.body.data[0]?.job.title ?? "", /Backend Engineer/);
  assert.deepEqual(recommendations.body.data[0]?.job.locations, ["Bengaluru, India"]);
  const jobId = recommendations.body.data[0]?.job.id;
  assert.ok(jobId);

  const saved = await request<{ data: { state: string } }>(`/api/v1/profiles/${profileId}/jobs/${jobId}/save`, {
    method: "POST",
    accessToken
  });
  assert.equal(saved.body.data.state, "SAVED");

  const applied = await request<{ data: { state: string } }>(
    `/api/v1/profiles/${profileId}/jobs/${jobId}/application`,
    {
      method: "PATCH",
      accessToken,
      body: { applicationStage: "INTERVIEWING", applicationNotes: "Technical screen scheduled" }
    }
  );
  assert.equal(applied.body.data.state, "APPLIED");

  const applicationList = await request<{ data: Array<{ applicationStage: string; applicationNotes: string }> }>(
    `/api/v1/profiles/${profileId}/jobs/states?state=APPLIED`,
    { accessToken }
  );
  assert.equal(applicationList.body.data.length, 1);
  assert.equal(applicationList.body.data[0]?.applicationStage, "INTERVIEWING");
  assert.equal(applicationList.body.data[0]?.applicationNotes, "Technical screen scheduled");

  const scheduledRun = await request<{ data: { runId: string; status: string } }>(
    "/api/v1/internal/schedules/discovery",
    {
      method: "POST",
      headers: { "x-cron-secret": "e2e-cron-secret" }
    }
  );
  assert.equal(scheduledRun.status, 202);
  assert.equal(scheduledRun.body.data.status, "RUNNING");

  const completedRun = await waitForScheduledRun(scheduledRun.body.data.runId);
  assert.equal(completedRun.status, "COMPLETED");
  assert.equal(completedRun.summary?.profilesChecked, 1);

  const unauthorizedTick = await request<{ error: string }>("/api/v1/internal/schedules/discovery/tick", {
    method: "POST"
  });
  assert.equal(unauthorizedTick.status, 401);
  const tickRun = await request<{ data: { runId: string; mode: string; status: string } }>(
    "/api/v1/internal/schedules/discovery/tick",
    { method: "POST", headers: { "x-cron-secret": "e2e-cron-secret" } }
  );
  assert.equal(tickRun.status, 202);
  assert.equal(tickRun.body.data.mode, "TICK");
  const completedTick = await waitForScheduledRun(tickRun.body.data.runId);
  assert.equal(completedTick.status, "COMPLETED");

  const queuedRun = await request<{ data: { runId: string; sourcesQueued: number } }>(
    "/api/v1/internal/schedules/discovery/queue",
    {
      method: "POST",
      headers: { "x-cron-secret": "e2e-cron-secret" }
    }
  );
  assert.equal(queuedRun.status, 202);
  assert.deepEqual(queuedRun.body.data, { runId: "queued-run-e2e", sourcesQueued: 1 });
  assert.equal(queuedJobs.length, 1);

  const queuedStatus = await request<{
    data: {
      id: string;
      status: string;
      sourcesTotal: number;
      sourcesSucceeded: number;
      sourcesFailed: number;
      sources: Array<{ sourceId: string; status: string; attempts: number; lastError: string | null }>;
    };
  }>(`/api/v1/internal/schedules/discovery/queue/${queuedRun.body.data.runId}`, {
    headers: { "x-cron-secret": "e2e-cron-secret" }
  });
  assert.equal(queuedStatus.status, 200);
  assert.deepEqual(queuedStatus.body.data, {
    id: "queued-run-e2e",
    status: "QUEUED",
    sourcesTotal: 1,
    sourcesSucceeded: 0,
    sourcesFailed: 0,
    sources: [
      { sourceId: "acme-test", status: "QUEUED", attempts: 0, lastError: null }
    ]
  });

  const replayWithoutFailures = await request<{ error: string }>(
    `/api/v1/internal/schedules/discovery/queue/${queuedRun.body.data.runId}/retry-failed`,
    {
      method: "POST",
      headers: { "x-cron-secret": "e2e-cron-secret" }
    }
  );
  assert.equal(replayWithoutFailures.status, 409);
  assert.match(replayWithoutFailures.body.error, /has no failed sources/);

  const unauthorizedMetrics = await request<{ error: string }>(
    "/api/v1/internal/schedules/discovery/queue/metrics"
  );
  assert.equal(unauthorizedMetrics.status, 401);

  const queueMetrics = await request<{
    data: { waiting: number; active: number; delayed: number; failed: number; completed: number };
  }>("/api/v1/internal/schedules/discovery/queue/metrics", {
    headers: { "x-cron-secret": "e2e-cron-secret" }
  });
  assert.equal(queueMetrics.status, 200);
  assert.deepEqual(queueMetrics.body.data, {
    waiting: 1,
    active: 0,
    delayed: 0,
    failed: 0,
    completed: 0
  });
});

interface AuthResult {
  data: {
    user: { id: string; email: string };
    accessToken: string;
    csrfToken: string;
  };
}

async function request<TBody>(
  path: string,
  options: { method?: string; accessToken?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; body: TBody; headers: Headers }> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.accessToken !== undefined) headers.set("authorization", `Bearer ${options.accessToken}`);

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const body = (await response.json()) as TBody;
  return { status: response.status, body, headers: response.headers };
}

async function waitForScheduledRun(
  runId: string
): Promise<{ status: string; summary?: { profilesChecked: number } }> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await request<{
      data: { status: string; summary?: { profilesChecked: number } };
    }>(`/api/v1/internal/schedules/discovery/${runId}`, {
      headers: { "x-cron-secret": "e2e-cron-secret" }
    });
    if (response.body.data.status !== "RUNNING") return response.body.data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Scheduled discovery did not complete during the test");
}
