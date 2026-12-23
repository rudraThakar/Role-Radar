import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchesSearchText } from "./job.repository.js";

const job = (title: string, niches: string[] = [], locations = ["Bengaluru, India"]) => ({ title, companyName: "Intel", locations, niches });

describe("job search text", () => {
  it("matches word starts, not letters inside other words", () => {
    assert.equal(matchesSearchText(job("Facilities Engineer", [], ["South Portland, ME"]), "rtl"), false);
    assert.equal(matchesSearchText(job("RTL Design Intern"), "rtl"), true);
  });
  it("combines role, company and any spelling of the city", () => {
    assert.equal(matchesSearchText(job("CPU Verification Engineer", ["DESIGN_VERIFICATION"]), "verification bangalore"), true);
    assert.equal(matchesSearchText(job("CPU Verification Engineer", ["DESIGN_VERIFICATION"]), "verification pune"), false);
  });
  it("finds the same field under another title, still honouring the other words", () => {
    const asic = job("ASIC Design Engineer", ["RTL_DESIGN"]);
    assert.equal(matchesSearchText(asic, "intel rtl"), true);
    assert.equal(matchesSearchText(asic, "nvidia rtl"), false);
  });
});
