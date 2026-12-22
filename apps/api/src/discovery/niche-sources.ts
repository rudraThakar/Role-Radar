import type { CompanyStage, JobNiche, ProfileDomain } from "@roleradar/domain";

import type { DiscoveryProvider } from "./source-registry.js";

type NicheSource = [
  id: string,
  companyName: string,
  careersUrl: string,
  provider: DiscoveryProvider,
  domains: ProfileDomain[],
  niches: JobNiche[],
  stage?: CompanyStage
];

const software: ProfileDomain[] = ["SOFTWARE", "DATA_ML", "PRODUCT", "DESIGN"];
const business: ProfileDomain[] = ["FINANCE", "SALES", "MARKETING", "HUMAN_RESOURCES", "OPERATIONS"];
const industrial: ProfileDomain[] = ["MECHANICAL", "CIVIL", "ELECTRICAL", "OPERATIONS", "DIGITAL_HARDWARE", "EMBEDDED"];

// Boards below were checked against each provider's public API and returned
// open postings. Niche tags here are a floor: the text classifier adds more.
export const nicheSources: NicheSource[] = [
  // Web3 & crypto
  ["bitgo-greenhouse", "BitGo", "https://boards.greenhouse.io/bitgo", "GREENHOUSE", [...software, ...business], ["WEB3", "FINTECH"], "STARTUP"],
  ["gemini-greenhouse", "Gemini", "https://boards.greenhouse.io/gemini", "GREENHOUSE", [...software, ...business], ["WEB3", "FINTECH"]],
  ["fireblocks-greenhouse", "Fireblocks", "https://boards.greenhouse.io/fireblocks", "GREENHOUSE", software, ["WEB3", "CYBERSECURITY"], "STARTUP"],
  ["blockchain-greenhouse", "Blockchain.com", "https://boards.greenhouse.io/blockchain", "GREENHOUSE", [...software, ...business], ["WEB3"]],
  ["moonpay-lever", "MoonPay", "https://jobs.lever.co/moonpay", "LEVER", [...software, ...business], ["WEB3", "FINTECH"], "STARTUP"],
  ["ledger-ashby", "Ledger", "https://jobs.ashbyhq.com/ledger", "ASHBY", [...software, ...business], ["WEB3"], "STARTUP"],
  ["phantom-ashby", "Phantom", "https://jobs.ashbyhq.com/phantom", "ASHBY", software, ["WEB3"], "STARTUP"],
  ["uniswap-ashby", "Uniswap Labs", "https://jobs.ashbyhq.com/uniswap", "ASHBY", software, ["WEB3"], "STARTUP"],
  ["opensea-ashby", "OpenSea", "https://jobs.ashbyhq.com/opensea", "ASHBY", software, ["WEB3"], "STARTUP"],
  ["paradigm-ashby", "Paradigm", "https://jobs.ashbyhq.com/paradigm", "ASHBY", [...software, ...business], ["WEB3"], "STARTUP"],
  ["magiceden-ashby", "Magic Eden", "https://jobs.ashbyhq.com/magiceden", "ASHBY", software, ["WEB3"], "STARTUP"],
  ["circle-ashby", "Circle", "https://jobs.ashbyhq.com/circle", "ASHBY", [...software, ...business], ["WEB3", "FINTECH"]],
  // Climate & clean energy
  ["formenergy-ashby", "Form Energy", "https://jobs.ashbyhq.com/formenergy", "ASHBY", [...industrial, ...software], ["CLIMATE"], "STARTUP"],
  ["redwood-greenhouse", "Redwood Materials", "https://boards.greenhouse.io/redwoodmaterials", "GREENHOUSE", [...industrial, ...software], ["CLIMATE"], "STARTUP"],
  ["twelve-ashby", "Twelve", "https://jobs.ashbyhq.com/twelve", "ASHBY", [...industrial, ...software], ["CLIMATE"], "STARTUP"],
  ["arcadia-lever", "Arcadia", "https://jobs.lever.co/arcadia", "LEVER", [...software, ...business], ["CLIMATE"], "STARTUP"],
  ["oklo-greenhouse", "Oklo", "https://boards.greenhouse.io/oklo", "GREENHOUSE", [...industrial, ...software], ["CLIMATE"], "STARTUP"],
  ["watershed-greenhouse", "Watershed", "https://boards.greenhouse.io/watershed", "GREENHOUSE", [...software, ...business], ["CLIMATE"], "STARTUP"],
  // Fintech, open source
  ["razorpay-greenhouse", "Razorpay", "https://boards.greenhouse.io/razorpaysoftwareprivatelimited", "GREENHOUSE", [...software, ...business], ["FINTECH"]],
  ["mozilla-greenhouse", "Mozilla", "https://boards.greenhouse.io/mozilla", "GREENHOUSE", software, ["OPEN_SOURCE"]],
  // Additional verified boards
  ["block-greenhouse", "Block", "https://boards.greenhouse.io/block", "GREENHOUSE", [...software, ...business], ["FINTECH"]],
  ["sofi-greenhouse", "SoFi", "https://boards.greenhouse.io/sofi", "GREENHOUSE", [...software, ...business], ["FINTECH"]],
  ["instructure-ashby", "Instructure", "https://jobs.ashbyhq.com/instructure", "ASHBY", software, ["EDTECH"]],
  ["khanacademy-greenhouse", "Khan Academy", "https://boards.greenhouse.io/khanacademy", "GREENHOUSE", software, ["EDTECH"]],
  ["agoda-greenhouse", "Agoda", "https://boards.greenhouse.io/agoda", "GREENHOUSE", [...software, ...business], []],
  ["kayak-ashby", "KAYAK", "https://jobs.ashbyhq.com/kayak", "ASHBY", software, []],
  ["newrelic-greenhouse", "New Relic", "https://boards.greenhouse.io/newrelic", "GREENHOUSE", software, []],
  ["tripadvisor-greenhouse", "Tripadvisor", "https://boards.greenhouse.io/tripadvisor", "GREENHOUSE", software, []],
  ["atlan-ashby", "Atlan", "https://jobs.ashbyhq.com/atlan", "ASHBY", software, [], "STARTUP"],
  // Remote-first employers
  ["oyster-ashby", "Oyster", "https://jobs.ashbyhq.com/oyster", "ASHBY", [...software, ...business], [], "STARTUP"],
  ["toptal-lever", "Toptal", "https://jobs.lever.co/toptal", "LEVER", [...software, ...business], []],
  // Space, health, education, gaming
  ["rocketlab-greenhouse", "Rocket Lab", "https://boards.greenhouse.io/rocketlab", "GREENHOUSE", [...industrial, ...software], ["SPACE"]],
  ["relativity-greenhouse", "Relativity Space", "https://boards.greenhouse.io/relativity", "GREENHOUSE", [...industrial, ...software], ["SPACE"], "STARTUP"],
  ["ginkgo-greenhouse", "Ginkgo Bioworks", "https://boards.greenhouse.io/ginkgobioworks", "GREENHOUSE", [...software, "RESEARCH"], ["HEALTHTECH"]],
  ["duolingo-greenhouse", "Duolingo", "https://boards.greenhouse.io/duolingo", "GREENHOUSE", software, ["EDTECH"]],
  ["epicgames-greenhouse", "Epic Games", "https://boards.greenhouse.io/epicgames", "GREENHOUSE", software, ["GAMING"]]
];

// Niche tags for sources already in the main catalog. Keyed by source id so the
// hint survives the database round trip (the table stores no niche column).
const existingSourceNiches: Record<string, JobNiche[]> = {
  "coinbase-greenhouse": ["WEB3", "FINTECH"],
  "ripple-greenhouse": ["WEB3", "FINTECH"],
  "consensys-greenhouse": ["WEB3"],
  "alchemy-ashby": ["WEB3"],
  "paxos-ashby": ["WEB3", "FINTECH"],
  "stripe-greenhouse": ["FINTECH"],
  "plaid-ashby": ["FINTECH"],
  "ramp-ashby": ["FINTECH"],
  "razorpay-greenhouse": ["FINTECH"],
  "paytm-lever": ["FINTECH"],
  "cred-lever": ["FINTECH"],
  "fampay-lever": ["FINTECH"],
  "navi-ashby": ["FINTECH"],
  "anthropic-greenhouse": ["AI"],
  "openai-ashby": ["AI"],
  "cohere-ashby": ["AI"],
  "perplexity-ashby": ["AI"],
  "mistral-lever": ["AI"],
  "anyscale-lever": ["AI"],
  "elevenlabs-ashby": ["AI"],
  "harvey-ashby": ["AI"],
  "runway-ashby": ["AI"],
  "sarvam-ashby": ["AI"],
  "writer-ashby": ["AI"],
  "modal-ashby": ["AI"],
  "scale-ai-greenhouse": ["AI"],
  "snyk-ashby": ["CYBERSECURITY"],
  "wiz-ashby": ["CYBERSECURITY"],
  "vanta-ashby": ["CYBERSECURITY"],
  "drata-ashby": ["CYBERSECURITY"],
  "safe-security-lever": ["CYBERSECURITY"],
  "spacex-greenhouse": ["SPACE"],
  "gitlab-greenhouse": ["OPEN_SOURCE"],
  "mozilla-greenhouse": ["OPEN_SOURCE"],
  "posthog-ashby": ["OPEN_SOURCE"],
  "supabase-ashby": ["OPEN_SOURCE"]
};

const nichesBySourceId = new Map<string, JobNiche[]>(Object.entries(existingSourceNiches));
// Keyed by URL as well: the registry drops a source whose URL is already
// listed under another id, and its hints must still apply to that entry.
const nichesByUrl = new Map<string, JobNiche[]>();
for (const [id, , url, , , niches] of nicheSources) {
  if (niches.length === 0) continue;
  nichesBySourceId.set(id, niches);
  nichesByUrl.set(url, niches);
}

export function nicheHintsFor(source: { id: string; careersUrl: string }): JobNiche[] {
  return nichesBySourceId.get(source.id) ?? nichesByUrl.get(source.careersUrl) ?? [];
}
