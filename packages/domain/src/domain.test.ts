import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildRecommendation,
  classifyJobNiches,
  buildJobFingerprint,
  canonicalizeJobUrl,
  classifyJobDomain,
  evaluateEligibility,
  homeCountryKeys,
  jobCountries,
  roleTitleMatchScore,
  roleTitleMatches,
  suggestProfileTargetsFromText,
  suggestSkillsFromText
} from "./index.js";
import type { CanonicalJob, CareerProfile } from "./index.js";

const baseJob: CanonicalJob = {
  id: "job_1",
  companyName: "NVIDIA",
  title: "New Grad Backend Software Engineer",
  normalizedTitle: "new grad backend software engineer",
  description: "Entry-level role for 2027 graduates. C++ and Python are preferred.",
  employmentType: "FULL_TIME",
  seniority: "ENTRY_LEVEL",
  domains: ["SOFTWARE"],
  skills: ["C++", "Python"],
  minimumExperienceMonths: 0,
  eligibleGraduationYears: [2027],
  locations: ["Bengaluru"],
  workMode: "HYBRID",
  sourceUrl: "https://example.com/jobs/1",
  applyUrl: "https://example.com/jobs/1/apply",
  discoveredAt: new Date("2026-09-28T00:00:00.000Z"),
  evidence: []
};

const sdeProfile: CareerProfile = {
  id: "profile_sde",
  name: "Backend SDE",
  domain: "SOFTWARE",
  graduationYear: 2027,
  experienceMonths: 0,
  preferredRoles: ["Backend Engineer", "Software Engineer"],
  preferredLocations: ["Bengaluru", "Remote"],
  preferredWorkModes: ["HYBRID", "REMOTE"],
  targetCompanies: ["NVIDIA"],
  excludedCompanies: [],
  includedKeywords: [],
  excludedKeywords: [],
  skills: ["C++", "TypeScript", "Python"],
  seeksEmploymentTypes: ["FULL_TIME"]
};

describe("classifyJobDomain", () => {
  it("detects software jobs from title and description signals", () => {
    const result = classifyJobDomain(baseJob);

    assert.deepEqual(result.domains, ["SOFTWARE"]);
    assert.equal(result.evidence.length > 0, true);
  });

  it("detects mechanical and civil jobs without treating them as software", () => {
    const mechanical = classifyJobDomain({
      ...baseJob,
      title: "Mechanical Design Engineer",
      description: "Design manufacturing tooling using SolidWorks and FEA.",
      skills: ["SolidWorks", "FEA"]
    });
    const civil = classifyJobDomain({
      ...baseJob,
      title: "Civil Structural Engineer",
      description: "Create Revit and AutoCAD models for construction projects.",
      skills: ["Revit", "AutoCAD"]
    });

    assert.deepEqual(mechanical.domains, ["MECHANICAL"]);
    assert.deepEqual(civil.domains, ["CIVIL"]);
  });
});

describe("job identity", () => {
  it("removes tracking parameters without removing job identifiers", () => {
    assert.equal(
      canonicalizeJobUrl("https://boards.greenhouse.io/acme/jobs/123?gh_src=abc&utm_source=linkedin"),
      "https://boards.greenhouse.io/acme/jobs/123"
    );
    assert.equal(
      canonicalizeJobUrl("https://careers.example.com/job?jobSeqNo=ABC123&utm_medium=email"),
      "https://careers.example.com/job?jobSeqNo=ABC123"
    );
  });

  it("builds the same fingerprint regardless of location order", () => {
    const left = buildJobFingerprint({ companyName: "Example Co", normalizedTitle: "backend engineer", locations: ["Pune", "Bengaluru"] });
    const right = buildJobFingerprint({ companyName: "example co", normalizedTitle: "backend engineer", locations: ["Bengaluru", "Pune"] });
    assert.equal(left, right);
  });
});

describe("roleTitleMatchScore", () => {
  it("matches meaningful role terms without relying on the generic engineer token", () => {
    assert.equal(roleTitleMatchScore("Backend Software Engineer", "Backend Engineer"), 1);
    assert.equal(roleTitleMatchScore("Mechanical Design Engineer", "Backend Engineer"), 0);
  });
});

describe("evaluateEligibility", () => {
  it("accepts a fresher-friendly job matching the profile", () => {
    const result = evaluateEligibility(baseJob, sdeProfile);

    assert.equal(result.eligibility, "ELIGIBLE");
    assert.equal(result.reasons.some((reason) => reason.includes("fresher") || reason.includes("entry-level")), true);
  });

  it("rejects jobs requiring more experience than the profile has", () => {
    const result = evaluateEligibility(
      {
        ...baseJob,
        minimumExperienceMonths: 24
      },
      sdeProfile
    );

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.deepEqual(result.reasons, []);
    assert.equal(result.gaps[0], "Required experience is greater than this profile's experience");
  });

  it("rejects explicitly senior roles for fresher profiles without numeric experience metadata", () => {
    const { minimumExperienceMonths: _minimumExperienceMonths, ...jobWithoutExperience } = baseJob;
    const result = evaluateEligibility(
      {
        ...jobWithoutExperience,
        title: "Sr/Staff Backend Engineer",
        normalizedTitle: "sr staff backend engineer",
        seniority: "SENIOR"
      },
      sdeProfile
    );

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.equal(result.gaps[0], "Role title indicates a senior-level position");
  });

  it("rejects jobs with excluded companies", () => {
    const result = evaluateEligibility(baseJob, {
      ...sdeProfile,
      excludedCompanies: ["NVIDIA"]
    });

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.equal(result.gaps[0], "Company is excluded by this profile");
  });

  it("rejects onsite or hybrid jobs outside the profile's preferred locations", () => {
    const result = evaluateEligibility(
      {
        ...baseJob,
        locations: ["San Francisco, USA"]
      },
      {
        ...sdeProfile,
        preferredLocations: ["India", "Remote"],
        citizenshipCountry: "India",
        includeInternationalRoles: true
      }
    );

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.equal(result.gaps[0], "Job location is outside this profile's preferred locations");
  });

  it("allows international jobs when the profile explicitly includes that location", () => {
    const result = evaluateEligibility(
      {
        ...baseJob,
        locations: ["San Francisco, USA"]
      },
      {
        ...sdeProfile,
        preferredLocations: ["India", "USA", "Remote"],
        citizenshipCountry: "India",
        includeInternationalRoles: true
      }
    );

    assert.equal(result.eligibility, "ELIGIBLE");
  });

  it("hides foreign jobs by default for an India-based profile", () => {
    const result = evaluateEligibility(
      {
        ...baseJob,
        locations: ["San Francisco, USA"]
      },
      {
        ...sdeProfile,
        preferredLocations: ["India", "USA", "Remote"],
        citizenshipCountry: "India",
        includeInternationalRoles: false
      }
    );

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.equal(result.gaps[0], "Job is outside this profile's default work-authorization country");
  });

  it("hides US jobs expressed with a city and state abbreviation by default", () => {
    const result = evaluateEligibility(
      { ...baseJob, locations: ["Austin, TX"], workMode: "UNKNOWN" },
      { ...sdeProfile, citizenshipCountry: "India", includeInternationalRoles: false }
    );

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.equal(result.gaps[0], "Job is outside this profile's default work-authorization country");
  });

  it("does not treat a country-specific remote role as globally remote", () => {
    const result = evaluateEligibility(
      { ...baseJob, locations: ["Remote, United States"], workMode: "REMOTE" },
      { ...sdeProfile, citizenshipCountry: "India", includeInternationalRoles: false }
    );

    assert.equal(result.eligibility, "INELIGIBLE");
  });

  it("recognizes Budapest as an international location for an India-based profile", () => {
    const result = evaluateEligibility(
      { ...baseJob, locations: ["Hungary, Budapest"] },
      { ...sdeProfile, citizenshipCountry: "India", includeInternationalRoles: false }
    );

    assert.equal(result.eligibility, "INELIGIBLE");
  });

  it("treats an India preference as matching a known Indian city", () => {
    const result = evaluateEligibility(baseJob, {
      ...sdeProfile,
      preferredLocations: ["India"]
    });

    assert.equal(result.eligibility, "ELIGIBLE");
  });
});

describe("buildRecommendation", () => {
  it("produces a high score for a strong profile match", () => {
    const result = buildRecommendation(baseJob, sdeProfile, new Date("2026-09-28T12:00:00.000Z"));

    assert.equal(result.eligibility, "ELIGIBLE");
    assert.equal(result.score >= 75, true);
    assert.equal(result.scoreVersion, "deterministic-v1");
  });

  it("scores ineligible jobs as zero", () => {
    const result = buildRecommendation(
      {
        ...baseJob,
        eligibleGraduationYears: [2025]
      },
      sdeProfile,
      new Date("2026-09-28T12:00:00.000Z")
    );

    assert.equal(result.eligibility, "INELIGIBLE");
    assert.equal(result.score, 0);
  });
});

describe("suggestSkillsFromText", () => {
  it("extracts deterministic skill suggestions from resume text", () => {
    const suggestions = suggestSkillsFromText("Built backend services with TypeScript, Node.js, PostgreSQL and C++.");

    assert.deepEqual(
      suggestions.map((suggestion) => suggestion.skill),
      ["C++", "Node.js", "PostgreSQL", "TypeScript"]
    );
  });
});

describe("suggestProfileTargetsFromText", () => {
  it("suggests target roles and domains from resume text", () => {
    const suggestions = suggestProfileTargetsFromText(
      "Built REST APIs with Node and Express. Also wrote RTL modules in Verilog."
    );

    assert.deepEqual(
      suggestions.roles.map((suggestion) => suggestion.role),
      ["Backend Engineer", "RTL Design Engineer"]
    );
    assert.deepEqual(
      suggestions.domains.map((suggestion) => suggestion.domain),
      ["DIGITAL_HARDWARE", "SOFTWARE"]
    );
  });
});


describe("work authorization strictness", () => {
  const baseJob = {
    id: "job",
    companyName: "Acme",
    title: "Software Engineer",
    normalizedTitle: "software engineer",
    description: "Build backend services.",
    employmentType: "FULL_TIME",
    seniority: "UNKNOWN",
    domains: ["SOFTWARE"],
    skills: [],
    locations: [] as string[],
    workMode: "UNKNOWN",
    sourceUrl: "https://example.com/jobs/1",
    applyUrl: "https://example.com/jobs/1",
    discoveredAt: new Date(),
    evidence: []
  } as const;
  const profile = {
    id: "p",
    name: "India SDE",
    domain: "SOFTWARE",
    experienceMonths: 0,
    preferredRoles: [],
    preferredLocations: ["India", "Remote"],
    preferredWorkModes: [],
    targetCompanies: [],
    excludedCompanies: [],
    includedKeywords: [],
    excludedKeywords: [],
    skills: [],
    seeksEmploymentTypes: []
  } as const;

  function eligibilityFor(locations: string[], workMode: "REMOTE" | "UNKNOWN" = "UNKNOWN") {
    return buildRecommendation({ ...baseJob, locations, workMode } as never, profile as never).eligibility;
  }

  it("rejects foreign, unrecognised and unstated locations for a home-country profile", () => {
    assert.equal(eligibilityFor(["San Francisco"]), "INELIGIBLE");
    assert.equal(eligibilityFor(["Remote - US"], "REMOTE"), "INELIGIBLE");
    assert.equal(eligibilityFor(["Lisbon, Portugal"]), "INELIGIBLE");
    assert.equal(eligibilityFor(["Somewhere Unknown"]), "INELIGIBLE");
    assert.equal(eligibilityFor([]), "INELIGIBLE");
  });

  it("accepts home-country and location-neutral remote jobs", () => {
    assert.notEqual(eligibilityFor(["Bengaluru, India"]), "INELIGIBLE");
    assert.notEqual(eligibilityFor(["Remote - India"], "REMOTE"), "INELIGIBLE");
    assert.notEqual(eligibilityFor(["Remote"], "REMOTE"), "INELIGIBLE");
    assert.notEqual(eligibilityFor([], "REMOTE"), "INELIGIBLE");
  });
});

describe("jobCountries", () => {
  it("is a superset of what home-country eligibility accepts", () => {
    const cases: Array<[string[], "REMOTE" | "ONSITE"]> = [
      [["Bengaluru, India"], "ONSITE"],
      [["Remote - India"], "REMOTE"],
      [["Remote"], "REMOTE"],
      [[], "REMOTE"],
      [["Pune", "Austin, TX"], "HYBRID" as never]
    ];
    const keys = homeCountryKeys("India");
    for (const [locations, workMode] of cases) {
      const job = { locations, workMode };
      assert.ok(jobCountries(job).some((key) => keys.includes(key)), `${locations.join("|")} must pass prefilter`);
    }
  });

  it("excludes foreign and unstated onsite jobs", () => {
    const keys = homeCountryKeys("India");
    assert.ok(!jobCountries({ locations: ["Austin, TX"], workMode: "ONSITE" }).some((key) => keys.includes(key)));
    assert.deepEqual(jobCountries({ locations: [], workMode: "ONSITE" }), []);
  });
});

describe("job niches", () => {
  const base = { title: "Backend Engineer", description: "", companyName: "Acme", workMode: "ONSITE" as const };

  it("tags web3 and climate from strong title or company signals", () => {
    assert.deepEqual(classifyJobNiches({ ...base, title: "Solidity Smart Contract Engineer" }), ["WEB3"]);
    assert.deepEqual(classifyJobNiches({ ...base, companyName: "Solar Grid Climate Labs" }), ["CLIMATE"]);
  });

  it("needs three distinct description terms and ignores single stray mentions", () => {
    assert.deepEqual(classifyJobNiches({ ...base, description: "We value sustainability." }), []);
    assert.deepEqual(classifyJobNiches({ ...base, description: "Renewable energy and battery storage." }), []);
    assert.deepEqual(
      classifyJobNiches({ ...base, description: "Build tooling for renewable energy, battery storage and grid operators." }),
      ["CLIMATE"]
    );
  });

  it("adds REMOTE for remote jobs and keeps source hints", () => {
    assert.deepEqual(classifyJobNiches({ ...base, workMode: "REMOTE", domains: ["SOFTWARE"] }, ["WEB3"]), ["REMOTE", "WEB3"]);
  });

  it("does not let a company hint tag sales, legal or finance roles", () => {
    for (const [title, domains] of [
      ["Enterprise Account Executive", ["SALES"]],
      ["Contracts Manager", ["GENERAL"]],
      ["Financial Analyst", ["FINANCE"]],
      ["Recruiter", ["HUMAN_RESOURCES"]]
    ] as const) {
      assert.deepEqual(classifyJobNiches({ ...base, title, domains: [...domains] }, ["AI"]), [], title);
    }
    assert.deepEqual(classifyJobNiches({ ...base, title: "Machine Learning Engineer", domains: ["DATA_ML"] }, ["AI"]), ["AI"]);
  });

  it("still tags a non-core role when its own text names the niche", () => {
    assert.deepEqual(
      classifyJobNiches({ ...base, title: "Sales Lead, Blockchain Infrastructure", domains: ["SALES"] }, ["AI"]),
      ["WEB3"]
    );
  });

  it("makes jobs outside a profile's niches ineligible", () => {
    const profile = {
      id: "p", name: "n", domain: "SOFTWARE" as const, experienceMonths: 0, preferredRoles: [], preferredLocations: [],
      preferredWorkModes: [], preferredNiches: ["WEB3"], targetCompanies: [], excludedCompanies: [], includedKeywords: [],
      excludedKeywords: [], skills: [], seeksEmploymentTypes: []
    };
    const job = {
      id: "j", companyName: "Acme", title: "Engineer", normalizedTitle: "engineer", description: "", employmentType: "FULL_TIME" as const,
      seniority: "ENTRY_LEVEL" as const, domains: ["SOFTWARE" as const], skills: [], locations: ["Pune, India"],
      workMode: "ONSITE" as const, sourceUrl: "https://x.com/jobs/1", applyUrl: "https://x.com/jobs/1", discoveredAt: new Date(), evidence: []
    };
    assert.equal(evaluateEligibility({ ...job, niches: ["CLIMATE"] }, profile).eligibility, "INELIGIBLE");
    assert.notEqual(evaluateEligibility({ ...job, niches: ["WEB3"] }, profile).eligibility, "INELIGIBLE");
    assert.equal(evaluateEligibility(job, profile).eligibility, "INELIGIBLE");
  });
});

describe("precise matching", () => {
  const profile = (overrides: Record<string, unknown> = {}) => ({
    id: "p", name: "n", domain: "SOFTWARE" as const, experienceMonths: 24, preferredRoles: ["Backend Engineer"],
    preferredLocations: ["Bengaluru"], preferredWorkModes: [], targetCompanies: [], excludedCompanies: [],
    includedKeywords: [], excludedKeywords: [], skills: [], seeksEmploymentTypes: [], ...overrides
  });
  const job = (overrides: Record<string, unknown> = {}) => ({
    id: "j", companyName: "Acme", title: "Backend Engineer", normalizedTitle: "backend engineer", description: "",
    employmentType: "FULL_TIME" as const, seniority: "ENTRY_LEVEL" as const, domains: ["SOFTWARE" as const], skills: [],
    locations: ["Bengaluru, India"], workMode: "ONSITE" as const, sourceUrl: "https://x.com/jobs/1",
    applyUrl: "https://x.com/jobs/1", discoveredAt: new Date(), evidence: [], ...overrides
  });
  const eligibility = (j: object, p: object) => evaluateEligibility(j as never, p as never).eligibility;

  it("matches cities and metro aliases but not other cities in the same country", () => {
    assert.notEqual(eligibility(job(), profile()), "INELIGIBLE");
    assert.notEqual(eligibility(job({ locations: ["Bangalore, Karnataka"] }), profile()), "INELIGIBLE");
    assert.equal(eligibility(job({ locations: ["Mumbai, India"] }), profile()), "INELIGIBLE");
    assert.equal(eligibility(job({ locations: ["Pune, India"] }), profile({ preferredLocations: ["Delhi NCR"] })), "INELIGIBLE");
    assert.notEqual(eligibility(job({ locations: ["Gurugram, India"] }), profile({ preferredLocations: ["Delhi NCR"] })), "INELIGIBLE");
  });

  it("treats a country preference as any place in that country, and a country-only job as a loose match", () => {
    assert.notEqual(eligibility(job({ locations: ["Mumbai, India"] }), profile({ preferredLocations: ["India"] })), "INELIGIBLE");
    assert.equal(eligibility(job({ locations: ["India"] }), profile()), "POSSIBLY_ELIGIBLE");
  });

  it("enforces required experience and the stated upper range", () => {
    assert.equal(eligibility(job({ minimumExperienceMonths: 36 }), profile()), "INELIGIBLE");
    assert.notEqual(eligibility(job({ minimumExperienceMonths: 24 }), profile()), "INELIGIBLE");
    assert.equal(eligibility(job({ minimumExperienceMonths: 0, maximumExperienceMonths: 24 }), profile({ experienceMonths: 60 })), "INELIGIBLE");
    assert.notEqual(eligibility(job({ minimumExperienceMonths: 0, maximumExperienceMonths: 24 }), profile({ experienceMonths: 30 })), "INELIGIBLE");
  });

  it("hides fresher and intern roles from experienced profiles unless they ask for internships", () => {
    const experienced = profile({ experienceMonths: 60 });
    assert.equal(eligibility(job({ seniority: "FRESHER" }), experienced), "INELIGIBLE");
    assert.equal(eligibility(job({ employmentType: "INTERNSHIP" }), experienced), "INELIGIBLE");
    assert.notEqual(eligibility(job({ employmentType: "INTERNSHIP" }), profile({ experienceMonths: 60, seeksEmploymentTypes: ["INTERNSHIP"] })), "INELIGIBLE");
  });

  it("matches roles precisely", () => {
    assert.equal(roleTitleMatches("Backend Developer", "Backend Engineer"), true);
    assert.equal(roleTitleMatches("Software Engineer II", "Backend Engineer"), true);
    assert.equal(roleTitleMatches("Software Test Engineer", "Software Engineer"), false);
    assert.equal(roleTitleMatches("Backend Test Engineer", "Backend Engineer"), false);
    assert.equal(roleTitleMatches("Data Engineer", "Data Scientist"), false);
    assert.equal(roleTitleMatches("Data Scientist, NLP", "Data Scientist"), true);
    assert.equal(roleTitleMatches("ML Engineer", "Machine Learning Engineer"), true);
    assert.equal(roleTitleMatches("Software Development Manager", "Software Engineer"), false);
    assert.equal(roleTitleMatches("Firmware Engineer", "Embedded Engineer"), true);
    assert.equal(roleTitleMatches("Sales Engineer", "Backend Engineer"), false);
  });
});

describe("strict experience gate", () => {
  const fresher = {
    id: "p", name: "n", domain: "SOFTWARE" as const, experienceMonths: 0, preferredRoles: [], preferredLocations: [],
    preferredWorkModes: [], targetCompanies: [], excludedCompanies: [], includedKeywords: [], excludedKeywords: [],
    skills: [], seeksEmploymentTypes: []
  };
  const job = (overrides: Record<string, unknown>) => ({
    id: "j", companyName: "Acme", title: "Engineer", normalizedTitle: "engineer", description: "", employmentType: "FULL_TIME" as const,
    seniority: "UNKNOWN" as const, domains: ["SOFTWARE" as const], skills: [], locations: ["Pune, India"],
    workMode: "ONSITE" as const, sourceUrl: "https://x.com/jobs/1", applyUrl: "https://x.com/jobs/1", discoveredAt: new Date(),
    evidence: [], ...overrides
  });
  const verdict = (overrides: Record<string, unknown>, profile = fresher) =>
    evaluateEligibility(job(overrides) as never, profile as never).eligibility;

  it("never shows a fresher a role that asks for any years", () => {
    assert.equal(verdict({ minimumExperienceMonths: 96 }), "INELIGIBLE");
    assert.equal(verdict({ minimumExperienceMonths: 12 }), "INELIGIBLE");
    assert.equal(verdict({ minimumExperienceMonths: 6 }), "INELIGIBLE");
    assert.notEqual(verdict({ minimumExperienceMonths: 0 }), "INELIGIBLE");
  });

  it("hides mid-level and senior roles from freshers even when no number is stated", () => {
    assert.equal(verdict({ seniority: "MID_LEVEL" }), "INELIGIBLE");
    assert.equal(verdict({ seniority: "SENIOR" }), "INELIGIBLE");
    assert.equal(verdict({ seniority: "MID_LEVEL" }, { ...fresher, experienceMonths: 18 }), "INELIGIBLE");
    assert.notEqual(verdict({ seniority: "MID_LEVEL" }, { ...fresher, experienceMonths: 30 }), "INELIGIBLE");
  });

  it("ranks postings that state a fitting requirement above ones that never say", () => {
    const stated = buildRecommendation(job({ minimumExperienceMonths: 0, seniority: "ENTRY_LEVEL" }) as never, fresher as never).score;
    const unstated = buildRecommendation(job({}) as never, fresher as never).score;
    assert.ok(stated > unstated, `${stated} > ${unstated}`);
  });
});
