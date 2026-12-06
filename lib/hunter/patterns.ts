// Company address formats. Same token syntax Hunter uses, so a provider's
// answer and our own detection are interchangeable: {first} {last} {f} {l}

import type { DomainExample, PatternInfo, PersonName, RawEmail } from "./types";
import { classify, fold, isRoleWord, splitEmail } from "./text";

// Ordered by how often each format turns up in practice. The order is a
// judgement call used only when a company's real format is unknown.
export const COMMON_PATTERNS = [
  "{first}.{last}",
  "{f}{last}",
  "{first}",
  "{first}{last}",
  "{first}{l}",
  "{first}_{last}",
  "{last}",
  "{f}.{last}",
  "{last}{f}",
  "{first}-{last}",
  "{last}.{first}",
  "{first}.{l}",
  "{f}{l}",
];

export function applyPattern(pattern: string, name: PersonName): string | null {
  const first = fold(name.first);
  const last = fold(name.last);
  if (!first) return null;
  if (/\{last\}|\{l\}/.test(pattern) && !last) return null;
  // an initial is not a first name: "T. Kumar" cannot fill {first}
  if (pattern.includes("{first}") && first.length < 2) return null;
  const local = pattern
    .replace(/\{first\}/g, first)
    .replace(/\{last\}/g, last)
    .replace(/\{f\}/g, first[0])
    .replace(/\{l\}/g, last ? last[0] : "");
  return /^[a-z][a-z._-]*$/.test(local) ? local : null;
}

/** Which format produced this address, given the person's name? */
export function patternOf(local: string, first: string, last: string): string | null {
  const name: PersonName = { full: `${first} ${last}`, first, last, middle: [] };
  const got = local.toLowerCase();
  // "cpaxton3" is still {f}{last}: a number is what gets added when two
  // people at a university or a large firm would otherwise collide.
  const bare = got.replace(/\d+$/, "");
  for (const p of COMMON_PATTERNS) {
    const built = applyPattern(p, name);
    if (built && (built === got || built === bare)) return p;
  }
  return null;
}

function tally(votes: Map<string, number>): { pattern: string; votes: number; total: number } | null {
  let best: string | null = null;
  let total = 0;
  for (const [p, n] of votes) {
    total += n;
    if (best === null || n > (votes.get(best) ?? 0)) best = p;
  }
  return best ? { pattern: best, votes: votes.get(best) ?? 0, total } : null;
}

/**
 * Work out a company's format from addresses seen at its domain.
 * Named examples (we know whose address it is) beat shape-only guesses.
 */
export function detectPattern(examples: DomainExample[], domain: string): PatternInfo | null {
  const atDomain = examples.filter((e) => {
    const d = splitEmail(e.email).domain;
    return (d === domain || d.endsWith(`.${domain}`)) && classify(e.email) !== "role";
  });

  const named = new Map<string, number>();
  for (const e of atDomain) {
    if (!e.first || !e.last) continue;
    const p = patternOf(splitEmail(e.email).local, e.first, e.last);
    if (p) named.set(p, (named.get(p) ?? 0) + 1);
  }
  const n = tally(named);
  if (n && n.votes * 2 >= n.total) return { pattern: n.pattern, basis: "named", votes: n.votes };

  // No names to check against: read the shape. Only the dotted forms count,
  // only at the exact domain, and never when a part is an ordinary word:
  // "jane.smith" is a person, "press.office" and "team-news@lists." are not.
  const shape = new Map<string, number>();
  const seen = new Set<string>();
  for (const e of atDomain) {
    const { local, domain: d } = splitEmail(e.email);
    if (d !== domain || seen.has(local)) continue;
    seen.add(local);
    const parts = local.split(".");
    if (parts.length !== 2 || parts.some((p) => !/^[a-z]+$/.test(p) || isRoleWord(p))) continue;
    let p: string | null = null;
    if (parts[0].length >= 2 && parts[1].length >= 2) p = "{first}.{last}";
    else if (parts[0].length === 1 && parts[1].length >= 2) p = "{f}.{last}";
    if (p) shape.set(p, (shape.get(p) ?? 0) + 1);
  }
  const s = tally(shape);
  if (s && s.votes >= 2 && s.votes * 2 > s.total) return { pattern: s.pattern, basis: "shape", votes: s.votes };

  // One word before the @ ("zygi@", "steinke@"). We know the shape but not
  // whether it is the first or the last name, so say so rather than pick.
  const singles = new Set<string>();
  for (const e of atDomain) {
    const { local, domain: d } = splitEmail(e.email);
    if (d !== domain) continue;
    if (/^[a-z]{2,}$/.test(local) && !isRoleWord(local)) singles.add(local);
  }
  if (singles.size >= 2 && singles.size > (s?.total ?? 0)) {
    return { pattern: "{first}", basis: "single", votes: singles.size };
  }
  return null;
}

/** Build work-address guesses for one person. Always labelled as guesses. */
export function guessWorkEmails(name: PersonName, domain: string, known: PatternInfo | null): RawEmail[] {
  const out: RawEmail[] = [];
  const push = (pattern: string, confidence: number, note: string) => {
    const local = applyPattern(pattern, name);
    if (!local) return;
    const value = `${local}@${domain}`;
    if (out.some((e) => e.value === value)) return;
    out.push({ value, confidence, evidence: { source: "pattern", label: "Format guess", note } });
  };

  if (known?.basis === "single") {
    const how = `${domain} uses one word before the @ (${known.votes} real addresses here). It could be either name.`;
    push("{first}", 50, how);
    push("{last}", 45, how);
    return out;
  }

  if (known) {
    const confidence =
      known.basis === "provider" ? 75 :
      known.basis === "named" ? Math.min(75, 55 + 5 * known.votes) :
      Math.min(65, 45 + 5 * known.votes);
    const how =
      known.basis === "provider" ? "a data provider reports this format" :
      known.basis === "named" ? `matches ${known.votes} known address${known.votes === 1 ? "" : "es"} here` :
      `${known.votes} public addresses here share this shape`;
    push(known.pattern, confidence, `${domain} uses ${known.pattern} (${how})`);
    return out;
  }

  const fallback: [string, number][] = [];
  const priors = [30, 20, 12];
  for (const p of COMMON_PATTERNS) {
    if (fallback.length === priors.length) break;
    if (applyPattern(p, name)) fallback.push([p, priors[fallback.length]]);
  }
  for (const [p, c] of fallback) {
    push(p, c, `${domain}'s format is not known yet. ${p} is a common one.`);
  }
  return out;
}
