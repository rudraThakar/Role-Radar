import { lookup } from "node:dns/promises";
import { request as httpRequest, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

interface SafeExternalTarget {
  url: URL;
  address: ResolvedAddress;
}

export type AddressResolver = (hostname: string) => Promise<ResolvedAddress[]>;

const blockedAddresses = createBlockedAddressList();
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const maximumRedirects = 5;

export async function assertSafeExternalUrl(
  input: string | URL,
  resolveAddresses: AddressResolver = defaultAddressResolver
): Promise<URL> {
  return (await resolveSafeExternalTarget(input, resolveAddresses)).url;
}

async function resolveSafeExternalTarget(
  input: string | URL,
  resolveAddresses: AddressResolver
): Promise<SafeExternalTarget> {
  const url = new URL(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("External URLs must use HTTP or HTTPS");
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new Error("External URLs must not contain credentials");
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("External URL resolves to a private or reserved address");
  }

  const literalFamily = isIP(hostname);
  const addresses: ResolvedAddress[] = literalFamily === 0
    ? await resolveAddresses(hostname)
    : [{ address: hostname, family: literalFamily as 4 | 6 }];
  if (addresses.length === 0) throw new Error("External URL hostname did not resolve");

  for (const { address, family } of addresses) {
    if (
      (family === 6 && address.toLowerCase().startsWith("::ffff:")) ||
      blockedAddresses.check(address, family === 4 ? "ipv4" : "ipv6")
    ) {
      throw new Error("External URL resolves to a private or reserved address");
    }
  }
  return { url, address: addresses[0] as ResolvedAddress };
}

export function createSafeExternalFetch(
  fetcher?: typeof fetch,
  resolveAddresses: AddressResolver = defaultAddressResolver
): typeof fetch {
  return async (input, init = {}) => {
    let currentTarget = await resolveSafeExternalTarget(requestUrl(input), resolveAddresses);
    let currentInit: RequestInit = { ...init, redirect: "manual" };

    for (let redirects = 0; redirects <= maximumRedirects; redirects += 1) {
      const response = fetcher === undefined
        ? await fetchPinned(currentTarget, currentInit)
        : await fetcher(currentTarget.url, currentInit);
      if (!redirectStatuses.has(response.status)) return response;

      const location = response.headers.get("location");
      if (location === null) return response;
      if (redirects === maximumRedirects) {
        await response.body?.cancel();
        throw new Error(`External request exceeded ${maximumRedirects} redirects`);
      }

      await response.body?.cancel();
      currentTarget = await resolveSafeExternalTarget(new URL(location, currentTarget.url), resolveAddresses);
      currentInit = redirectInit(response.status, currentInit);
    }

    throw new Error("External request redirect handling failed");
  };
}

// Node 20+ may call lookup with `all: true` (autoSelectFamily) and then expects
// an array of addresses; answering with a bare string fails every request with
// "Invalid IP address: undefined".
export function pinnedLookup(address: ResolvedAddress): NonNullable<RequestOptions["lookup"]> {
  return (_hostname, lookupOptions, callback) => {
    if (typeof lookupOptions === "object" && lookupOptions !== null && lookupOptions.all === true) {
      (callback as unknown as (error: null, addresses: ResolvedAddress[]) => void)(null, [address]);
      return;
    }
    callback(null, address.address, address.family);
  };
}

function fetchPinned(target: SafeExternalTarget, init: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const headers = new Headers(init.headers);
    if (!headers.has("accept-encoding")) headers.set("accept-encoding", "identity");
    const options: RequestOptions = {
      method: init.method ?? "GET",
      headers: Object.fromEntries(headers.entries()),
      lookup: pinnedLookup(target.address)
    };
    if (init.signal !== undefined && init.signal !== null) options.signal = init.signal;

    const makeRequest = target.url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = makeRequest(target.url, options, (incoming) => {
      const status = incoming.statusCode ?? 500;
      const method = (init.method ?? "GET").toUpperCase();
      const hasBody = method !== "HEAD" && status !== 204 && status !== 205 && status !== 304;
      const body = hasBody ? Readable.toWeb(incoming) as unknown as BodyInit : null;
      const responseInit: ResponseInit = {
        status,
        headers: incoming.headers as HeadersInit
      };
      if (incoming.statusMessage !== undefined) responseInit.statusText = incoming.statusMessage;
      resolve(new Response(body, responseInit));
    });
    request.on("error", reject);

    const body = init.body;
    if (body === undefined || body === null) {
      request.end();
    } else if (
      typeof body === "string" ||
      body instanceof Uint8Array ||
      body instanceof ArrayBuffer ||
      ArrayBuffer.isView(body)
    ) {
      request.end(body);
    } else if (body instanceof URLSearchParams) {
      request.end(body.toString());
    } else {
      request.destroy(new Error("Unsupported external request body type"));
    }
  });
}

async function defaultAddressResolver(hostname: string): Promise<ResolvedAddress[]> {
  return lookup(hostname, { all: true, order: "verbatim" }) as Promise<ResolvedAddress[]>;
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : String(input);
}

function redirectInit(status: number, init: RequestInit): RequestInit {
  const method = (init.method ?? "GET").toUpperCase();
  if (status !== 303 && !((status === 301 || status === 302) && method === "POST")) {
    return { ...init, redirect: "manual" };
  }

  const headers = new Headers(init.headers);
  headers.delete("content-length");
  headers.delete("content-type");
  const { body: _body, ...withoutBody } = init;
  return { ...withoutBody, method: "GET", headers, redirect: "manual" };
}

function createBlockedAddressList(): BlockList {
  const list = new BlockList();
  const ipv4Subnets: Array<[string, number]> = [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
    ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
    ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
    ["224.0.0.0", 4], ["240.0.0.0", 4]
  ];
  for (const [address, prefix] of ipv4Subnets) list.addSubnet(address, prefix, "ipv4");

  const ipv6Subnets: Array<[string, number]> = [
    ["::", 128], ["::1", 128], ["64:ff9b:1::", 48],
    ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]
  ];
  for (const [address, prefix] of ipv6Subnets) list.addSubnet(address, prefix, "ipv6");
  return list;
}
