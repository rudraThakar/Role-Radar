import { companyKey } from "@roleradar/domain";

import type { DiscoverySourceRepository, DiscoverySourceWithState } from "../discovery/discovery-source.repository.js";
import { defaultDiscoverySources, type DiscoverySource } from "../discovery/source-registry.js";

export interface CatalogCompany {
  companyName: string;
  careersUrl: string;
  /** UNREACHABLE: we know the company, but its careers site has been failing. */
  status: "TRACKED" | "UNREACHABLE";
  lastCheckedAt?: Date;
}

const cacheTtlMs = 5 * 60_000;
const failuresBeforeUnreachable = 3;

/** Companies RoleRadar already scans for everyone, so users can follow them by name. */
export class CompanyCatalog {
  private cache: { expiresAt: number; companies: Map<string, CatalogCompany> } | undefined;

  constructor(
    private readonly sourceRepository: DiscoverySourceRepository,
    private readonly bootstrapSources: DiscoverySource[] = defaultDiscoverySources
  ) {}

  async search(query: string, limit = 20): Promise<CatalogCompany[]> {
    const wanted = companyKey(query);
    const companies = [...(await this.load()).entries()];
    const rank = (key: string): number => (key === wanted ? 0 : key.startsWith(wanted) ? 1 : ` ${key}`.includes(` ${wanted}`) ? 2 : 3);
    return companies
      .filter(([key]) => wanted.length === 0 || rank(key) < 3)
      .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
      .slice(0, limit)
      .map(([, company]) => company);
  }

  async resolve(companyName: string): Promise<CatalogCompany | undefined> {
    return (await this.load()).get(companyKey(companyName));
  }

  private async load(): Promise<Map<string, CatalogCompany>> {
    if (this.cache !== undefined && this.cache.expiresAt > Date.now()) return this.cache.companies;
    const stored = await this.sourceRepository.findActiveWithState();
    const storedIds = new Set(stored.map((source) => source.id));
    const all: DiscoverySourceWithState[] = [
      ...stored,
      ...this.bootstrapSources.filter((source) => !storedIds.has(source.id)).map((source) => ({ ...source, lastCheckedAt: null }))
    ];

    const companies = new Map<string, CatalogCompany>();
    for (const source of all) {
      // An Adzuna source is a search query across employers, not one company.
      if (source.provider === "ADZUNA") continue;
      const key = companyKey(source.companyName);
      const company: CatalogCompany = {
        companyName: source.companyName,
        careersUrl: source.careersUrl,
        status: (source.consecutiveFailures ?? 0) >= failuresBeforeUnreachable ? "UNREACHABLE" : "TRACKED",
        ...(source.lastCheckedAt === null ? {} : { lastCheckedAt: source.lastCheckedAt })
      };
      // Some companies have two boards; one working board is enough.
      if (companies.get(key)?.status !== "TRACKED") companies.set(key, company);
    }
    this.cache = { expiresAt: Date.now() + cacheTtlMs, companies };
    return companies;
  }
}
