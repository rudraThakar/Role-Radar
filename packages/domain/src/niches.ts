import type { CanonicalJob, ProfileDomain } from "./job.js";
import { normalizeText } from "./text.js";

export const jobNiches = [
  "REMOTE",
  "WEB3",
  "CLIMATE",
  "AI",
  "FINTECH",
  "HEALTHTECH",
  "CYBERSECURITY",
  "EDTECH",
  "GAMING",
  "SPACE",
  "OPEN_SOURCE"
] as const;

export type JobNiche = (typeof jobNiches)[number];

export const nicheLabels: Record<JobNiche, string> = {
  REMOTE: "Remote",
  WEB3: "Web3 & Crypto",
  CLIMATE: "Climate & Clean Energy",
  AI: "AI & LLMs",
  FINTECH: "Fintech",
  HEALTHTECH: "Healthtech & Biotech",
  CYBERSECURITY: "Cybersecurity",
  EDTECH: "Edtech",
  GAMING: "Gaming",
  SPACE: "Space & Aerospace",
  OPEN_SOURCE: "Open Source"
};

// Terms are matched on normalized text with word boundaries. A niche applies
// when a strong term is in the title or company name, or when the description
// contains at least three different terms (one of them strong). Single stray mentions never tag a job.
const nicheTerms: Record<Exclude<JobNiche, "REMOTE">, string[]> = {
  WEB3: [
    "web3", "blockchain", "ethereum", "solana", "solidity", "defi", "smart contract", "smart contracts",
    "cryptocurrency", "bitcoin", "nft", "dao", "layer 2", "zero knowledge", "zk", "token", "on chain", "onchain",
    "crypto exchange", "wallet", "staking"
  ],
  CLIMATE: [
    "climate", "clean energy", "renewable", "renewables", "solar", "wind energy", "carbon", "decarbonization",
    "decarbonisation", "sustainability", "battery storage", "ev charging", "net zero", "energy transition",
    "grid", "electrification", "climate tech", "cleantech", "hydrogen", "emissions"
  ],
  AI: [
    "artificial intelligence", "llm", "llms", "large language model", "generative ai", "genai", "deep learning",
    "foundation model", "foundation models", "machine learning", "neural network", "computer vision", "nlp"
  ],
  FINTECH: ["fintech", "payments", "neobank", "lending", "banking", "credit", "insurtech", "trading", "wealth", "payment gateway"],
  HEALTHTECH: [
    "healthtech", "health tech", "digital health", "healthcare", "clinical", "biotech", "genomics", "medical device",
    "telehealth", "patient", "drug discovery", "pharma"
  ],
  CYBERSECURITY: [
    "cybersecurity", "cyber security", "infosec", "application security", "appsec", "threat", "penetration testing",
    "vulnerability", "soc analyst", "zero trust", "security engineer", "malware"
  ],
  EDTECH: ["edtech", "education technology", "learning platform", "e learning", "online learning", "curriculum", "students", "classroom"],
  GAMING: ["game", "games", "gaming", "unity", "unreal engine", "game engine", "esports", "gameplay"],
  SPACE: ["space", "satellite", "satellites", "rocket", "aerospace", "launch vehicle", "orbital", "spacecraft", "avionics"],
  OPEN_SOURCE: ["open source", "open-source", "oss maintainer", "upstream", "community contributions"]
};

// Terms too ambiguous to count as a title/company signal on their own.
const weakTitleTerms = new Set(["token", "wallet", "grid", "credit", "students", "patient", "threat", "game", "space", "upstream", "carbon"]);

const compiled = Object.fromEntries(
  Object.entries(nicheTerms).map(([niche, terms]) => [
    niche,
    terms.map((term) => ({ term, pattern: new RegExp(`(?:^| )${escapeRegExp(normalizeText(term))}(?: |$)`), weak: weakTitleTerms.has(term) }))
  ])
) as Record<Exclude<JobNiche, "REMOTE">, Array<{ term: string; pattern: RegExp; weak: boolean }>>;

const productDomains: ProfileDomain[] = ["SOFTWARE", "DATA_ML", "RESEARCH", "PRODUCT", "DESIGN"];
const hardwareDomains: ProfileDomain[] = ["DIGITAL_HARDWARE", "EMBEDDED", "ELECTRICAL", "MECHANICAL", "CIVIL"];

// A company-level hint ("this employer works in climate") only covers roles
// that do the niche's work. Sales, legal, finance, HR and similar roles at the
// same employer need their own textual evidence.
const hintCoreDomains: Record<Exclude<JobNiche, "REMOTE">, ProfileDomain[]> = {
  WEB3: productDomains,
  CLIMATE: [...productDomains, ...hardwareDomains],
  AI: productDomains,
  FINTECH: productDomains,
  HEALTHTECH: productDomains,
  CYBERSECURITY: productDomains,
  EDTECH: productDomains,
  GAMING: productDomains,
  SPACE: [...productDomains, ...hardwareDomains],
  OPEN_SOURCE: productDomains
};

export function classifyJobNiches(
  job: Pick<CanonicalJob, "title" | "description" | "companyName" | "workMode"> & { domains?: readonly ProfileDomain[] },
  hints: readonly JobNiche[] = []
): JobNiche[] {
  const found = new Set<JobNiche>();
  if (job.workMode === "REMOTE") found.add("REMOTE");
  const domains = job.domains ?? [];
  for (const hint of hints) {
    if (hint === "REMOTE") continue;
    if (domains.some((domain) => hintCoreDomains[hint].includes(domain))) found.add(hint);
  }

  const headline = normalizeText(`${job.title} ${job.companyName}`);
  const description = normalizeText(job.description);

  for (const niche of Object.keys(compiled) as Array<keyof typeof compiled>) {
    if (found.has(niche)) continue;
    const rules = compiled[niche];
    if (rules.some((rule) => !rule.weak && rule.pattern.test(headline))) {
      found.add(niche);
      continue;
    }
    const hits = rules.filter((rule) => rule.pattern.test(description));
    if (hits.length >= 3 && hits.some((rule) => !rule.weak)) found.add(niche);
  }

  return jobNiches.filter((niche) => found.has(niche));
}

export function isJobNiche(value: string): value is JobNiche {
  return (jobNiches as readonly string[]).includes(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
