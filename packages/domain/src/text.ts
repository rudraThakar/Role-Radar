export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(value: string): Set<string> {
  const normalized = normalizeText(value);
  if (normalized.length === 0) {
    return new Set();
  }

  return new Set(normalized.split(" ").filter((token) => token.length > 1));
}

export function tokenOverlapScore(left: string, right: string): number {
  const leftTokens = tokenize(left);
  const rightTokens = tokenize(right);

  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }

  let overlap = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      overlap += 1;
    }
  }

  return overlap / Math.max(leftTokens.size, rightTokens.size);
}

export function hasAnyTextMatch(haystack: string, needles: string[]): boolean {
  const normalizedHaystack = normalizeText(haystack);
  return needles.some((needle) => normalizedHaystack.includes(normalizeText(needle)));
}

export function countMatches(values: string[], candidates: string[]): number {
  const normalizedValues = new Set(values.map(normalizeText));
  return candidates.filter((candidate) => normalizedValues.has(normalizeText(candidate))).length;
}

const namedEntities: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", bull: "•", middot: "·",
  hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", plus: "+", ge: "≥", le: "≤", trade: "™", reg: "®"
};

/**
 * Decodes HTML entities, including numeric ones. Job boards send "5&#43; years"
 * (and sometimes the double-escaped "5&amp;#43; years"); left undecoded, the
 * experience requirement is unreadable.
 */
export function decodeHtmlEntities(value: string): string {
  let text = value;
  for (let pass = 0; pass < 3 && text.includes("&"); pass += 1) {
    const decoded = text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (entity, hex, decimal, name) => {
      if (name !== undefined) return namedEntities[(name as string).toLowerCase()] ?? entity;
      const code = hex !== undefined ? Number.parseInt(hex as string, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
    });
    if (decoded === text) break;
    text = decoded;
  }
  return text.replace(/\u00a0/g, " ");
}
