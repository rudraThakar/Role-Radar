import {
  classifyJobDomain,
  classifyJobNiches,
  decodeHtmlEntities,
  employmentTypes,
  seniorityLevels,
  workModes,
  type EmploymentType,
  type ProfileDomain,
  type Seniority,
  type WorkMode
} from "@roleradar/domain";

import type { CreateJobInput } from "../jobs/job.dto.js";
import type { RawJobPostingInput } from "./ingestion.dto.js";

export function normalizeRawJobPosting(posting: RawJobPostingInput): CreateJobInput {
  const rawJob: RawJobPostingInput = {
    ...posting,
    title: decodeHtmlEntities(posting.title).trim(),
    description: decodeHtmlEntities(posting.description)
  };
  const sourceText = `${rawJob.title} ${rawJob.description}`;
  const searchableText = normalizeText(sourceText);
  const skills = rawJob.skills ?? inferSkills(searchableText);
  const classification = classifyJobDomain({
    title: rawJob.title,
    description: rawJob.description,
    skills
  });
  const experience = inferExperienceRange(sourceText);

  const input: CreateJobInput = {
    companyName: rawJob.companyName,
    title: rawJob.title,
    normalizedTitle: normalizeTitle(rawJob.title),
    description: rawJob.description,
    employmentType: rawJob.employmentType ?? inferEmploymentType(normalizeText(rawJob.title), searchableText),
    seniority: inferSeniority(rawJob.title, searchableText, experience),
    // Unknown postings must not be mislabeled as software. They cannot pass a
    // strict profile-domain match until the classifier has positive evidence.
    domains: classification.domains,
    skills,
    locations: rawJob.locations !== undefined && rawJob.locations.length > 0 ? rawJob.locations : inferLocations(rawJob.description),
    workMode: rawJob.workMode ?? inferWorkMode(rawJob.title, rawJob.locations ?? [], sourceText),
    sourceUrl: rawJob.sourceUrl,
    applyUrl: rawJob.applyUrl ?? rawJob.sourceUrl,
    discoveredAt: new Date()
  };

  input.niches = classifyJobNiches(input);

  if (experience.minimumMonths !== undefined) input.minimumExperienceMonths = experience.minimumMonths;
  if (experience.maximumMonths !== undefined) input.maximumExperienceMonths = experience.maximumMonths;
  if (rawJob.publishedAt !== undefined) input.publishedAt = rawJob.publishedAt;

  return input;
}

function inferEmploymentType(title: string, text: string): EmploymentType {
  if (/\b(intern|internship|trainee)\b/.test(title)) return "INTERNSHIP";
  if (/\b(contract|contractor|fixed term)\b/.test(title)) return "CONTRACT";
  if (/\b(part time|part-time)\b/.test(title)) return "PART_TIME";
  if (/\b(this is an? (?:unpaid )?internship|internship (?:program|opportunity))\b/.test(text)) return "INTERNSHIP";
  return "FULL_TIME";
}

function inferSeniority(title: string, text: string, experience: ExperienceRange): Seniority {
  const normalizedTitle = normalizeText(title);

  // Title signals are stronger than incidental wording in a description such
  // as "work with senior engineers" or "mentor junior engineers".
  if (
    /\b(senior|sr|staff|principal|lead|director|head of|architect|distinguished|fellow|vp|vice president|engineering manager|senior manager|group manager|general manager)\b/.test(
      normalizedTitle
    )
  ) {
    return "SENIOR";
  }
  if (/\b(iii|iv|v|3|4|5)$/.test(normalizedTitle) && /\b(engineer|developer|sde|designer|analyst|scientist)\b/.test(normalizedTitle)) {
    return "SENIOR";
  }
  // Level numbers can sit mid-title: "SDE III DevOps", "Software Development Engineer 4 - Data".
  const levelMatch = /\b(?:sde|swe|engineer|developer|scientist|analyst|designer|architect)\s+(iii|iv|v|vi|ii|3|4|5|6|2)\b/.exec(normalizedTitle);
  if (levelMatch !== null) {
    return ["ii", "2"].includes(levelMatch[1] as string) ? "MID_LEVEL" : "SENIOR";
  }
  if (/\b(ii|2)$/.test(normalizedTitle) && /\b(engineer|developer|sde|designer|analyst|scientist)\b/.test(normalizedTitle)) {
    return "MID_LEVEL";
  }
  if (/\b(fresher|new grad|new graduate|graduate|campus|university|intern|trainee)\b/.test(normalizedTitle)) return "FRESHER";
  if (/\b(entry level|junior|jr|associate|early career)\b/.test(normalizedTitle)) return "ENTRY_LEVEL";

  if (experience.minimumMonths === 0) return "ENTRY_LEVEL";
  if (experience.minimumMonths !== undefined && experience.minimumMonths >= 60) return "SENIOR";
  if (experience.minimumMonths !== undefined && experience.minimumMonths >= 24) return "MID_LEVEL";
  if (experience.minimumMonths !== undefined) return "ENTRY_LEVEL";
  if (/\b(fresher|new grad|new graduate|entry level|entry-level|early career)\b/.test(text)) return "FRESHER";
  // Descriptions of senior hires often skip numbers: "we are looking for a seasoned engineer to lead a team of 6".
  if (
    /\b(?:looking for|seeking|looking to hire|hiring)\s+(?:an?\s+)?(?:highly\s+)?(?:experienced|seasoned|senior|lead|principal|staff)\b/.test(text) ||
    /\b(?:lead|leading|manage|managing)\s+(?:a\s+)?(?:team|squad|group)\s+of\b/.test(text)
  ) {
    return "SENIOR";
  }
  // No evidence either way: do not invent a level.
  return seniorityLevels.includes("UNKNOWN") ? "UNKNOWN" : "MID_LEVEL";
}

interface ExperienceRange {
  minimumMonths?: number;
  maximumMonths?: number;
}

const numberWords: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15
};
const numberToken = `\\d+(?:\\.\\d+)?|${Object.keys(numberWords).join("|")}`;
// Matches "8 years", "8+ years", "8 plus yrs", "five (5) years", "3-5 years", "3 to 5+ years", "6 months".
const durationPattern = new RegExp(
  `(?<![\\w.])(${numberToken})\\)?\\s*(?:\\+|\\(\\+\\)|plus|or more|or above|or greater)?\\s*(?:(?:-|–|—|to)\\s*(${numberToken})\\s*\\+?\\s*)?(?:(?:overall|total|full)\\s+)?(years?|yrs?|months?)\\b`,
  "g"
);
const experienceContext = /\b(experience|experienced|exp|expertise|background|track record|hands[ -]on|proven|working|worked|professional|industry|in|of|with|using|building|developing|designing|as a|as an)\b/;
const experienceKeyword = /\b(experience|experienced|exp|expertise|background|track record|hands[ -]on|proven|professional|industry)\b/;
const requirementLead = /\b(minimum|min|at least|atleast|over|more than|require[ds]?|requirements?|must have|needs?|should have|have)\b[^.;]{0,30}$/;
// Words right after the number that make it something other than required experience.
// 4+ years merely "preferred" still means the posting targets experienced hires.
const preferredSeniorThresholdMonths = 48;
const nonRequirementAfter = /^\s*(?:of\s+)?(?:ago|old|age|contract|term|bond|probation|tenure|warranty|lifespan|validity|notice|retention|vesting|lock|service agreement|in business|innovation|growth|excellence|leadership(?! (?:experience|and|or|role))|history|anniversary)\b/;
const nonRequirementBefore = /\b(founded|anniversary|notice period|bond|probation|warranty|valid for)\b[^.;]{0,25}$/;
const nonRequirementPrefix = /\b(within|in the (?:next|last|past)|over the (?:next|last|past)|last|past|next|first|every|after|under|less than|(?:for|boasting|building (?:up)?on) (?:over|more than|nearly|almost))\s*$/;
const optionalHeader = /\b(preferred qualifications?|preferred skills?|preferred experience|nice[- ]to[- ]haves?|good[- ]to[- ]haves?|bonus points?|bonus qualifications?|desirable (?:skills?|qualifications?|experience)|desirable\s*:|what(?:'s| is) a plus|pluses|extra credit)\b|\bpreferred\s*:/g;
const requiredHeader = /\b(minimum qualifications?|basic qualifications?|required qualifications?|requirements?|what you(?:'ll| will) need|what we(?:'re| are) looking for|what we need to see|you have|you bring|who you are|must[- ]haves?|qualifications?|skills (?:and|&) experience|eligibility|about you|responsibilities|what you(?:'ll| will) do|the role|about the (?:role|job|position))\b/g;
// Wording that makes one requirement optional. Only phrases that directly attach
// to the number count: "MS preferred 3+ years" still requires the three years.
// When it is unclear, the figure is treated as required.
const optionalInlineAfter = /\b(is a plus|are a plus|would be a plus|a big plus|nice to have|good to have|preferred but)\b/;
const optionalInlineBefore = /\b(?:(?:ideally|preferably|desirable|nice to have|good to have|bonus points?)\b[^)]{0,60}|preferred(?:\s+(?:experience|qualifications?)\s*[:-]?|\s*[:-])\s*(?:at least |minimum )?)$/;

function headerRanges(text: string, pattern: RegExp): Array<[number, number]> {
  return [...text.matchAll(pattern)].map((match) => [match.index ?? 0, (match.index ?? 0) + match[0].length]);
}

export function inferExperienceRange(sourceText: string): ExperienceRange {
  const text = sourceText.toLowerCase().replace(/\s*\n\s*/g, " • ").replace(/\s+/g, " ");
  const optionalRanges = headerRanges(text, optionalHeader);
  const optionalStarts = optionalRanges.map(([start]) => start);
  // "Preferred qualifications" also contains the word "qualifications"; do not count it as a required header.
  const requiredStarts = headerRanges(text, requiredHeader)
    .filter(([start]) => !optionalRanges.some(([from, to]) => start >= from && start < to + 1))
    .map(([start]) => start);

  // A duration is optional when the closest section header before it is a
  // "preferred / nice to have" one, or when its own sentence says so. Compensation
  // words such as "bonus" elsewhere in the posting no longer hide real requirements.
  const isOptional = (index: number, sentence: string, sentenceStart: number): boolean => {
    const beforeNumber = sentence.slice(0, index - sentenceStart);
    if (optionalInlineAfter.test(sentence.slice(index - sentenceStart, index - sentenceStart + 110))) return true;
    if (optionalInlineBefore.test(beforeNumber)) return true;
    const lastOptional = Math.max(-1, ...optionalStarts.filter((position) => position < index));
    const lastRequired = Math.max(-1, ...requiredStarts.filter((position) => position < index));
    return lastOptional > lastRequired;
  };

  let minimumMonths: number | undefined;
  let maximumMonths: number | undefined;
  let optionalYears = 0;

  for (const match of text.matchAll(durationPattern)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = text.slice(Math.max(0, start - 80), start);
    const after = text.slice(end, end + 80);

    if (nonRequirementPrefix.test(before.slice(-40)) || nonRequirementAfter.test(after) || nonRequirementBefore.test(before)) continue;

    const sentenceStart = Math.max(text.lastIndexOf(".", start), text.lastIndexOf(";", start), text.lastIndexOf("•", start)) + 1;
    const sentenceEnd = (() => {
      const candidates = [text.indexOf(".", end), text.indexOf(";", end), text.indexOf("•", end)].filter((position) => position >= 0);
      return candidates.length === 0 ? text.length : Math.min(...candidates);
    })();
    const sentence = text.slice(sentenceStart, sentenceEnd);

    const isMonths = match[3]?.startsWith("m") === true;
    // Short month counts are usually contract/internship lengths, not experience.
    const explicitExperience = experienceKeyword.test(sentence) || requirementLead.test(before) || match[0].includes("+");
    if (isMonths && !explicitExperience) continue;
    if (!explicitExperience && !experienceContext.test(after.slice(0, 20))) continue;
    if (isOptional(start, sentence, sentenceStart)) {
      // Not required, but a "preferred 8 years" posting is still aimed at seniors.
      if (!isMonths) optionalYears = Math.max(optionalYears, Math.round((parseNumber(match[1]) ?? 0) * 12));
      continue;
    }

    const unitMonths = isMonths ? 1 : 12;
    const low = parseNumber(match[1]);
    const high = parseNumber(match[2]);
    if (low === undefined) continue;
    // Real experience requirements are far below 40 years; larger numbers are dates or counts.
    if (low * unitMonths > 40 * 12) continue;

    const lowMonths = Math.round(low * unitMonths);
    if (minimumMonths === undefined || lowMonths > minimumMonths) {
      minimumMonths = lowMonths;
      maximumMonths = high === undefined ? undefined : Math.round(high * unitMonths);
    }
  }

  if (minimumMonths === undefined && optionalYears >= preferredSeniorThresholdMonths && optionalYears <= 40 * 12) {
    minimumMonths = optionalYears;
  }

  if (minimumMonths !== undefined) {
    return maximumMonths === undefined ? { minimumMonths } : { minimumMonths, maximumMonths };
  }

  if (/\b(fresher|freshers|new grad|new graduate|entry[ -]level|no experience|no prior experience|zero experience|required experience:\s*none|0\s*(?:-|to)\s*\d+\s*(?:years?|yrs?))\b/.test(text)) {
    return { minimumMonths: 0 };
  }

  return {};
}

function parseNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) return asNumber;
  return numberWords[value];
}

function inferWorkMode(title: string, locations: string[], text: string): WorkMode {
  const structured = normalizeText(`${title} ${locations.join(" ")}`);
  if (/\bremote\b/.test(structured)) return "REMOTE";
  if (/\bhybrid\b/.test(structured)) return "HYBRID";

  // Descriptions mention "remote" in unrelated ways (remote teams, remote
  // access), so only explicit statements about this role count.
  const body = normalizeText(text);
  if (/\b(fully remote|100 remote|remote first|remote position|remote role|remote opportunity|work from home|this role is remote|this is a remote)\b/.test(body)) {
    return "REMOTE";
  }
  if (/\b(hybrid (?:role|position|work|model|schedule)|hybrid work)\b/.test(body)) return "HYBRID";
  if (/\b(on site|onsite|in office|in person)\b/.test(body)) return "ONSITE";
  return workModes.includes("UNKNOWN") ? "UNKNOWN" : "ONSITE";
}

const knownLocations = [
  "Bengaluru",
  "Bangalore",
  "Hyderabad",
  "Pune",
  "Chennai",
  "Gurugram",
  "Gurgaon",
  "Noida",
  "Mumbai",
  "Delhi",
  "Ahmedabad",
  "Kochi",
  "Kolkata",
  "Jaipur",
  "Chandigarh",
  "Indore",
  "Coimbatore",
  "Thiruvananthapuram",
  "Bhubaneswar",
  "Nagpur",
  "Vadodara",
  "Lucknow",
  "Mysuru",
  "India",
  "Remote",
  "United States",
  "United Kingdom",
  "Germany",
  "Singapore",
  "Canada"
];

// Only used when the source gave no structured location. Looks at the opening
// of the text, where a posting states where the job is, not the whole body.
function inferLocations(text: string): string[] {
  const normalizedText = ` ${normalizeText(text.slice(0, 1500))} `;
  return knownLocations.filter((location) => normalizedText.includes(` ${normalizeText(location)} `));
}

function inferSkills(text: string): string[] {
  const skillSignals: Record<string, string[]> = {
    "C++": ["c++", "cpp"],
    TypeScript: ["typescript"],
    JavaScript: ["javascript"],
    "Node.js": ["node.js", "nodejs", "node"],
    PostgreSQL: ["postgresql", "postgres"],
    Python: ["python"],
    Java: ["java"],
    Go: ["go", "golang"],
    Kubernetes: ["kubernetes", "k8s"],
    Docker: ["docker"],
    Verilog: ["verilog"],
    SystemVerilog: ["systemverilog", "system verilog"],
    Firmware: ["firmware"],
    RTL: ["rtl"],
    CAD: ["cad"],
    SolidWorks: ["solidworks"],
    CATIA: ["catia"],
    Creo: ["creo"],
    FEA: ["finite element", "fea"],
    HVAC: ["hvac"],
    AutoCAD: ["autocad"],
    Revit: ["revit"],
    BIM: ["building information modeling", "bim"]
  };

  return Object.entries(skillSignals)
    .filter(([, aliases]) => aliases.some((alias) => text.includes(normalizeText(alias))))
    .map(([skill]) => skill);
}

function normalizeTitle(title: string): string {
  return normalizeText(title);
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
