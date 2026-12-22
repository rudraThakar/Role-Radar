import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assertSafeExternalUrl, createSafeExternalFetch } from "./safe-external-fetch.js";

describe("safe external fetch", () => {
  it("rejects unsafe schemes, credentials, and private network targets", async () => {
    const publicResolver = async () => [{ address: "93.184.216.34", family: 4 as const }];
    const privateResolver = async () => [{ address: "169.254.169.254", family: 4 as const }];

    await assert.rejects(assertSafeExternalUrl("file:///etc/passwd", publicResolver), /HTTP or HTTPS/);
    await assert.rejects(assertSafeExternalUrl("https://user:password@example.com/jobs", publicResolver), /credentials/);
    await assert.rejects(assertSafeExternalUrl("http://metadata.example/jobs", privateResolver), /private or reserved/);
    await assert.rejects(assertSafeExternalUrl("http://127.0.0.1/jobs", publicResolver), /private or reserved/);
  });

  it("revalidates redirect destinations before following them", async () => {
    let requests = 0;
    const guardedFetch = createSafeExternalFetch(
      async () => {
        requests += 1;
        return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } });
      },
      async () => [{ address: "93.184.216.34", family: 4 as const }]
    );

    await assert.rejects(guardedFetch("https://example.com/jobs"), /private or reserved/);
    assert.equal(requests, 1);
  });
});
