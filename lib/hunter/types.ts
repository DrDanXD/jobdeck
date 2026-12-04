// Dan's Hunter — shared types.
// The engine has no Next.js or Supabase imports, so it can be lifted into its
// own product (API, extension, CLI) without touching this folder.

export type SourceId = "github" | "github-org" | "site" | "web" | "hunter" | "apollo" | "pdl" | "pattern";

export type EmailKind = "personal" | "work" | "role";

// found = seen at a public source or returned by a data provider (has a receipt)
// guess = built from the company's address format (a judgement, not a fact)
export type Basis = "found" | "guess";

export type VerifyStatus = "valid" | "invalid" | "accept_all" | "webmail" | "disposable" | "unknown";

export interface Evidence {
  source: SourceId;
  label: string;
  url?: string;
  note?: string;
}

export interface EmailHit {
  value: string;
  kind: EmailKind;
  basis: Basis;
  /** 1-99. A ranking heuristic, not a probability. */
  confidence: number;
  status?: VerifyStatus;
  evidence: Evidence[];
}

export interface PhoneHit {
  value: string;
  label?: string;
  confidence: number;
  evidence: Evidence[];
}

export interface PersonInput {
  name?: string;
  company?: string;
  linkedin?: string;
  github?: string;
}

export interface PersonName {
  full: string;
  first: string;
  last: string;
  middle: string[];
}

export interface Query {
  name: PersonName | null;
  company: string | null;
  domain: string | null;
  /** true when we worked the domain out from the company name ourselves */
  domainGuessed: boolean;
  linkedin: string | null;
  github: string | null;
}

export interface Profile {
  name?: string;
  title?: string;
  company?: string;
  location?: string;
  linkedin?: string;
  github?: string;
  website?: string;
}

/** An address seen at the company's domain. Feeds format detection and domain search. */
export interface DomainExample {
  email: string;
  first?: string;
  last?: string;
  position?: string;
  confidence?: number;
  evidence: Evidence;
}

export interface RawEmail {
  value: string;
  confidence: number;
  evidence: Evidence;
  /** further receipts for the same address */
  more?: Evidence[];
  status?: VerifyStatus;
}

export interface RawPhone {
  value: string;
  label?: string;
  confidence: number;
  evidence: Evidence;
}

export interface SourceOutput {
  emails?: RawEmail[];
  phones?: RawPhone[];
  profile?: Profile;
  examples?: DomainExample[];
  /** address format declared by a provider, in Hunter syntax: "{first}.{last}" */
  pattern?: string;
  /** domain a provider resolved from the company name */
  domain?: string;
  note?: string;
}

export interface Ctx {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
}

export interface Source {
  id: SourceId;
  label: string;
  /** env vars that unlock this source; any one is enough. Empty = free. */
  keys: string[];
  /** return a reason to skip, or null to run */
  skip(q: Query, ctx: Ctx): string | null;
  run(q: Query, ctx: Ctx): Promise<SourceOutput>;
}

export interface SourceReport {
  id: SourceId;
  label: string;
  state: "ok" | "empty" | "error" | "locked" | "skipped";
  detail?: string;
  found: number;
  ms: number;
}

export interface MxInfo {
  domain: string;
  hasMx: boolean;
  hosts: string[];
  /** "google" | "microsoft" | ... | "other"; null when there is no mail server */
  provider: string | null;
}

export interface PatternInfo {
  pattern: string;
  /** provider = declared by a data provider; named = matched against known people;
      shape = inferred from the look of public addresses at the domain;
      single = the domain uses one word before the @, but which name is unknown */
  basis: "provider" | "named" | "shape" | "single";
  votes: number;
}

export interface FindResult {
  mode: "person";
  query: {
    name: string | null;
    company: string | null;
    domain: string | null;
    domainGuessed: boolean;
    linkedin: string | null;
    github: string | null;
  };
  emails: EmailHit[];
  phones: PhoneHit[];
  profile: Profile;
  mx: MxInfo | null;
  pattern: PatternInfo | null;
  sources: SourceReport[];
  notes: string[];
  ranAt: string;
  cached?: boolean;
}

export interface DomainEmail {
  value: string;
  kind: EmailKind;
  name?: string;
  position?: string;
  confidence: number;
  evidence: Evidence[];
}

export interface DomainResult {
  mode: "domain";
  domain: string;
  domainGuessed: boolean;
  mx: MxInfo | null;
  pattern: PatternInfo | null;
  emails: DomainEmail[];
  sources: SourceReport[];
  notes: string[];
  ranAt: string;
  cached?: boolean;
}

export interface VerifyResult {
  mode: "verify";
  email: string;
  kind: EmailKind | null;
  verdict: "valid" | "risky" | "invalid" | "unchecked";
  /** plain-language reason for the verdict */
  reason: string;
  checks: { label: string; pass: boolean | null; detail: string }[];
  mx: MxInfo | null;
  status?: VerifyStatus;
  score?: number;
  ranAt: string;
  cached?: boolean;
}

export class InputError extends Error {}
export class SourceError extends Error {}
