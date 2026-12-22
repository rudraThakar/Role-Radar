import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { describe, it } from "node:test";

import { assertSafeExternalUrl, createSafeExternalFetch, pinnedLookup } from "./safe-external-fetch.js";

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

  it("pins the connection address in the form Node's request expects", async () => {
    const server = createServer((_request, response) => response.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    try {
      const body = await new Promise<string>((resolve, reject) => {
        const outgoing = request(
          { host: "jobs.example.test", port, lookup: pinnedLookup({ address: "127.0.0.1", family: 4 }) },
          (incoming) => {
            let text = "";
            incoming.on("data", (chunk: Buffer) => (text += chunk.toString()));
            incoming.on("end", () => resolve(text));
          }
        );
        outgoing.on("error", reject);
        outgoing.end();
      });
      assert.equal(body, "ok");
    } finally {
      server.close();
    }
  });
});
