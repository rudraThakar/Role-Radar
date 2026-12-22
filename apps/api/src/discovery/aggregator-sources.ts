import type { ProfileDomain } from "@roleradar/domain";

import type { DiscoverySource } from "./source-registry.js";

// Search queries sent to the Adzuna API (India). Each one becomes a discovery
// source; they exist only when ADZUNA_APP_ID and ADZUNA_APP_KEY are set.
const queries: Array<[slug: string, what: string, domains: ProfileDomain[]]> = [
  ["software-engineer", "software engineer", ["SOFTWARE"]],
  ["backend-developer", "backend developer", ["SOFTWARE"]],
  ["frontend-developer", "frontend developer", ["SOFTWARE"]],
  ["full-stack-developer", "full stack developer", ["SOFTWARE"]],
  ["devops-engineer", "devops engineer", ["SOFTWARE"]],
  ["mobile-developer", "android ios developer", ["SOFTWARE"]],
  ["qa-engineer", "qa test engineer", ["SOFTWARE"]],
  ["data-scientist", "data scientist", ["DATA_ML"]],
  ["machine-learning", "machine learning engineer", ["DATA_ML"]],
  ["data-analyst", "data analyst", ["DATA_ML"]],
  ["embedded-engineer", "embedded firmware engineer", ["EMBEDDED"]],
  ["vlsi-engineer", "vlsi rtl verification engineer", ["DIGITAL_HARDWARE"]],
  ["electrical-engineer", "electrical engineer", ["ELECTRICAL"]],
  ["mechanical-engineer", "mechanical engineer", ["MECHANICAL"]],
  ["civil-engineer", "civil engineer", ["CIVIL"]],
  ["product-manager", "product manager", ["PRODUCT"]],
  ["ui-ux-designer", "ui ux designer", ["DESIGN"]],
  ["digital-marketing", "digital marketing", ["MARKETING"]],
  ["sales", "sales executive", ["SALES"]],
  ["finance-analyst", "financial analyst", ["FINANCE"]],
  ["hr-recruiter", "hr recruiter", ["HUMAN_RESOURCES"]],
  ["operations", "operations manager", ["OPERATIONS"]],
  ["customer-support", "customer support", ["CUSTOMER_SUPPORT"]],
  ["remote", "remote", ["SOFTWARE", "DATA_ML", "PRODUCT", "DESIGN"]]
];

export function buildAggregatorSources(environment: NodeJS.ProcessEnv = process.env): DiscoverySource[] {
  if (!environment.ADZUNA_APP_ID?.trim() || !environment.ADZUNA_APP_KEY?.trim()) return [];

  return queries.map(([slug, what, domains]) => ({
    id: `adzuna-in-${slug}`,
    companyName: "Adzuna (India)",
    careersUrl: `https://api.adzuna.com/v1/api/jobs/in/search?what=${encodeURIComponent(what)}`,
    provider: "ADZUNA",
    domains,
    locations: [],
    roleKeywords: []
  }));
}
