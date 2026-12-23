import type { ProfileDomain } from "./job.js";
import { classifyJobNiches, jobNiches, nicheLabels, type JobNiche } from "./niches.js";
import { normalizeText } from "./text.js";

/**
 * Fields of work, recognised from job titles. Employers name the same job in
 * many ways ("RTL Design", "ASIC Design", "Digital IC Design"), so matching,
 * niche browsing and search all resolve titles and target roles to these ids.
 */
export const specializationIds = [
  "RTL_DESIGN", "DESIGN_VERIFICATION", "PHYSICAL_DESIGN", "DFT", "ANALOG_IC", "IC_LAYOUT", "FPGA", "SILICON_VALIDATION", "EDA_TOOLS",
  "EMBEDDED_FIRMWARE", "ROBOTICS",
  "PCB_HARDWARE", "RF_WIRELESS", "CONTROL_SYSTEMS", "POWER_SYSTEMS", "POWER_ELECTRONICS", "INSTRUMENTATION", "ELECTRICAL_DESIGN",
  "MECHANICAL_DESIGN", "THERMAL_FLUIDS", "MANUFACTURING_PROCESS",
  "STRUCTURAL", "CIVIL_CONSTRUCTION", "GEOTECH_TRANSPORT",
  "SOFTWARE_GENERAL", "BACKEND", "FRONTEND", "FULLSTACK", "MOBILE", "DEVOPS_SRE", "QA_AUTOMATION",
  "MACHINE_LEARNING", "DATA_SCIENCE", "DATA_ENGINEERING", "DATA_ANALYTICS",
  "PRODUCT_MANAGEMENT", "UX_DESIGN", "DIGITAL_MARKETING", "SUPPLY_CHAIN", "ACCOUNTING", "RECRUITING"
] as const;

export type Specialization = (typeof specializationIds)[number];

interface SpecializationRule {
  label: string;
  group: string;
  domain?: ProfileDomain;
  /** Tested against the normalized title. */
  match: RegExp;
  /** Titles that contain the words but mean something else. */
  not?: RegExp;
  /** Otherwise-blocking title words that are normal for this field. */
  allows?: string[];
}

const chip = "Chip design & VLSI";
const embedded = "Embedded & robotics";
const electrical = "Electrical & electronics";
const mechanical = "Mechanical & manufacturing";
const civil = "Civil & construction";
const software = "Software";
const data = "Data & AI";
const business = "Business & design";

const rules: Record<Specialization, SpecializationRule> = {
  RTL_DESIGN: {
    label: "RTL & digital design", group: chip, domain: "DIGITAL_HARDWARE", allows: ["designer"],
    match: /\brtl\b|\b(?:asic|soc|silicon|logic|digital(?: ic)?|front ?end vlsi|vlsi front ?end|cpu|gpu) design(?:er)?\b|\basic engineer\b|\b(?:cpu|gpu|soc|asic) (?:front|back) ?end\b|\bmicro ?architect(?:ure)?\b/,
    not: /\bverif|\bphysical\b|\bvalidation\b|\bpackag|\blayout\b|\bmarketing\b|\bproduct design|\bcontent\b|\bdigital designer\b/
  },
  DESIGN_VERIFICATION: {
    label: "Design verification", group: chip, domain: "DIGITAL_HARDWARE",
    match: /\b(?:design|asic|soc|ip|cpu|gpu|silicon|rtl|functional|formal|chip|logic|mixed signal|hardware|core|digital) (?:\w+ )?verification\b|\bdv\b|\buvm\b|^(?:\w+ ){0,3}verification engineer\b/,
    not: /\bsoftware verification\b|\bsystems? verification\b|\bphysical verification\b|\b(?:identity|background|clinical|medical|document) verification\b/
  },
  PHYSICAL_DESIGN: {
    label: "Physical design (backend)", group: chip, domain: "DIGITAL_HARDWARE",
    match: /\bphysical (?:design|implementation|verification)\b|\bplace and route\b|\bpnr\b|\bstatic timing\b|\bsta\b|\btiming (?:closure|engineer|signoff)\b|\bback ?end vlsi\b|\bvlsi back ?end\b|\bfloorplan/
  },
  DFT: {
    label: "Design for test (DFT)", group: chip, domain: "DIGITAL_HARDWARE", allows: ["test", "testing"],
    match: /\bdft\b|\bdesign for test(?:ability)?\b|\batpg\b|\bmbist\b/
  },
  ANALOG_IC: {
    label: "Analog & mixed-signal IC", group: chip, domain: "DIGITAL_HARDWARE", allows: ["designer"],
    match: /\banalog\b.*\b(?:design(?:er)?|ic|circuits?)\b|\bmixed signal\b|\bams\b|\brfic\b|\bserdes\b|\bic design(?:er)?\b/,
    not: /\bdigital ic\b|\blayout\b|\bfield applications?\b|\bverif|\bdv\b/
  },
  IC_LAYOUT: {
    label: "IC layout", group: chip, domain: "DIGITAL_HARDWARE", allows: ["designer"],
    match: /\b(?:analog|custom|mask|ic|standard cell|memory|circuit) layout\b|\blayout (?:design(?:er)?|engineer)\b/,
    not: /\bpcb\b|\bpackag|\bboard\b|\bplant\b|\bretail\b/
  },
  FPGA: { label: "FPGA", group: chip, domain: "DIGITAL_HARDWARE", match: /\bfpga\b/ },
  SILICON_VALIDATION: {
    label: "Post-silicon validation", group: chip, domain: "DIGITAL_HARDWARE", allows: ["test", "testing"],
    match: /\bpost silicon\b|\bsilicon (?:validation|bring ?up|characterization)\b|\b(?:soc|chip|ic|asic|bench) validation\b/
  },
  EDA_TOOLS: {
    label: "EDA & design automation", group: chip, domain: "DIGITAL_HARDWARE",
    match: /\beda\b|\belectronic design automation\b|\bdesign automation\b|\bpdk\b|\bphysical design cad\b/
  },
  EMBEDDED_FIRMWARE: {
    label: "Embedded & firmware", group: embedded, domain: "EMBEDDED",
    match: /\bfirmware\b|\bmicrologiciel\b|\bfw engineer\b|\bembedded\b|\bbsp\b|\bdevice drivers?\b|\bdriver (?:developer|engineer)\b|\bmicrocontrollers?\b|\brtos\b|\bbootloader\b|\bbios\b|\buefi\b|\bautosar\b|\blinux kernel\b|\bkernel engineer\b/,
    not: /\bembedded (?:finance|payments?|banking|partner|analytics|insurance|lending)\b|\b(?:truck|delivery) driver\b/
  },
  ROBOTICS: { label: "Robotics", group: embedded, match: /\brobotics?\b|\bros2?\b|\bmechatronics?\b|\bmotion planning\b/ },
  PCB_HARDWARE: {
    label: "PCB & hardware design", group: electrical, domain: "ELECTRICAL", allows: ["designer"],
    match: /\bpcb\b|\bboard design\b|\b(?:hardware|electronics?) (?:design |development |systems? )?engineer\b|\bhardware design(?:er)?\b|\bsignal integrity\b|\bpower integrity\b|\bcircuit design(?:er)?\b/,
    not: /\banalog circuit\b|\bintegrated circuit\b|\bhardware verification\b/
  },
  RF_WIRELESS: {
    label: "RF, wireless & signal processing", group: electrical, domain: "ELECTRICAL",
    match: /\brf\b|\bantenna\b|\bwireless\b|\bmicrowave\b|\bradar\b|\bdsp\b|\bsignal processing\b|\bmmwave\b|\bmodem\b/,
    not: /\bwireless (?:sales|retail|store)\b/
  },
  CONTROL_SYSTEMS: {
    label: "Control systems & automation", group: electrical, domain: "ELECTRICAL",
    match: /\bcontrols? systems?\b|\bcontrols? engineer\b|\bcontrols? and automation\b|\bautomation and controls?\b|\bplc\b|\bscada\b|\bindustrial automation\b|\bmotion controls?\b|\bgnc\b|\bguidance navigation\b|\bdcs engineer\b/,
    not: /\b(?:project|document|quality|access|inventory|production|cost|financial|internal|version|pest|infection) controls?\b/
  },
  POWER_SYSTEMS: {
    label: "Power systems & grid", group: electrical, domain: "ELECTRICAL",
    match: /\bpower systems?\b|\bsubstations?\b|\bprotection (?:and controls?|engineer|relay)\b|\brelay protection\b|\bpower distribution\b|\btransmission (?:line|engineer|planning)\b|\bhigh voltage\b|\bhvdc\b|\bswitchgear\b|\bgrid (?:engineer|integration|interconnection|planning|solutions?|automation|operations?)\b|\btransformer (?:design|engineer)\b/,
    not: /\bpower systems? software\b|\bdata protection\b/
  },
  POWER_ELECTRONICS: {
    label: "Power electronics & batteries", group: electrical, domain: "ELECTRICAL",
    match: /\bpower electronics?\b|\bpower (?:converter|conversion|supply)\b|\binverters?\b|\bbattery (?:management|systems?|engineer|pack|test|cell)\b|\bsmps\b|\bmotor drives?\b|\belectric drives?\b|\bbms\b/
  },
  INSTRUMENTATION: { label: "Instrumentation", group: electrical, domain: "ELECTRICAL", match: /\binstrumentation\b|\binstrument engineer\b/ },
  ELECTRICAL_DESIGN: {
    label: "Electrical engineering", group: electrical, domain: "ELECTRICAL", allows: ["designer"],
    match: /\belectrical\b/, not: /\belectrical (?:technician|apprentice|assembler)\b/
  },
  MECHANICAL_DESIGN: {
    label: "Mechanical design", group: mechanical, domain: "MECHANICAL", allows: ["designer"],
    match: /\bmechanical\b|\bsolidworks\b|\bcad design(?:er)?\b|\bmachine design\b/, not: /\bmechanical (?:technician|assembler|apprentice)\b/
  },
  THERMAL_FLUIDS: { label: "Thermal, HVAC & fluids", group: mechanical, domain: "MECHANICAL", match: /\bthermal\b|\bhvac\b|\bcfd\b|\bfluid (?:dynamics|systems?|mechanics)\b|\baerodynamics?\b/ },
  MANUFACTURING_PROCESS: {
    label: "Manufacturing & process", group: mechanical, domain: "MECHANICAL",
    match: /\b(?:manufacturing|production|industrial|tooling|process|npi)(?: \w+)? engineer(?:ing)?\b/,
    not: /\bproduction (?:support|software|systems?) engineer\b|\bprocess automation\b/
  },
  STRUCTURAL: { label: "Structural", group: civil, domain: "CIVIL", match: /\bstructural (?:\w+ )?(?:engineer|design|analysis)\b/ },
  CIVIL_CONSTRUCTION: { label: "Civil & site", group: civil, domain: "CIVIL", match: /\bcivil\b|\bsite engineer\b|\bconstruction (?:\w+ )?engineer\b|\bquantity surveyor\b/, not: /\bcivil (?:rights|litigation)\b/ },
  GEOTECH_TRANSPORT: { label: "Geotechnical & transport", group: civil, domain: "CIVIL", match: /\bgeotechnical\b|\b(?:highway|transportation|traffic|bridge|railway?) engineer\b/ },
  SOFTWARE_GENERAL: {
    label: "Software engineering", group: software, domain: "SOFTWARE",
    match: /\b(?:software|web) (?:development )?(?:engineer(?:ing)?|developer|development)\b|\bapplications? developer\b|\bsoftware\b.*\b(?:engineer|developer)\b|\bsde\b|\bswe\b|\bprogrammer\b|\bmember of technical staff\b/,
    not: /\bfield applications?\b/
  },
  BACKEND: { label: "Backend", group: software, domain: "SOFTWARE", match: /\bback ?end\b|\bserver side\b|\bapi (?:engineer|developer)\b/, not: /\bvlsi\b|\brtl\b|\basic\b|\bsilicon\b/ },
  FRONTEND: { label: "Frontend", group: software, domain: "SOFTWARE", match: /\bfront ?end\b|\bui (?:engineer|developer)\b|\b(?:react|angular|vue) (?:engineer|developer)\b/, not: /\bvlsi\b|\brtl\b|\basic\b|\bsilicon\b|\bcpu\b|\bgpu\b|\bdesign engineering\b/ },
  FULLSTACK: { label: "Full stack", group: software, domain: "SOFTWARE", match: /\bfull ?stack\b/ },
  MOBILE: { label: "Mobile (Android & iOS)", group: software, domain: "SOFTWARE", match: /\bandroid\b|\bios (?:\w+ )?(?:engineer|developer|application)\b|\bmobile (?:\w+ )?(?:engineer|developer)\b|\bflutter\b|\breact native\b/, not: /\bsignal\b|\bbsp\b/ },
  DEVOPS_SRE: { label: "DevOps, SRE & cloud", group: software, domain: "SOFTWARE", match: /\bdevops\b|\bdevsecops\b|\bsre\b|\bsite reliability\b|\b(?:platform|cloud|infrastructure|kubernetes) (?:\w+ )?engineer\b/, not: /\bplatform hardware\b/ },
  QA_AUTOMATION: {
    label: "QA & test automation", group: software, domain: "SOFTWARE", allows: ["qa", "test", "tester", "testing", "sdet", "quality", "analyst"],
    match: /\bqa\b|\bsdet\b|\btest automation\b|\bautomation test\b|\bsoftware test\b|\bengineer in test\b|\bsoftware quality\b/,
    not: /\b(?:mfg|manufacturing|supplier|hardware)\b/
  },
  MACHINE_LEARNING: {
    label: "Machine learning & AI engineering", group: data, domain: "DATA_ML", allows: ["scientist", "researcher"],
    match: /\bmachine learning\b|\bml (?:\w+ )?(?:engineer|scientist|developer)\b|\bai (?:\w+ )?(?:engineer|scientist|developer)\b|\bai ml\b|\bmlops\b|\bapplied scientist\b|\bdeep learning\b|\bcomputer vision\b|\bnlp\b|\bllms?\b/
  },
  DATA_SCIENCE: { label: "Data science", group: data, domain: "DATA_ML", allows: ["scientist"], match: /\bdata scien(?:ce|tist)\b/ },
  DATA_ENGINEERING: { label: "Data engineering", group: data, domain: "DATA_ML", match: /\bdata (?:platform |warehouse |infrastructure )?engineer(?:ing)?\b|\betl\b|\banalytics engineer\b/ },
  DATA_ANALYTICS: { label: "Data analytics & BI", group: data, domain: "DATA_ML", allows: ["analyst"], match: /\bdata analy(?:st|tics)\b|\bbusiness intelligence\b|\bbi (?:developer|analyst|engineer)\b|\bpower bi\b/ },
  PRODUCT_MANAGEMENT: { label: "Product management", group: business, domain: "PRODUCT", allows: ["manager"], match: /\bproduct (?:manager|management|owner)\b/, not: /\bproduct marketing\b/ },
  UX_DESIGN: { label: "UX & product design", group: business, domain: "DESIGN", allows: ["designer", "researcher"], match: /\bux\b|(?<!end )\buser experience\b|\bproduct designer\b|\bui ux\b|\binteraction design(?:er)?\b/ },
  DIGITAL_MARKETING: { label: "Digital & growth marketing", group: business, domain: "MARKETING", allows: ["marketing", "manager", "analyst"], match: /\b(?:digital|growth|performance|content|product) marketing\b|\bseo\b/ },
  SUPPLY_CHAIN: { label: "Supply chain & logistics", group: business, domain: "OPERATIONS", allows: ["analyst", "coordinator", "manager"], match: /\bsupply chain\b|\blogistics\b|\bprocurement\b|\bsourcing (?:manager|specialist|analyst)\b/ },
  ACCOUNTING: { label: "Accounting & finance", group: business, domain: "FINANCE", allows: ["accountant", "analyst", "manager"], match: /\baccountant\b|\baccounting\b|\bfinancial analyst\b|\bfp a\b|\bauditor\b/ },
  RECRUITING: { label: "Recruiting & HR", group: business, domain: "HUMAN_RESOURCES", allows: ["recruiter", "recruiting", "coordinator", "manager"], match: /\brecruit(?:er|ing|ment)\b|\btalent acquisition\b|\bhuman resources\b|\bhr (?:business|generalist|manager|specialist)\b/ }
};

/** Target roles broader than one field expand to every field they cover. */
const umbrellaRoles: Array<{ pattern: RegExp; covers: Specialization[] }> = [
  { pattern: /\b(?:vlsi front ?end|front ?end vlsi)\b/, covers: ["RTL_DESIGN", "DESIGN_VERIFICATION", "FPGA"] },
  { pattern: /\b(?:vlsi back ?end|back ?end vlsi)\b/, covers: ["PHYSICAL_DESIGN", "DFT", "IC_LAYOUT"] },
  {
    pattern: /\bvlsi\b|\bchip design\b|\bsemiconductor (?:design )?engineer\b/,
    covers: ["RTL_DESIGN", "DESIGN_VERIFICATION", "PHYSICAL_DESIGN", "DFT", "ANALOG_IC", "IC_LAYOUT", "FPGA", "SILICON_VALIDATION"]
  }
];

/** Fields whose jobs also suit someone targeting the key field. */
const alsoCovers: Partial<Record<Specialization, Specialization[]>> = {
  RTL_DESIGN: ["FPGA"],
  FPGA: ["RTL_DESIGN"],
  SOFTWARE_GENERAL: ["BACKEND", "FRONTEND", "FULLSTACK"],
  BACKEND: ["FULLSTACK"],
  FRONTEND: ["FULLSTACK"],
  FULLSTACK: ["BACKEND", "FRONTEND"]
};

const nonTechnicalTitle =
  /\b(?:sales|marketing|recruit(?:er|ing|ment)|talent|counsel|legal|licen[cs]e|account (?:executive|manager)|business development|buyer|procurement|sourcing|supply chain|product manage(?:r|ment)|program manager)\b/;
const hardwareGroups = new Set([chip, embedded, electrical, mechanical, civil]);

function titleText(value: string): string {
  // normalizeText keeps "." and "#"; titles need plain word boundaries ("Sr. SoC", "R&D").
  return normalizeText(value).replace(/[.#+]+/g, " ").replace(/\s+/g, " ").trim();
}

function matchRules(title: string): Specialization[] {
  return specializationIds.filter((id) => rules[id].match.test(title) && !(rules[id].not?.test(title) ?? false));
}

/** Fields of work a job title belongs to. */
export function classifySpecializations(jobTitle: string): Specialization[] {
  const title = titleText(jobTitle);
  const direct = matchRules(title);
  const umbrella = /\bsoftware\b/.test(title) ? undefined : umbrellaRoles.find(({ pattern }) => pattern.test(title));
  // "Chip Design Verification Engineer" already names its field; only vague titles need the umbrella.
  const isNamed = direct.some((id) => rules[id].group === chip);
  const found = new Set<Specialization>([...direct, ...(umbrella !== undefined && !isNamed ? umbrella.covers : [])]);
  // Selling, hiring for or administering a technical product is not doing that technical work.
  if (nonTechnicalTitle.test(title)) for (const id of found) if (rules[id].group !== business) found.delete(id);
  // Chip teams also say "front end" and "back end"; those are not web roles.
  if ([...found].some((id) => rules[id].group === chip)) {
    found.delete("BACKEND");
    found.delete("FRONTEND");
  }
  // "Embedded Software Engineer" is embedded work, not general software.
  if ([...found].some((id) => hardwareGroups.has(rules[id].group) && id !== "ROBOTICS")) found.delete("SOFTWARE_GENERAL");
  if (found.size > 1) {
    // Generic catch-alls add nothing once the title names the exact field.
    if (found.has("ELECTRICAL_DESIGN") && [...found].some((id) => id !== "ELECTRICAL_DESIGN" && rules[id].group === electrical)) {
      found.delete("ELECTRICAL_DESIGN");
    }
    if (found.has("PCB_HARDWARE") && [...found].some((id) => rules[id].group === chip)) found.delete("PCB_HARDWARE");
  }
  return specializationIds.filter((id) => found.has(id));
}

/** Fields that satisfy a user's target role, e.g. "RTL Design Engineer" or "VLSI". */
export function specializationsForRole(role: string): Specialization[] {
  const own = classifySpecializations(role);
  const covered = new Set<Specialization>(own);
  for (const id of own) for (const related of alsoCovers[id] ?? []) covered.add(related);
  return specializationIds.filter((id) => covered.has(id));
}

export function specializationDomain(id: Specialization): ProfileDomain | undefined {
  return rules[id].domain;
}

export function specializationAllows(id: Specialization, word: string): boolean {
  return rules[id].allows?.includes(word) ?? false;
}

export function isSpecialization(value: string): value is Specialization {
  return (specializationIds as readonly string[]).includes(value);
}

export type JobTag = JobNiche | Specialization;
export const jobTags: readonly JobTag[] = [...jobNiches, ...specializationIds];

export interface JobTagInfo {
  niche: JobTag;
  label: string;
  group: string;
}

export const jobTagCatalog: readonly JobTagInfo[] = [
  ...jobNiches.map((niche): JobTagInfo => ({ niche, label: nicheLabels[niche], group: "Industry" })),
  ...specializationIds.map((niche): JobTagInfo => ({ niche, label: rules[niche].label, group: rules[niche].group }))
];

/** Industry niches plus fields of work: the full set of tags stored on a job. */
export function classifyJobTags(job: Parameters<typeof classifyJobNiches>[0], hints: readonly JobNiche[] = []): JobTag[] {
  return [...classifyJobNiches(job, hints), ...classifySpecializations(job.title)];
}

/**
 * Industry and field choices are separate questions: "Space" plus "RTL" means
 * RTL jobs in the space industry, while two fields mean either one.
 */
export function splitTagSelection(selected: readonly string[]): string[][] {
  const fields = selected.filter(isSpecialization);
  const industries = selected.filter((tag) => !isSpecialization(tag));
  return [industries, fields].filter((group) => group.length > 0);
}
