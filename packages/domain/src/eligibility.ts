import type { CanonicalJob } from "./job.js";
import type { CareerProfile } from "./profile.js";
import type { Eligibility } from "./recommendation.js";
import { splitTagSelection } from "./specializations.js";
import { countMatches, hasAnyTextMatch, normalizeText } from "./text.js";

const overqualifiedToleranceMonths = 12;

export interface EligibilityResult {
  eligibility: Eligibility;
  reasons: string[];
  gaps: string[];
  evidence: Record<string, unknown>;
}

export function evaluateEligibility(job: CanonicalJob, profile: CareerProfile): EligibilityResult {
  const reasons: string[] = [];
  const gaps: string[] = [];
  const evidence: Record<string, unknown> = {};

  if (profile.excludedCompanies.map(normalizeText).includes(normalizeText(job.companyName))) {
    return ineligible("Company is excluded by this profile", { companyName: job.companyName });
  }

  const jobText = `${job.title} ${job.description}`;
  if (hasAnyTextMatch(jobText, profile.excludedKeywords)) {
    return ineligible("Job contains an excluded keyword", { excludedKeywords: profile.excludedKeywords });
  }

  if (job.minimumExperienceMonths !== undefined && job.minimumExperienceMonths > profile.experienceMonths) {
    return ineligible("Required experience is greater than this profile's experience", {
      requiredExperienceMonths: job.minimumExperienceMonths,
      profileExperienceMonths: profile.experienceMonths
    });
  }

  if (job.seniority === "SENIOR" && profile.experienceMonths < 48) {
    return ineligible("Role title indicates a senior-level position", {
      jobSeniority: job.seniority,
      profileExperienceMonths: profile.experienceMonths
    });
  }

  if (
    job.minimumExperienceMonths === undefined &&
    job.seniority === "MID_LEVEL" &&
    profile.experienceMonths < 24
  ) {
    return ineligible("Role is mid-level and this profile has under two years of experience", {
      jobSeniority: job.seniority,
      profileExperienceMonths: profile.experienceMonths
    });
  }

  if (
    job.maximumExperienceMonths !== undefined &&
    profile.experienceMonths > job.maximumExperienceMonths + overqualifiedToleranceMonths
  ) {
    return ineligible("Profile has more experience than this role's stated range", {
      maximumExperienceMonths: job.maximumExperienceMonths,
      profileExperienceMonths: profile.experienceMonths
    });
  }

  if (
    profile.experienceMonths >= 36 &&
    (job.seniority === "FRESHER" || (job.employmentType === "INTERNSHIP" && !profile.seeksEmploymentTypes.includes("INTERNSHIP")))
  ) {
    return ineligible("Role is aimed at fresh graduates or interns, below this profile's experience", {
      jobSeniority: job.seniority,
      jobEmploymentType: job.employmentType,
      profileExperienceMonths: profile.experienceMonths
    });
  }

  if (job.minimumExperienceMonths === undefined && job.seniority === "UNKNOWN") {
    gaps.push("Posting does not state an experience requirement");
  }

  if (job.minimumExperienceMonths !== undefined) {
    reasons.push(`Experience requirement (${formatExperience(job.minimumExperienceMonths)}) fits this profile`);
  }

  if (
    job.eligibleGraduationYears !== undefined &&
    profile.graduationYear !== undefined &&
    !job.eligibleGraduationYears.includes(profile.graduationYear)
  ) {
    return ineligible("Profile graduation year is not listed as eligible", {
      eligibleGraduationYears: job.eligibleGraduationYears,
      profileGraduationYear: profile.graduationYear
    });
  }

  if (
    job.employmentType !== "UNKNOWN" &&
    profile.seeksEmploymentTypes.length > 0 &&
    !profile.seeksEmploymentTypes.includes(job.employmentType)
  ) {
    return ineligible("Employment type does not match this profile", {
      jobEmploymentType: job.employmentType,
      profileEmploymentTypes: profile.seeksEmploymentTypes
    });
  }

  if (
    job.workMode !== "UNKNOWN" &&
    profile.preferredWorkModes.length > 0 &&
    !profile.preferredWorkModes.includes(job.workMode)
  ) {
    return ineligible("Work mode does not match this profile", {
      jobWorkMode: job.workMode,
      profileWorkModes: profile.preferredWorkModes
    });
  }

  if (profile.preferredNiches !== undefined && profile.preferredNiches.length > 0) {
    const jobNicheList = job.niches ?? [];
    if (!splitTagSelection(profile.preferredNiches).every((group) => group.some((niche) => jobNicheList.includes(niche)))) {
      return ineligible("Job is outside this profile's preferred niches", {
        jobNiches: jobNicheList,
        preferredNiches: profile.preferredNiches
      });
    }
  }

  if (!profile.includeInternationalRoles) {
    const homeCountry = profile.citizenshipCountry ?? "India";
    const authorization = assessWorkAuthorization(job, homeCountry);
    if (authorization !== "OK") {
      return ineligible(
        authorization === "UNSTATED"
          ? "Job location is not stated, so it cannot be confirmed as open to this profile's country"
          : "Job is outside this profile's default work-authorization country",
        { jobLocations: job.locations, citizenshipCountry: homeCountry }
      );
    }
  }

  if (job.salaryMin !== undefined && profile.minimumSalary !== undefined && job.salaryMin < profile.minimumSalary) {
    return ineligible("Known salary is below this profile's minimum", {
      jobSalaryMin: job.salaryMin,
      profileMinimumSalary: profile.minimumSalary
    });
  }

  if (job.domains.includes(profile.domain)) {
    reasons.push(`Job domain matches ${profile.domain}`);
  } else if (job.domains.length > 0 && profile.domain !== "GENERAL") {
    gaps.push(`Job is classified as ${job.domains.join(", ")}, not ${profile.domain}`);
  }

  const matchingSkills = countMatches(profile.skills, job.skills);
  evidence.matchingSkills = matchingSkills;
  if (matchingSkills > 0) {
    reasons.push(`${matchingSkills} required skill(s) match this profile`);
  } else if (job.skills.length > 0) {
    gaps.push("No extracted job skills match this profile yet");
  }

  const locationSummary = summarizeLocationMatches(profile.preferredLocations, job.locations);
  const locationMatches = locationSummary.city + locationSummary.countryOnly;
  evidence.locationMatches = locationMatches;
  if (job.workMode === "REMOTE" || locationSummary.city > 0) {
    reasons.push("Location or remote preference matches");
  } else if (locationSummary.countryOnly > 0) {
    reasons.push("Job is in your country; the exact city is not stated");
    gaps.push("Job lists only the country, so the city cannot be confirmed");
  } else if (profile.preferredLocations.length > 0 && job.locations.length > 0) {
    return ineligible("Job location is outside this profile's preferred locations", {
      jobLocations: job.locations,
      preferredLocations: profile.preferredLocations
    });
  }

  if (job.minimumExperienceMonths === 0 || job.seniority === "FRESHER" || job.seniority === "ENTRY_LEVEL") {
    reasons.push("Role appears suitable for fresher or entry-level candidates");
  }

  if (reasons.length === 0 && gaps.length === 0) {
    return {
      eligibility: "UNKNOWN",
      reasons: ["Not enough reliable information to decide eligibility"],
      gaps,
      evidence
    };
  }

  return {
    eligibility: gaps.length > 0 ? "POSSIBLY_ELIGIBLE" : "ELIGIBLE",
    reasons,
    gaps,
    evidence
  };
}

export type LocationMatchKind = "CITY" | "COUNTRY_ONLY" | "NONE";

const metroGroups: string[][] = [
  ["bengaluru", "bangalore", "bengalooru", "bangaluru"],
  ["delhi", "new delhi", "delhi ncr", "ncr", "noida", "greater noida", "gurgaon", "gurugram", "faridabad", "ghaziabad"],
  ["mumbai", "navi mumbai", "thane", "bombay", "mumbai metropolitan"],
  ["pune", "pimpri", "chinchwad", "pimpri chinchwad", "hinjewadi"],
  ["hyderabad", "secunderabad", "hitec city", "gachibowli"],
  ["chennai", "madras"],
  ["kolkata", "calcutta"],
  ["kochi", "cochin", "ernakulam"],
  ["thiruvananthapuram", "trivandrum"],
  ["mysuru", "mysore"],
  ["new york", "new york city", "nyc", "brooklyn"],
  ["san francisco", "bay area", "sf", "san francisco bay area"]
];

const metroByPlace = new Map<string, number>();
metroGroups.forEach((group, index) => group.forEach((place) => metroByPlace.set(place, index)));

/** Every spelling of a place's metro area ("bangalore" gives Bengaluru too), or just the place. */
export function placeAliases(place: string): string[] {
  const normalized = normalizeText(place);
  const group = metroByPlace.get(normalized);
  return group === undefined ? [normalized] : (metroGroups[group] as string[]);
}

function placeSegments(location: string): string[] {
  return location
    .split(/[,;/|]|\bor\b|\band\b|\(|\)/i)
    .map((segment) => normalizeText(segment))
    .filter((segment) => segment.length > 0);
}

function containsWords(haystack: string, needle: string): boolean {
  return ` ${haystack} `.includes(` ${needle} `);
}

function samePlace(left: string, right: string): boolean {
  if (left === right) return true;
  const leftMetro = metroByPlace.get(left);
  if (leftMetro !== undefined && leftMetro === metroByPlace.get(right)) return true;
  // "Bengaluru Karnataka" style segments: whole-word containment either way.
  return containsWords(left, right) || containsWords(right, left);
}

/**
 * How one job location relates to one preferred location. A preferred *city*
 * (Bengaluru) only matches that city or its metro area, never the whole
 * country; a preferred *country* (India) matches any place in it. A job that
 * names only the country is a loose match because its city is unknown.
 */
export function classifyLocationMatch(preferredLocation: string, jobLocation: string): LocationMatchKind {
  const preferred = normalizeText(preferredLocation);
  if (preferred.length === 0 || /^(remote|anywhere|worldwide|work from home)$/.test(preferred)) return "NONE";

  const preferredCountry = detectCountry(preferredLocation);
  const jobCountry = detectCountry(jobLocation);
  const preferredIsCountry = preferredCountry !== undefined && normalizeCountry(preferred) === preferredCountry;

  if (preferredIsCountry) {
    return jobCountry === preferredCountry ? "CITY" : "NONE";
  }

  const preferredPlaces = placeSegments(preferredLocation).filter((place) => detectCountryName(place) === undefined);
  const jobPlaces = placeSegments(jobLocation);
  const jobPlacesWithoutCountry = jobPlaces.filter((place) => detectCountryName(place) === undefined);

  if (preferredPlaces.some((wanted) => jobPlacesWithoutCountry.some((place) => samePlace(wanted, place)))) return "CITY";

  // The job names only a country, e.g. "India": the city is not stated.
  if (jobPlacesWithoutCountry.length === 0 && preferredCountry !== undefined && jobCountry === preferredCountry) {
    return "COUNTRY_ONLY";
  }
  return "NONE";
}

function detectCountryName(place: string): string | undefined {
  const country = detectCountry(place);
  return country !== undefined && normalizeCountry(place) === country ? country : undefined;
}

export function countLocationMatches(preferredLocations: string[], jobLocations: string[]): number {
  return summarizeLocationMatches(preferredLocations, jobLocations).city + summarizeLocationMatches(preferredLocations, jobLocations).countryOnly;
}

export function summarizeLocationMatches(
  preferredLocations: string[],
  jobLocations: string[]
): { city: number; countryOnly: number } {
  let city = 0;
  let countryOnly = 0;
  for (const jobLocation of jobLocations) {
    const kinds = preferredLocations.map((preferred) => classifyLocationMatch(preferred, jobLocation));
    if (kinds.includes("CITY")) city += 1;
    else if (kinds.includes("COUNTRY_ONLY")) countryOnly += 1;
  }
  return { city, countryOnly };
}

export const anyCountry = "any";
export const unknownCountry = "unknown";

// Denormalised country keys stored on each job so the feed can filter by
// work-authorization country in SQL. Always a superset of what
// assessWorkAuthorization accepts; the domain check still decides exactly.
export function jobCountries(job: Pick<CanonicalJob, "locations" | "workMode">): string[] {
  const locations = job.locations.map((location) => location.trim()).filter((location) => location.length > 0);
  if (locations.length === 0) return job.workMode === "REMOTE" ? [anyCountry] : [];

  const keys = new Set<string>();
  for (const location of locations) {
    const country = detectCountry(location);
    if (country !== undefined) keys.add(country);
    else keys.add(isLocationNeutral(location) ? anyCountry : unknownCountry);
  }
  return [...keys];
}

export function homeCountryKeys(homeCountry: string): string[] {
  return [normalizeCountry(homeCountry), anyCountry, unknownCountry];
}

type WorkAuthorization = "OK" | "OUTSIDE" | "UNSTATED";

// A job is only shown when it positively belongs to the profile's country or
// is location-neutral remote. Unrecognised places are treated as outside, so a
// missing country list can never leak foreign jobs into the feed.
function assessWorkAuthorization(job: CanonicalJob, homeCountry: string): WorkAuthorization {
  const home = normalizeCountry(homeCountry);
  const locations = job.locations.map((location) => location.trim()).filter((location) => location.length > 0);

  if (locations.length === 0) {
    return job.workMode === "REMOTE" ? "OK" : "UNSTATED";
  }

  for (const location of locations) {
    const country = detectCountry(location);
    if (country === home) return "OK";
    if (country === undefined && normalizeText(location).includes(home)) return "OK";
    if (country === undefined && isLocationNeutral(location)) return "OK";
  }

  return "OUTSIDE";
}

function isLocationNeutral(location: string): boolean {
  return /^(?:remote|anywhere|worldwide|global|work from home|fully remote|distributed)(?:\s*[-,(]?\s*(?:anywhere|worldwide|global|distributed))?\)?$/.test(
    normalizeText(location)
  );
}

const countryPatterns: Array<[string, RegExp]> = [
  [
    "india",
    /\b(india|bengaluru|bangalore|hyderabad|pune|chennai|gurugram|gurgaon|noida|mumbai|navi mumbai|thane|ahmedabad|kochi|cochin|kolkata|jaipur|delhi|new delhi|ncr|chandigarh|mohali|thiruvananthapuram|trivandrum|indore|coimbatore|bhubaneswar|nagpur|vadodara|surat|lucknow|mysuru|mysore|visakhapatnam|gandhinagar|karnataka|maharashtra|telangana|tamil nadu|haryana|uttar pradesh|gujarat|kerala)\b/
  ],
  ["canada", /\b(canada|toronto|vancouver|ontario|montreal|ottawa|calgary|waterloo|british columbia|quebec)\b/],
  ["united kingdom", /\b(united kingdom|uk|london|england|scotland|wales|manchester|edinburgh|cambridge uk|bristol|belfast)\b/],
  ["germany", /\b(germany|berlin|munich|hamburg|frankfurt|cologne|stuttgart|dresden)\b/],
  ["hungary", /\b(hungary|budapest)\b/],
  ["poland", /\b(poland|warsaw|krakow|wroclaw|gdansk)\b/],
  ["israel", /\b(israel|tel aviv|haifa|jerusalem|herzliya)\b/],
  ["netherlands", /\b(netherlands|amsterdam|eindhoven|rotterdam|utrecht)\b/],
  ["ireland", /\b(ireland|dublin|cork|galway)\b/],
  ["france", /\b(france|paris|grenoble|lyon|toulouse)\b/],
  ["spain", /\b(spain|madrid|barcelona)\b/],
  ["portugal", /\b(portugal|lisbon|porto)\b/],
  ["italy", /\b(italy|milan|rome|turin)\b/],
  ["sweden", /\b(sweden|stockholm|gothenburg)\b/],
  ["denmark", /\b(denmark|copenhagen)\b/],
  ["norway", /\b(norway|oslo)\b/],
  ["finland", /\b(finland|helsinki)\b/],
  ["switzerland", /\b(switzerland|zurich|geneva|lausanne)\b/],
  ["austria", /\b(austria|vienna)\b/],
  ["belgium", /\b(belgium|brussels|leuven)\b/],
  ["czech republic", /\b(czech|prague|brno)\b/],
  ["romania", /\b(romania|bucharest)\b/],
  ["ukraine", /\b(ukraine|kyiv|kiev)\b/],
  ["turkey", /\b(turkey|istanbul)\b/],
  ["singapore", /\b(singapore)\b/],
  ["taiwan", /\b(taiwan|hsinchu|taipei)\b/],
  ["china", /\b(china|shanghai|beijing|shenzhen|hangzhou|guangzhou)\b/],
  ["hong kong", /\b(hong kong)\b/],
  ["south korea", /\b(south korea|korea|seoul)\b/],
  ["japan", /\b(japan|tokyo|osaka|yokohama)\b/],
  ["australia", /\b(australia|sydney|melbourne|brisbane|perth|canberra)\b/],
  ["new zealand", /\b(new zealand|auckland|wellington)\b/],
  ["united arab emirates", /\b(uae|united arab emirates|dubai|abu dhabi)\b/],
  ["saudi arabia", /\b(saudi|riyadh)\b/],
  ["brazil", /\b(brazil|sao paulo|rio de janeiro)\b/],
  ["mexico", /\b(mexico|mexico city|guadalajara|monterrey)\b/],
  ["argentina", /\b(argentina|buenos aires)\b/],
  ["colombia", /\b(colombia|bogota|medellin)\b/],
  ["chile", /\b(chile|santiago)\b/],
  ["south africa", /\b(south africa|cape town|johannesburg)\b/],
  ["nigeria", /\b(nigeria|lagos)\b/],
  ["kenya", /\b(kenya|nairobi)\b/],
  ["egypt", /\b(egypt|cairo)\b/],
  ["philippines", /\b(philippines|manila)\b/],
  ["vietnam", /\b(vietnam|ho chi minh|hanoi)\b/],
  ["indonesia", /\b(indonesia|jakarta)\b/],
  ["malaysia", /\b(malaysia|kuala lumpur)\b/],
  ["thailand", /\b(thailand|bangkok)\b/],
  ["pakistan", /\b(pakistan|karachi|lahore)\b/],
  ["bangladesh", /\b(bangladesh|dhaka)\b/],
  ["sri lanka", /\b(sri lanka|colombo)\b/],
  ["emea", /\b(emea|europe|european union|eu only)\b/],
  ["apac", /\b(apac|asia pacific|latam|latin america|north america|americas)\b/]
];

export function detectCountry(location: string): string | undefined {
  const normalizedLocation = normalizeText(location);
  // "Remote - India" must resolve to India even though other tokens exist.
  for (const [country, pattern] of countryPatterns) {
    if (country === "india" && pattern.test(normalizedLocation)) return country;
  }
  if (/(?:^|,\s*)IN\s*$/.test(location.trim())) return "india";
  if (isUnitedStatesLocation(location, normalizedLocation)) {
    return "united states";
  }
  for (const [country, pattern] of countryPatterns) {
    if (pattern.test(normalizedLocation)) return country;
  }
  return undefined;
}

function isUnitedStatesLocation(location: string, normalizedLocation: string): boolean {
  if (
    /\b(us|usa|u s a|united states|us ca|us ny|us wa|california|new york|texas|massachusetts|washington state|illinois|virginia|north carolina|south carolina|colorado|georgia|florida|new jersey|pennsylvania|oregon|michigan|minnesota|arizona)\b/.test(
      normalizedLocation
    )
  ) {
    return true;
  }

  if (/\b(san francisco|santa clara|san jose|seattle|austin|boston|new york city|chicago|raleigh|mountain view|palo alto|portland|denver|atlanta)\b/.test(normalizedLocation)) {
    return true;
  }

  return /(?:^|,\s*)(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|IA|KS|KY|LA|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)(?:\s|$)/i.test(
    location.trim()
  );
}

export function normalizeCountry(country: string): string {
  const normalized = normalizeText(country);
  if (normalized === "usa" || normalized === "us") return "united states";
  if (normalized === "uk") return "united kingdom";
  return normalized;
}

function ineligible(reason: string, evidence: Record<string, unknown>): EligibilityResult {
  return {
    eligibility: "INELIGIBLE",
    reasons: [],
    gaps: [reason],
    evidence
  };
}

function formatExperience(months: number): string {
  if (months === 0) return "no prior experience";
  if (months % 12 === 0) {
    const years = months / 12;
    return `${years} year${years === 1 ? "" : "s"}`;
  }
  return `${months} months`;
}
