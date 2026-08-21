/**
 * Visa exclusion detector.
 *
 * Runs on every posting before anything else. Most international students
 * discover an exclusion only after spending an hour on an application; this
 * reads the employer's own words and kills the card first.
 *
 * RED   - posting explicitly rules out F-1 / sponsorship. Never surfaced.
 * GREEN - posting mentions E-Verify, OPT, or sponsorship availability.
 * AMBER - silent. The majority. Ask the recruiter before investing time.
 *
 * Two things learned from real postings:
 *  1. Red beats green. "We are an E-Verify employer ... we will not sponsor"
 *     is still dead.
 *  2. Matching runs over the whole normalised document, not sentence by
 *     sentence, because exclusions routinely span a semicolon or bullet
 *     ("...active clearance; must be a U.S. citizen"). Evidence is then
 *     narrowed back to the sentence containing the match.
 */

export type VisaFlag = "red" | "amber" | "green";

export interface VisaResult {
  flag: VisaFlag;
  evidence: string | null;
  pattern: string | null;
}

const RED: [string, RegExp][] = [
  ["no_sponsor", /\b(will|can|do(es)?)\s+not\s+(be\s+able\s+to\s+)?(offer|provide|sponsor)\b/i],
  ["unable_sponsor", /\bunable\s+to\s+(offer|provide|sponsor)\b[^.]{0,40}\b(sponsorship|visas?)\b/i],
  ["not_require_sponsorship", /\bnot\s+require\s+sponsorship\s+(now|currently)\b[^.]{0,50}\b(future|any\s?time)\b/i],
  ["f1_excluded", /\b(F-?1|J-?1)\b[\s\S]{0,120}?\b(excluded|not\s+eligible|ineligible|cannot\s+be\s+(hired|considered))\b/i],
  ["excluded_f1", /\b(excluded|ineligible|not\s+eligible)\b[\s\S]{0,100}?\b(F-?1|J-?1)\b/i],
  ["no_sponsorship_noun", /\b(sponsorship|visa\s+sponsorship)\s+is\s+not\s+(available|offered|provided)\b/i],
  ["without_sponsorship", /\b(must|required\s+to)\s+be\s+(legally\s+)?authorized\s+to\s+work\b[^.]{0,90}\bwithout\s+(the\s+need\s+for\s+)?sponsorship\b/i],
  ["citizens_only", /\bUS\s+citizens?\s+only\b/i],
  ["must_be_citizen", /\b(must\s+be|required\s+to\s+be)\s+an?\s+US\s+citizen/i],
  ["citizen_required", /\bUS\s+citizen(ship)?\b[^.]{0,40}\b(required|mandatory)\b/i],
  ["clearance_citizen", /\bclearance\b[\s\S]{0,220}?\bUS\s+citizen/i],
  ["citizen_clearance", /\bUS\s+citizen[\s\S]{0,220}?\bclearance\b/i],
  ["residents_only", /\b(only|must\s+be)\b[^.]{0,40}\b(citizens?|permanent\s+residents?|green\s+card\s+holders?)\b[^.]{0,40}\b(considered|eligible|may\s+apply)\b/i],
];

const GREEN: [string, RegExp][] = [
  ["everify", /\bE-?Verify\b/i],
  ["opt", /\b(OPT|CPT|Optional\s+Practical\s+Training)\b/],
  ["will_sponsor", /\b(will|do|can)\s+(consider\s+|offer\s+|provide\s+)?sponsor(ship|ing)?\b(?!\s*(is\s+)?not)/i],
  ["sponsorship_available", /\b(visa\s+)?sponsorship\s+(is\s+)?available\b/i],
  ["h1b", /\bH-?1B\b/i],
  ["international_welcome", /\binternational\s+(students|candidates|applicants)\s+(are\s+)?(welcome|encouraged)\b/i],
];

/**
 * Collapse whitespace and fold abbreviations that would otherwise read as
 * sentence endings. "U.S." -> "US" must happen before any splitting.
 */
function normalise(text: string): string {
  return text
    .replace(/\r/g, "\n")
    .replace(/\bU\.\s?S\.\s?A\./gi, "USA")
    .replace(/\bU\.\s?S\./gi, "US")
    .replace(/\be\.g\./gi, "eg")
    .replace(/\bi\.e\./gi, "ie")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Sentence and bullet boundaries - evidence extraction only. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\s*[\u2022\u00b7\u25aa]\s*|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function truncate(s: string, max = 240): string {
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "\u2026";
}

/** Narrow a document-level match back to the sentence containing it. */
function evidenceAt(text: string, index: number): string {
  let cursor = 0;
  for (const s of sentences(text)) {
    const found = text.indexOf(s, cursor);
    if (found === -1) continue;
    if (index >= found && index <= found + s.length) return truncate(s);
    cursor = found + s.length;
  }
  return truncate(text.slice(Math.max(0, index - 60), index + 180));
}

export function detectVisa(description: string | null | undefined): VisaResult {
  if (!description || description.trim().length === 0) {
    return { flag: "amber", evidence: null, pattern: null };
  }

  const text = normalise(description);

  // Red first - an exclusion anywhere overrides any friendly language.
  for (const [name, re] of RED) {
    const m = re.exec(text);
    if (m) return { flag: "red", evidence: evidenceAt(text, m.index), pattern: name };
  }

  for (const [name, re] of GREEN) {
    const m = re.exec(text);
    if (m) return { flag: "green", evidence: evidenceAt(text, m.index), pattern: name };
  }

  return { flag: "amber", evidence: null, pattern: null };
}

/** Convenience for the ingest pipeline. */
export function isDead(description: string | null | undefined): boolean {
  return detectVisa(description).flag === "red";
}
