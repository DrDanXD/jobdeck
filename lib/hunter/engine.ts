// Dan's Hunter — the waterfall.
// Every source runs side by side, their answers are merged into one ranked
// list, and each address keeps the receipts that back it.

import type {
  Basis, Ctx, DomainEmail, DomainResult, EmailHit, Evidence, FindResult, MxInfo, PatternInfo,
  PersonInput, PhoneHit, Profile, Query, RawEmail, Source, SourceOutput, SourceReport,
  VerifyResult, VerifyStatus,
} from "./types";
import { InputError, SourceError } from "./types";
import { lookupMx } from "./http";
import {
  canonical, classify, cleanEmail, githubLogin, httpUrl, isDisposable, isEmail, isFreemail, linkedinHandle,
  mailHostName, parseName, phoneKey, registrable, splitEmail, toDomain,
} from "./text";
import { detectPattern, guessWorkEmails } from "./patterns";
import { githubSource } from "./sources/github";
import { githubOrgSource } from "./sources/github-org";
import { siteSource } from "./sources/site";
import { hasWebKey, resolveDomain, webSource } from "./sources/web";
import { apolloSource, hunterGet, hunterSource, pdlSource } from "./sources/providers";

const OPEN: Source[] = [githubSource, githubOrgSource, siteSource, webSource];
const PROVIDERS: Source[] = [hunterSource, apolloSource, pdlSource];
export const ALL_SOURCES: Source[] = [...OPEN, ...PROVIDERS];

export interface CatalogEntry { id: string; label: string; free: boolean; enabled: boolean; keys: string[] }

/** Which sources are switched on. Safe to send to the browser: names only, never key values. */
export function sourceCatalog(env: Ctx["env"]): CatalogEntry[] {
  return ALL_SOURCES.map((s) => ({
    id: s.id,
    label: s.label,
    free: s.keys.length === 0,
    enabled: s.keys.length === 0 || s.keys.some((k) => Boolean(env[k])),
    keys: s.keys,
  }));
}

// ---------- running sources ----------

interface Ran { report: SourceReport; out: SourceOutput }

async function runSource(s: Source, q: Query, ctx: Ctx): Promise<Ran> {
  const started = Date.now();
  const finish = (state: SourceReport["state"], detail: string | undefined, out: SourceOutput): Ran => ({
    report: {
      id: s.id, label: s.label, state, detail,
      found: (out.emails?.length ?? 0) + (out.phones?.length ?? 0),
      ms: Date.now() - started,
    },
    out,
  });

  if (s.keys.length > 0 && !s.keys.some((k) => Boolean(ctx.env[k]))) {
    return finish("locked", `add ${s.keys.join(" or ")}`, {});
  }
  const why = s.skip(q, ctx);
  if (why) return finish("skipped", why, {});

  try {
    const out = await Promise.race([
      s.run(q, ctx),
      new Promise<never>((_, reject) => setTimeout(() => reject(new SourceError("took too long")), 25_000)),
    ]);
    const direct = (out.emails?.length ?? 0) + (out.phones?.length ?? 0);
    const side = out.examples?.length ?? 0;
    const any = direct > 0 || side > 0 || Boolean(out.pattern) || Object.values(out.profile ?? {}).some(Boolean);
    const detail = out.note ?? (direct === 0 && side > 0
      ? `${side} address${side === 1 ? "" : "es"} at the domain`
      : undefined);
    return finish(any ? "ok" : "empty", detail, out);
  } catch (e) {
    const name = (e as { name?: string })?.name;
    const detail = e instanceof SourceError ? e.message
      : name === "TimeoutError" || name === "AbortError" ? "took too long"
      : "could not be reached";
    return finish("error", detail, {});
  }
}

// ---------- merging ----------

const combine = (a: number, b: number) =>
  Math.max(1, Math.min(99, Math.round(100 * (1 - (1 - a / 100) * (1 - b / 100)))));

function mergeEvidence(list: Evidence[]): Evidence[] {
  const seen = new Set<string>();
  const out: Evidence[] = [];
  for (const raw of list) {
    const e = { ...raw, url: httpUrl(raw.url) };
    const key = `${e.source}|${e.label}|${e.url ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out.slice(0, 6);
}

class EmailPool {
  private map = new Map<string, EmailHit>();

  add(raw: RawEmail, basis: Basis) {
    const value = cleanEmail(raw.value);
    if (!value) return;
    const key = canonical(value);
    const evidence = [raw.evidence, ...(raw.more ?? [])];
    const hit = this.map.get(key);
    if (!hit) {
      this.map.set(key, {
        value, kind: classify(value), basis,
        confidence: Math.max(1, Math.min(99, Math.round(raw.confidence))),
        status: raw.status,
        evidence: mergeEvidence(evidence),
      });
      return;
    }
    hit.confidence = combine(hit.confidence, raw.confidence);
    if (basis === "found") hit.basis = "found";
    hit.status = hit.status ?? raw.status;
    hit.evidence = mergeEvidence([...hit.evidence, ...evidence]);
  }

  has(test: (h: EmailHit) => boolean): boolean {
    for (const h of this.map.values()) if (test(h)) return true;
    return false;
  }

  /** Personal addresses first, then work, then guesses. Best first inside each group. */
  sorted(): EmailHit[] {
    const rank = (h: EmailHit) => (h.basis === "guess" ? 2 : h.kind === "personal" ? 0 : 1);
    return [...this.map.values()].sort((a, b) => rank(a) - rank(b) || b.confidence - a.confidence);
  }
}

const sameCompany = (emailDomain: string, domain: string) => registrable(emailDomain) === registrable(domain);

// ---------- person lookup ----------

async function resolveQuery(input: PersonInput, ctx: Ctx): Promise<Query> {
  const rawName = input.name?.trim() ?? "";
  const name = rawName ? parseName(rawName) : null;
  if (rawName && !name) throw new InputError("Type the name in Latin letters, like Jane Doe.");

  const rawLinkedin = input.linkedin?.trim() ?? "";
  const linkedin = rawLinkedin ? linkedinHandle(rawLinkedin) : null;
  if (rawLinkedin && !linkedin) throw new InputError("That LinkedIn link does not look right. Paste the full profile URL.");

  const rawGithub = input.github?.trim() ?? "";
  const github = rawGithub ? githubLogin(rawGithub) : null;
  if (rawGithub && !github) throw new InputError("That GitHub username does not look right.");

  const rawCompany = input.company?.trim() ?? "";
  let domain = rawCompany ? toDomain(rawCompany) : null;
  let company: string | null = domain ? null : rawCompany || null;
  if (domain && isFreemail(domain)) { domain = null; company = null; } // gmail.com is not a company

  let domainGuessed = false;
  if (!domain && company && hasWebKey(ctx.env)) {
    try {
      domain = await resolveDomain(company, ctx);
      domainGuessed = Boolean(domain);
    } catch { /* carry on without a domain */ }
  }

  return { name, company, domain, domainGuessed, linkedin, github };
}

export async function findPerson(input: PersonInput, ctx: Ctx): Promise<FindResult> {
  let q = await resolveQuery(input, ctx);
  if (!q.name && !q.linkedin && !q.github) {
    throw new InputError("Give me a name, a LinkedIn URL or a GitHub username.");
  }

  let mxLookup: Promise<MxInfo | null> = q.domain ? lookupMx(q.domain, ctx) : Promise.resolve(null);

  let runs: Ran[];
  if (q.name) {
    runs = await Promise.all(ALL_SOURCES.map((s) => runSource(s, q, ctx)));
  } else {
    // Only a profile link: ask the providers who this is, then search the open web by name.
    const provided = await Promise.all(PROVIDERS.map((s) => runSource(s, q, ctx)));
    const learned = provided.map((r) => r.out.profile?.name).find(Boolean);
    const name = learned ? parseName(learned) : null;
    if (name) q = { ...q, name };
    const open = await Promise.all(OPEN.map((s) => runSource(s, q, ctx)));
    runs = [...open, ...provided];
  }

  const notes: string[] = [];

  if (!q.domain) {
    const adopted = runs.map((r) => (r.out.domain ? toDomain(r.out.domain) : null)).find(Boolean);
    if (adopted) {
      q = { ...q, domain: adopted };
      mxLookup = lookupMx(adopted, ctx);
    }
  }
  const mx = await mxLookup;

  const pool = new EmailPool();
  for (const r of runs) for (const e of r.out.emails ?? []) pool.add(e, "found");

  // Work-address guesses, only when nothing real was found at the company.
  let pattern: PatternInfo | null = null;
  if (q.domain) {
    const domain = q.domain;
    const examples = runs.flatMap((r) => r.out.examples ?? []);
    const declared = runs.map((r) => r.out.pattern).find(Boolean);
    pattern = declared ? { pattern: declared, basis: "provider", votes: examples.length } : detectPattern(examples, domain);

    const haveWork = pool.has((h) => h.basis === "found" && sameCompany(splitEmail(h.value).domain, domain));
    if (q.name && !haveWork) {
      if (mx && !mx.hasMx) {
        notes.push(`${domain} has no mail server, so no work address was guessed.`);
      } else {
        for (const g of guessWorkEmails(q.name, domain, pattern)) pool.add(g, "guess");
      }
    }
  }

  const phones = new Map<string, PhoneHit>();
  for (const r of runs) for (const p of r.out.phones ?? []) {
    const key = phoneKey(p.value);
    if (key.replace(/\D/g, "").length < 7) continue;
    const hit = phones.get(key);
    if (!hit) phones.set(key, { value: p.value, label: p.label, confidence: p.confidence, evidence: mergeEvidence([p.evidence]) });
    else {
      hit.confidence = combine(hit.confidence, p.confidence);
      hit.evidence = mergeEvidence([...hit.evidence, p.evidence]);
    }
  }

  // Providers describe the person best, so their fields win.
  const profile: Profile = {};
  const order = [...runs].sort((a, b) => Number(PROVIDERS.some((s) => s.id === b.report.id)) - Number(PROVIDERS.some((s) => s.id === a.report.id)));
  for (const r of order) {
    for (const [k, v] of Object.entries(r.out.profile ?? {}) as [keyof Profile, string | undefined][]) {
      if (v && !profile[k]) profile[k] = v;
    }
  }
  if (!profile.linkedin && q.linkedin) profile.linkedin = `https://www.linkedin.com/in/${q.linkedin}`;
  if (!profile.github && q.github) profile.github = `https://github.com/${q.github}`;
  profile.linkedin = httpUrl(profile.linkedin);
  profile.github = httpUrl(profile.github);
  profile.website = httpUrl(profile.website);

  if (q.domainGuessed && q.domain) {
    notes.push(`Read "${q.company}" as ${q.domain}. If that is the wrong site, type the domain instead.`);
  } else if (q.company && !q.domain) {
    notes.push("Add the company's web domain (like mckinsey.com) to get its address format.");
  }

  return {
    mode: "person",
    query: {
      name: q.name?.full ?? null,
      company: q.company,
      domain: q.domain,
      domainGuessed: q.domainGuessed,
      linkedin: q.linkedin,
      github: q.github,
    },
    emails: pool.sorted(),
    phones: [...phones.values()].sort((a, b) => b.confidence - a.confidence),
    profile,
    mx,
    pattern,
    sources: runs.map((r) => r.report),
    notes,
    ranAt: new Date().toISOString(),
  };
}

// ---------- domain search ----------

export async function searchDomain(input: string, ctx: Ctx): Promise<DomainResult> {
  const raw = input.trim();
  if (!raw) throw new InputError("Type a company or its web domain.");

  let domain = toDomain(raw);
  if (domain && isFreemail(domain)) {
    throw new InputError(`${domain} is a public mailbox provider, not a company. Search a company's own domain.`);
  }

  let domainGuessed = false;
  let hunterRun: Ran | null = null;
  const blank: Query = { name: null, company: domain ? null : raw, domain, domainGuessed: false, linkedin: null, github: null };

  if (!domain && hasWebKey(ctx.env)) {
    try { domain = await resolveDomain(raw, ctx); } catch { /* try Hunter next */ }
  }
  if (!domain && ctx.env.HUNTER_API_KEY) {
    // Hunter takes a company name directly and tells us the domain.
    hunterRun = await runSource(hunterSource, blank, ctx);
    domain = hunterRun.out.domain ? toDomain(hunterRun.out.domain) : null;
  }
  if (!domain) throw new InputError("Could not work out that company's site. Type the domain, like mckinsey.com.");
  if (!toDomain(raw)) domainGuessed = true;

  const q: Query = { ...blank, domain, domainGuessed };
  const [mx, ...runs] = await Promise.all([
    lookupMx(domain, ctx),
    runSource(siteSource, q, ctx),
    runSource(githubOrgSource, q, ctx),
    runSource(webSource, q, ctx),
    hunterRun ?? runSource(hunterSource, q, ctx),
  ]);

  const examples = runs.flatMap((r) => r.out.examples ?? []);
  const declared = runs.map((r) => r.out.pattern).find(Boolean);
  const pattern: PatternInfo | null = declared
    ? { pattern: declared, basis: "provider", votes: examples.length }
    : detectPattern(examples, domain);

  const merged = new Map<string, DomainEmail>();
  for (const ex of examples) {
    const value = cleanEmail(ex.email);
    if (!value || !sameCompany(splitEmail(value).domain, domain)) continue;
    const key = canonical(value);
    const name = [ex.first, ex.last].filter(Boolean).join(" ") || undefined;
    const hit = merged.get(key);
    if (!hit) {
      merged.set(key, {
        value, kind: classify(value), name, position: ex.position,
        confidence: ex.confidence ?? 60, evidence: mergeEvidence([ex.evidence]),
      });
    } else {
      hit.confidence = combine(hit.confidence, ex.confidence ?? 60);
      hit.name = hit.name ?? name;
      hit.position = hit.position ?? ex.position;
      hit.evidence = mergeEvidence([...hit.evidence, ex.evidence]);
    }
  }

  const notes: string[] = [];
  if (domainGuessed) notes.push(`Read "${raw}" as ${domain}. If that is the wrong site, type the domain instead.`);
  if (mx && !mx.hasMx) notes.push(`${domain} has no mail server. Nobody receives mail at this domain.`);

  return {
    mode: "domain",
    domain,
    domainGuessed,
    mx,
    pattern,
    emails: [...merged.values()].sort((a, b) =>
      Number(a.kind === "role") - Number(b.kind === "role") || b.confidence - a.confidence),
    sources: runs.map((r) => r.report),
    notes,
    ranAt: new Date().toISOString(),
  };
}

// ---------- verify ----------

const MAILBOX: Record<VerifyStatus, string> = {
  valid: "the mailbox exists and accepts mail",
  invalid: "the mail server says this mailbox does not exist",
  accept_all: "this server accepts every address, so the mailbox cannot be confirmed",
  webmail: "public mailbox provider: it cannot be confirmed from outside",
  disposable: "temporary mailbox service",
  unknown: "the mail server did not give a clear answer",
};

export async function verifyEmail(input: string, ctx: Ctx): Promise<VerifyResult> {
  const email = input.trim().toLowerCase();
  const ranAt = new Date().toISOString();

  if (!isEmail(email)) {
    return {
      mode: "verify", email, kind: null, verdict: "invalid", mx: null, ranAt,
      reason: "That is not a valid address.",
      checks: [{ label: "Format", pass: false, detail: "not a valid address" }],
    };
  }

  const { domain } = splitEmail(email);
  const kind = classify(email);
  const checks: VerifyResult["checks"] = [{ label: "Format", pass: true, detail: "well-formed address" }];

  const mx = await lookupMx(domain, ctx);
  const host = mailHostName(mx?.provider);
  checks.push({
    label: "Mail server",
    pass: mx ? mx.hasMx : null,
    detail: !mx ? "could not be checked right now"
      : mx.hasMx ? `${domain} accepts mail${host ? ` (${host})` : ""}`
      : `${domain} has no mail server`,
  });

  const disposable = isDisposable(domain);
  if (disposable) checks.push({ label: "Throwaway", pass: false, detail: "temporary mailbox service" });
  if (kind === "role") checks.push({ label: "Shared inbox", pass: null, detail: "goes to a team, not one person" });

  let status: VerifyStatus | undefined;
  let score: number | undefined;
  if (mx && !mx.hasMx) {
    // nothing more to learn
  } else if (ctx.env.HUNTER_API_KEY) {
    try {
      const res = await hunterGet(ctx, "email-verifier", { email });
      if (res.status === 202) {
        checks.push({ label: "Mailbox", pass: null, detail: "Hunter is still checking. Run it again in a few seconds." });
      } else if (res.data && typeof res.data.status === "string" && res.data.status in MAILBOX) {
        status = res.data.status as VerifyStatus;
        score = typeof res.data.score === "number" ? res.data.score : undefined;
        checks.push({
          label: "Mailbox",
          pass: status === "valid" ? true : status === "invalid" ? false : null,
          detail: MAILBOX[status],
        });
      }
    } catch (e) {
      checks.push({ label: "Mailbox", pass: null, detail: e instanceof SourceError ? e.message : "the mailbox check failed" });
    }
  } else {
    checks.push({ label: "Mailbox", pass: null, detail: "not tested. Add HUNTER_API_KEY to test the mailbox itself." });
  }

  let verdict: VerifyResult["verdict"];
  let reason: string;
  if (mx && !mx.hasMx) { verdict = "invalid"; reason = `${domain} cannot receive mail.`; }
  else if (status === "invalid") { verdict = "invalid"; reason = "The mailbox does not exist."; }
  else if (status === "valid") { verdict = "valid"; reason = "The mailbox exists and accepts mail."; }
  else if (disposable || status === "disposable") { verdict = "risky"; reason = "Temporary mailbox service."; }
  else if (status === "accept_all") { verdict = "risky"; reason = "This server accepts every address, so the mailbox cannot be confirmed."; }
  else if (status === "unknown") { verdict = "risky"; reason = "The mail server did not give a clear answer."; }
  else if (!mx) { verdict = "unchecked"; reason = "The mail server could not be checked right now."; }
  else { verdict = "unchecked"; reason = "The domain accepts mail. The mailbox itself was not tested."; }

  return { mode: "verify", email, kind, verdict, reason, checks, mx, status, score, ranAt };
}
