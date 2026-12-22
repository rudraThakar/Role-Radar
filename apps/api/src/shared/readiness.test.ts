import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkApplicationReadiness } from "./readiness.js";

describe("application readiness", () => {
  it("reports configured dependencies as reachable", async () => {
    const result = await checkApplicationReadiness(async () => undefined, async () => undefined);

    assert.deepEqual(result, {
      ready: true,
      components: { database: "reachable", redis: "reachable" }
    });
  });

  it("fails readiness when Redis is configured but unreachable", async () => {
    const result = await checkApplicationReadiness(
      async () => undefined,
      async () => { throw new Error("connection refused"); }
    );

    assert.deepEqual(result, {
      ready: false,
      components: { database: "reachable", redis: "unreachable" }
    });
  });

  it("does not require Redis when queueing is not configured", async () => {
    const result = await checkApplicationReadiness(async () => undefined);

    assert.deepEqual(result, {
      ready: true,
      components: { database: "reachable", redis: "not_configured" }
    });
  });
});
