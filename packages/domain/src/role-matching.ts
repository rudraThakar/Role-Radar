import { normalizeText, tokenize } from "./text.js";

const genericRoleTokens = new Set([
  "associate",
  "developer",
  "engineer",
  "engineering",
  "graduate",
  "intern",
  "junior",
  "lead",
  "level",
  "new",
  "principal",
  "role",
  "senior",
  "staff"
]);

const softwareFamily = new Set(["software", "backend", "frontend", "full", "stack", "fullstack", "web", "platform", "cloud"]);

const aliases: Record<string, string> = {
  sde: "software",
  swe: "software",
  software: "software",
  programmer: "software",
  backend: "backend",
  server: "backend",
  frontend: "frontend",
  ui: "frontend",
  firmware: "embedded",
  verification: "verification",
  dv: "verification",
  physical: "physical-design",
  pd: "physical-design",
  structural: "structural",
  structure: "structural"
};

// Specialties that change what the job actually is. A "Software Engineer"
// profile must not match "Software Test Engineer" or "Software Sales Manager"
// merely because "software" overlaps. They only block when the profile's own
// role does not name the same specialty.
const specialtyTokens = new Set([
  "qa", "test", "tester", "testing", "sdet", "quality", "support", "sales", "marketing", "recruiter", "recruiting",
  "writer", "manager", "consultant", "analyst", "scientist", "researcher", "designer", "trainer", "instructor",
  "teacher", "accountant", "counsel", "lawyer", "paralegal", "coordinator", "advocate", "evangelist"
]);

const phraseExpansions: Array<[RegExp, string]> = [
  [/\bai\/ml\b|\bai ml\b/g, "ai machine learning"],
  [/\bml\b/g, "machine learning"],
  [/\bfront end\b/g, "frontend"],
  [/\bback end\b/g, "backend"],
  [/\bfull stack\b/g, "fullstack"],
  [/\bsoftware development\b/g, "software"],
  [/\bdevops\b/g, "devops"]
];

function expandPhrases(value: string): string {
  return phraseExpansions.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

export function roleTitleMatchScore(jobTitle: string, preferredRole: string): number {
  const normalizedJobTitle = expandPhrases(normalizeText(jobTitle));
  const normalizedRole = expandPhrases(normalizeText(preferredRole));
  const jobTokens = meaningfulRoleTokens(normalizedJobTitle);
  const preferredTokens = meaningfulRoleTokens(normalizedRole);

  if (hasBlockingSpecialty(jobTokens, preferredTokens)) {
    return 0;
  }
  if (normalizedJobTitle.includes(normalizedRole)) {
    return 1;
  }
  if (preferredTokens.size === 0) {
    return 0;
  }

  let matches = 0;
  for (const token of preferredTokens) {
    if (jobTokens.has(token)) matches += 1;
  }

  const score = matches / preferredTokens.size;

  // A generic "Software Engineer" posting is a legitimate hit for a backend,
  // frontend or full-stack profile when the posting names no other specialty.
  const preferredIsSoftwareSpecialty = [...preferredTokens].every((token) => softwareFamily.has(token));
  if (preferredIsSoftwareSpecialty && jobTokens.has("software")) {
    return Math.max(score, 0.6);
  }

  return score;
}

/**
 * Hard yes/no used for feed eligibility. One-word roles need that word, and
 * longer roles need nearly all of their words ("Data Scientist" must not match
 * "Data Engineer" on the word "data" alone).
 */
export function roleTitleMatches(jobTitle: string, preferredRole: string): boolean {
  const score = roleTitleMatchScore(jobTitle, preferredRole);
  if (score === 0) return false;
  if (score === 1) return true;

  const preferredTokens = meaningfulRoleTokens(expandPhrases(normalizeText(preferredRole)));
  const required = preferredTokens.size >= 3 ? 2 / 3 : 1;
  const preferredIsSoftwareSpecialty = [...preferredTokens].every((token) => softwareFamily.has(token));
  if (preferredIsSoftwareSpecialty && score >= 0.6) return true;
  return score >= required - 1e-9;
}

function hasBlockingSpecialty(jobTokens: Set<string>, preferredTokens: Set<string>): boolean {
  for (const token of jobTokens) {
    if (specialtyTokens.has(token) && !preferredTokens.has(token)) return true;
  }
  return false;
}

function meaningfulRoleTokens(value: string): Set<string> {
  return new Set(
    [...tokenize(value)]
      .filter((token) => !genericRoleTokens.has(token))
      .map((token) => aliases[token] ?? token)
  );
}
