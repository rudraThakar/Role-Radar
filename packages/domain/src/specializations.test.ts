import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { classifyJobDomain, classifySpecializations, roleTitleMatches, sharesSpecialization, splitTagSelection } from "./index.js";

const matches = (role: string, title: string): boolean => roleTitleMatches(title, role) || sharesSpecialization(title, role);

describe("specializations", () => {
  const relevant: Array<[string, string]> = [
    ["RTL Design Engineer", "ASIC Design Engineer"],
    ["RTL Design Engineer", "Digital IC Design Engineer"],
    ["RTL", "Senior Engineer, RTL Design, AI Hardware"],
    ["Design Verification Engineer", "CPU Verification Engineer"],
    ["Design Verification Engineer", "Digital Mixed Signal DV Engineer"],
    ["Physical Design Engineer", "Engineer, Place and Route"],
    ["VLSI Engineer", "Physical Design Engineer-STA"],
    ["VLSI Frontend Engineer", "Design Verification Engineer"],
    ["Firmware Engineer", "Embedded Software Engineer"],
    ["Power Systems Engineer", "Service Engineer - Power System Application"],
    ["Control Systems Engineer", "PLC Automation Engineer"],
    ["Software Engineer", "Backend Engineer"],
    ["Software Engineer", "Application Developer"],
    ["Data Scientist", "Data Scientist III"]
  ];
  for (const [role, title] of relevant) it(`${role} sees ${title}`, () => assert.equal(matches(role, title), true));

  const irrelevant: Array<[string, string]> = [
    ["RTL Design Engineer", "Silicon Design Verification Engineer"],
    ["RTL Design Engineer", "SoC Physical Design Engineer"],
    ["RTL Design Engineer", "Digital Marketing Manager"],
    ["Design Verification Engineer", "SoC Manager, Switch Performance Verification"],
    ["Software Engineer", "Embedded Software Engineer"],
    ["Software Engineer", "Applications Engineer"],
    ["Software Engineer", "Software Test Engineer"],
    ["Firmware Engineer", "Software Engineer"],
    ["Control Systems Engineer", "Document Controller"],
    ["Control Systems Engineer", "Quality Control Specialist"],
    ["Power Systems Engineer", "Sales Engineer, Power Systems"],
    ["Frontend Engineer", "Senior CPU Front End Methodology Engineer"],
    ["VLSI Backend", "Backend Engineer"]
  ];
  for (const [role, title] of irrelevant) it(`${role} does not see ${title}`, () => assert.equal(matches(role, title), false));

  it("does not tag people who sell or hire for a field", () => {
    assert.deepEqual(classifySpecializations("DSP Product Marketing Manager"), ["DIGITAL_MARKETING"]);
    assert.deepEqual(classifySpecializations("Technical Recruiter, Firmware"), ["RECRUITING"]);
  });

  it("gives a job the domain of its field and keeps security SOC roles out of chip design", () => {
    const domains = (title: string): string[] => classifyJobDomain({ title, description: "", skills: [] }).domains;
    assert.ok(domains("Digital IC Design Engineer").includes("DIGITAL_HARDWARE"));
    assert.ok(!domains("Level 3 SOC Analyst").includes("DIGITAL_HARDWARE"));
  });

  it("combines industry and field choices", () => {
    assert.deepEqual(splitTagSelection(["SPACE", "RTL_DESIGN", "FPGA"]), [["SPACE"], ["RTL_DESIGN", "FPGA"]]);
  });
});
