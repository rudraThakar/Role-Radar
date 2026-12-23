export interface CompanyWatch {
  id: string;
  userId: string;
  profileId: string;
  companyName: string;
  careersUrl: string;
  websiteUrl?: string;
  /** Target roles at this company; empty or absent means the profile's roles. */
  roles?: string[];
  checkCadenceDays: number;
  lastCheckedAt?: Date;
  lastSuccessAt?: Date;
  lastFailureAt?: Date;
  lastError?: string;
  consecutiveFailures?: number;
  isActive: boolean;
  createdAt: Date;
}
