import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { inferExperienceRange, normalizeRawJobPosting } from "./job-normalizer.js";

describe("inferExperienceRange", () => {
  it("reads minimum years with plus signs and ranges", () => {
    assert.equal(inferExperienceRange("Requires 4+ years of experience in Java").minimumMonths, 48);
    assert.deepEqual(inferExperienceRange("3-5 years of relevant experience"), { minimumMonths: 36, maximumMonths: 60 });
    assert.equal(inferExperienceRange("Minimum of five years professional experience").minimumMonths, 60);
  });

  it("takes the highest stated requirement", () => {
    const text = "8+ years of software experience, including 2+ years of experience with AWS";
    assert.equal(inferExperienceRange(text).minimumMonths, 96);
  });

  it("ignores durations that are not experience requirements", () => {
    assert.deepEqual(inferExperienceRange("We were founded 15 years ago and have grown rapidly."), {});
    assert.deepEqual(inferExperienceRange("This is a 6 months contract position."), {});
    assert.deepEqual(inferExperienceRange("You will be promoted within 2 years."), {});
  });

  it("ignores preferred qualifications", () => {
    const text = `${"Build services. ".repeat(20)} Basic qualifications: BS degree. Preferred qualifications: 2+ years of experience.`;
    assert.deepEqual(inferExperienceRange(text), {});
  });

  it("treats fresher wording as zero experience", () => {
    assert.equal(inferExperienceRange("Open to freshers and new graduates").minimumMonths, 0);
    assert.equal(inferExperienceRange("0-2 years of experience").minimumMonths, 0);
  });
});

describe("inferExperienceRange phrasing coverage", () => {
  const months = (text: string) => inferExperienceRange(text).minimumMonths;

  it("catches requirements written without the word 'experience'", () => {
    assert.equal(months("8+ years in backend development"), 96);
    assert.equal(months("5+ years of software development"), 60);
    assert.equal(months("You have at least 6 years working with distributed systems"), 72);
    assert.equal(months("Minimum 7 yrs"), 84);
    assert.equal(months("Candidates need 4 years building APIs."), 48);
  });

  it("reads varied number formats", () => {
    assert.equal(months("eight (8) years of experience"), 96);
    assert.equal(months("8 plus years of experience"), 96);
    assert.equal(months("8+yrs experience"), 96);
    assert.equal(months("5 to 8 years of experience"), 60);
    assert.equal(months("Experience: 10-12 years"), 120);
    assert.equal(months("2.5 years of experience"), 30);
    assert.equal(months("18 months of professional experience"), 18);
  });

  it("still finds a requirement after compensation words such as bonus", () => {
    const text = "We offer a competitive salary and annual bonus. Requirements: 8+ years of experience in Java.";
    assert.equal(months(text), 96);
  });

  it("ignores only genuinely optional sections and sentences", () => {
    assert.equal(months("Requirements: BS degree. Preferred qualifications: 2+ years of experience."), undefined);
    assert.equal(months("Minimum qualifications: 2 years of experience. Nice to have: 8 years of Kubernetes."), 24);
    assert.equal(months("Experience with Kubernetes for 2+ years is a plus."), undefined);
  });

  it("treats a heavily 'preferred' experience figure as a senior posting, but only when nothing is required", () => {
    assert.equal(months("Requirements: BS degree. Preferred qualifications: 6+ years of experience."), 72);
    assert.equal(months("Minimum qualifications: 1 year of experience. Preferred qualifications: 8 years."), 12);
  });

  it("does not let 'ideally' later in the sentence hide the requirement", () => {
    assert.equal(months("Have 6+ years of experience building production software, ideally in fintech."), 72);
    assert.equal(months("Ideally 2 years of experience with Go."), undefined);
  });

  it("keeps real requirements that mention contract or market", () => {
    assert.equal(months("This contract role requires 5+ years of experience."), 60);
    assert.equal(months("5+ years of experience building products for customers in a competitive market"), 60);
  });

  it("does not mistake company age or contract length for experience", () => {
    assert.equal(months("Our company has 20 years in business."), undefined);
    assert.equal(months("12 months contract with extension"), undefined);
    assert.equal(months("Notice period of 3 months"), undefined);
  });
});

describe("normalizeRawJobPosting seniority", () => {
  const base = { companyName: "Acme", description: "Build things.", sourceUrl: "https://example.com/jobs/1" };

  it("marks senior titles and numbered levels", () => {
    assert.equal(normalizeRawJobPosting({ ...base, title: "Engineering Manager" }).seniority, "SENIOR");
    assert.notEqual(normalizeRawJobPosting({ ...base, title: "Product Manager" }).seniority, "SENIOR");
    assert.equal(normalizeRawJobPosting({ ...base, title: "Software Engineer III" }).seniority, "SENIOR");
    assert.equal(normalizeRawJobPosting({ ...base, title: "Software Engineer II" }).seniority, "MID_LEVEL");
    assert.equal(normalizeRawJobPosting({ ...base, title: "Software Development Engineer III DevOps" }).seniority, "SENIOR");
    assert.equal(normalizeRawJobPosting({ ...base, title: "SDE IV (ML Engineering)" }).seniority, "SENIOR");
    assert.equal(normalizeRawJobPosting({ ...base, title: "Software Engineer II - Payments" }).seniority, "MID_LEVEL");
  });

  it("does not invent a level when nothing indicates one", () => {
    assert.equal(normalizeRawJobPosting({ ...base, title: "Software Engineer" }).seniority, "UNKNOWN");
  });
});

describe("seniority from description wording", () => {
  const base = { companyName: "Acme", sourceUrl: "https://boards.greenhouse.io/acme/jobs/1", locations: ["Pune"] };
  it("flags senior hires that never state a number", () => {
    assert.equal(
      normalizeRawJobPosting({ ...base, title: "Backend Engineer", description: "We are looking for a seasoned engineer to own our platform." }).seniority,
      "SENIOR"
    );
    assert.equal(
      normalizeRawJobPosting({ ...base, title: "Backend Engineer", description: "You will lead a team of 6 engineers." }).seniority,
      "SENIOR"
    );
  });
});
