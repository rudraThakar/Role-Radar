import type { ProfileRepository } from "../profiles/profile.repository.js";
import type { CompanyCatalog } from "../companies/company-catalog.js";
import { HttpError } from "../shared/http-error.js";
import type { WatchCheckerService, WatchCheckSummary } from "../watch-checker/watch-checker.service.js";
import type { BulkCreateCompanyWatchesInput, CompanyWatchRequest, CreateCompanyWatchInput } from "./company-watch.dto.js";
import type { CompanyWatchRepository } from "./company-watch.repository.js";
import type { CompanyWatch } from "./company-watch.types.js";

export class CompanyWatchService {
  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly companyWatchRepository: CompanyWatchRepository,
    private readonly watchCheckerService?: WatchCheckerService,
    private readonly catalog?: Pick<CompanyCatalog, "resolve">
  ) {}

  async listCompanyWatches(userId: string, profileId: string): Promise<CompanyWatch[]> {
    await this.ensureProfileOwnership(userId, profileId);
    return this.companyWatchRepository.findForProfile(userId, profileId);
  }

  async createCompanyWatch(userId: string, profileId: string, input: CompanyWatchRequest): Promise<CompanyWatch> {
    await this.ensureProfileOwnership(userId, profileId);
    const resolved = await this.resolveCompany(input);
    if (input.applyToAllProfiles === true) {
      for (const profile of await this.profileRepository.findAll(userId)) {
        if (profile.id === profileId) continue;
        // Chosen roles belong to the profile being edited; other profiles follow their own roles.
        const existing = await this.companyWatchRepository.findForProfile(userId, profile.id);
        if (existing.some((watch) => watch.careersUrl === resolved.careersUrl)) continue;
        await this.companyWatchRepository.create(userId, profile.id, { ...resolved, roles: [] });
      }
    }
    return this.companyWatchRepository.create(userId, profileId, resolved);
  }

  async bulkCreateCompanyWatches(
    userId: string,
    profileId: string,
    input: BulkCreateCompanyWatchesInput
  ): Promise<{ imported: number; watches: CompanyWatch[] }> {
    await this.ensureProfileOwnership(userId, profileId);
    // Resolve everything first so one unknown company does not leave a half-finished import.
    const resolved = await Promise.all(input.watches.map((watch) => this.resolveCompany(watch)));
    const watches: CompanyWatch[] = [];
    for (const watch of resolved) watches.push(await this.companyWatchRepository.create(userId, profileId, watch));

    return { imported: watches.length, watches };
  }

  /** Known companies use our verified board, whatever link was pasted; others need a link. */
  private async resolveCompany(request: CompanyWatchRequest): Promise<CreateCompanyWatchInput> {
    const { applyToAllProfiles: _applyToAllProfiles, careersUrl, ...input } = request;
    const known = await this.catalog?.resolve(request.companyName);
    if (known !== undefined) return { ...input, companyName: known.companyName, careersUrl: known.careersUrl };
    if (careersUrl === undefined) {
      throw new HttpError(
        400,
        `We don't track ${request.companyName} yet. Add the link to its careers page and we'll try to read it.`
      );
    }
    return { ...input, careersUrl };
  }

  async deleteCompanyWatch(userId: string, profileId: string, watchId: string): Promise<void> {
    await this.ensureProfileOwnership(userId, profileId);
    const deleted = await this.companyWatchRepository.delete(userId, profileId, watchId);
    if (!deleted) {
      throw new HttpError(404, "Company watch not found");
    }
  }

  async markChecked(userId: string, profileId: string, watchId: string): Promise<CompanyWatch> {
    await this.ensureProfileOwnership(userId, profileId);
    const watch = await this.companyWatchRepository.markChecked(userId, profileId, watchId, new Date());
    if (watch === null) {
      throw new HttpError(404, "Company watch not found");
    }

    return watch;
  }

  async checkNow(userId: string, profileId: string): Promise<WatchCheckSummary> {
    await this.ensureProfileOwnership(userId, profileId);
    if (this.watchCheckerService === undefined) {
      throw new HttpError(503, "Company watch checker is not configured");
    }

    return this.watchCheckerService.checkProfileWatches(userId, profileId);
  }

  private async ensureProfileOwnership(userId: string, profileId: string): Promise<void> {
    const profile = await this.profileRepository.findById(userId, profileId);
    if (profile === null) {
      throw new HttpError(404, "Profile not found");
    }
  }
}
