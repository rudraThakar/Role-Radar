import { HttpError } from "../shared/http-error.js";

export interface CreateCompanyWatchInput {
  companyName: string;
  careersUrl: string;
  roles?: string[];
  websiteUrl?: string;
  checkCadenceDays: number;
}

/** What a user submits: the careers link is optional for companies already in the catalog. */
export interface CompanyWatchRequest extends Omit<CreateCompanyWatchInput, "careersUrl"> {
  careersUrl?: string;
  applyToAllProfiles?: boolean;
}

export interface BulkCreateCompanyWatchesInput {
  watches: CompanyWatchRequest[];
}

export function parseCreateCompanyWatchInput(body: unknown): CompanyWatchRequest {
  if (!isRecord(body)) {
    throw new HttpError(400, "Request body must be an object");
  }

  const input: CompanyWatchRequest = {
    companyName: requiredString(body.companyName, "companyName"),
    checkCadenceDays:
      body.checkCadenceDays === undefined ? 1 : requiredIntegerInRange(body.checkCadenceDays, "checkCadenceDays", 1, 30)
  };

  if (typeof body.careersUrl === "string" ? body.careersUrl.trim().length > 0 : body.careersUrl !== undefined) {
    input.careersUrl = requiredUrl(withScheme(body.careersUrl), "careersUrl");
  }
  if (body.roles !== undefined) input.roles = roleList(body.roles);
  if (body.applyToAllProfiles === true) input.applyToAllProfiles = true;
  if (body.websiteUrl !== undefined) {
    input.websiteUrl = requiredUrl(body.websiteUrl, "websiteUrl");
  }

  return input;
}

export function parseBulkCreateCompanyWatchesInput(body: unknown): BulkCreateCompanyWatchesInput {
  if (!isRecord(body)) {
    throw new HttpError(400, "Request body must be an object");
  }

  if (!Array.isArray(body.watches) || body.watches.length === 0) {
    throw new HttpError(400, "watches must be a non-empty array");
  }

  if (body.watches.length > 250) {
    throw new HttpError(400, "A maximum of 250 watches can be imported at once");
  }

  return {
    watches: body.watches.map(parseCreateCompanyWatchInput)
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** People paste "careers.example.com"; browsers accept that, so we do too. */
function withScheme(value: unknown): unknown {
  return typeof value === "string" && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|\?|$)/i.test(value.trim()) ? `https://${value.trim()}` : value;
}

function roleList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 20 || !value.every((role) => typeof role === "string" && role.length <= 100)) {
    throw new HttpError(400, "roles must be a list of up to 20 role names");
  }
  return [...new Set((value as string[]).map((role) => role.trim()).filter((role) => role.length > 0))];
}

function requiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpError(400, `${fieldName} must be a non-empty string`);
  }

  return value.trim();
}

function requiredUrl(value: unknown, fieldName: string): string {
  const url = requiredString(value, fieldName);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("unsafe protocol");
    if (parsed.username.length > 0 || parsed.password.length > 0) throw new Error("embedded credentials");
  } catch {
    throw new HttpError(400, `${fieldName} must be a valid HTTP or HTTPS URL without credentials`);
  }

  return url;
}

function requiredIntegerInRange(value: unknown, fieldName: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${fieldName} must be an integer between ${min} and ${max}`);
  }

  return value;
}
