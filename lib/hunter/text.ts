// Names, addresses and domains: the pure string work. No network in this file.

import type { EmailKind, PersonName } from "./types";

const HONORIFICS = new Set(["dr", "mr", "mrs", "ms", "miss", "mx", "prof", "professor", "sir", "rev"]);
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "md", "mba", "cpa", "esq", "cfa", "dds", "rn"]);

/** Lowercase a-z only, accents stripped: "José Núñez" → "josenunez". */
export function fold(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
}

export function parseName(raw: string): PersonName | null {
  const cleaned = raw.replace(/\([^)]*\)/g, " ").replace(/["“”]/g, " ");
  // drop ", PhD" style suffixes, then read "Last, First" as "First Last"
  const parts = cleaned.split(",").map((p) => p.trim()).filter((p) => p && !SUFFIXES.has(fold(p)));
  const s = parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts[0] ?? "";

  let tokens = s.split(/\s+/).filter((t) => fold(t).length > 0);
  while (tokens.length > 1 && HONORIFICS.has(fold(tokens[0]))) tokens = tokens.slice(1);
  while (tokens.length > 1 && SUFFIXES.has(fold(tokens[tokens.length - 1]))) tokens = tokens.slice(0, -1);
  if (tokens.length === 0) return null;

  tokens = tokens.map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""));
  return {
    full: tokens.join(" "),
    first: tokens[0],
    last: tokens.length > 1 ? tokens[tokens.length - 1] : "",
    middle: tokens.slice(1, -1),
  };
}

// ---------- addresses ----------

const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "yahoo.co.in", "yahoo.in", "ymail.com",
  "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "msn.com", "icloud.com", "me.com", "mac.com",
  "proton.me", "protonmail.com", "pm.me", "aol.com", "gmx.com", "gmx.de", "gmx.net", "web.de", "zoho.com",
  "yandex.com", "yandex.ru", "mail.ru", "qq.com", "163.com", "126.com", "mail.com", "fastmail.com",
  "hey.com", "rediffmail.com", "tutanota.com", "tuta.com", "duck.com",
]);

const ROLE = new Set([
  "info", "contact", "hello", "hi", "support", "sales", "admin", "team", "careers", "jobs", "hr",
  "press", "media", "office", "enquiries", "inquiries", "help", "billing", "noreply", "no-reply",
  "donotreply", "do-not-reply", "webmaster", "marketing", "privacy", "legal", "security", "abuse",
  "postmaster", "mail", "email", "feedback", "recruiting", "recruitment", "admissions", "newsletter",
  "service", "customerservice", "accounts", "partners", "events", "general", "reception",
]);

// Ordinary words that show up in team addresses ("press.office", "client.services").
const TEAM_WORDS = new Set([
  "press", "office", "customer", "customers", "client", "clients", "service", "services", "media",
  "relations", "team", "desk", "web", "news", "investor", "investors", "public", "student",
  "students", "alumni", "research", "tech", "it", "data", "digital", "global", "us", "uk", "eu",
  "group", "dept", "department", "project", "list", "lists", "user", "users", "dev", "devel",
  "announce", "discuss", "community", "open", "source", "business", "corporate", "company",
]);

/** Is this word a team or function rather than part of a person's name? */
export function isRoleWord(word: string): boolean {
  const w = word.toLowerCase();
  return ROLE.has(w) || TEAM_WORDS.has(w);
}

const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org",
  "yopmail.com", "trashmail.com", "sharklasers.com", "getnada.com", "throwawaymail.com",
  "maildrop.cc", "dispostable.com", "fakeinbox.com",
]);

const ASSET_TLDS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "css", "js", "json", "woff", "woff2", "ico", "pdf", "mp4"]);
const JUNK_DOMAINS = new Set([
  "example.com", "example.org", "example.net", "domain.com", "email.com", "yourdomain.com",
  "company.com", "test.com", "mysite.com", "website.com", "sentry.io", "users.noreply.github.com",
  "noreply.github.com",
]);

const EMAIL_RE = /[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9_])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}/gi;
const EMAIL_EXACT = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9_])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;

export function isEmail(s: string): boolean {
  return EMAIL_EXACT.test(s.trim()) && !s.includes("..");
}

export function splitEmail(email: string): { local: string; domain: string } {
  const at = email.lastIndexOf("@");
  return { local: email.slice(0, at).toLowerCase(), domain: email.slice(at + 1).toLowerCase() };
}

export function isFreemail(domain: string): boolean {
  return FREEMAIL.has(domain.toLowerCase());
}

export function isDisposable(domain: string): boolean {
  return DISPOSABLE.has(domain.toLowerCase());
}

export function classify(email: string): EmailKind {
  const { local, domain } = splitEmail(email);
  if (ROLE.has(local)) return "role";
  return FREEMAIL.has(domain) ? "personal" : "work";
}

/**
 * One key per mailbox, for de-duplication. Gmail ignores dots and anything
 * after a plus sign, so j.smith+news@gmail.com and jsmith@gmail.com are the
 * same inbox.
 */
export function canonical(email: string): string {
  const { local, domain } = splitEmail(email.trim());
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return `${local.split("+")[0].replace(/\./g, "")}@gmail.com`;
  }
  return `${local}@${domain}`;
}

function isJunk(local: string, domain: string): boolean {
  const tld = domain.split(".").pop() ?? "";
  if (ASSET_TLDS.has(tld)) return true;
  if (JUNK_DOMAINS.has(domain)) return true;
  if (domain.endsWith(".sentry.io") || domain.endsWith("wixpress.com")) return true;
  if (/^[0-9a-f]{16,}$/.test(local)) return true;
  if (local.includes("..")) return true;
  return false;
}

/** A single address from a provider or an API field: lowercased, or null if it is not usable. */
export function cleanEmail(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const e = s.trim().toLowerCase();
  if (!isEmail(e)) return null;
  const { local, domain } = splitEmail(e);
  return isJunk(local, domain) ? null : e;
}

/** Turn written-out addresses ("jane [at] gmail [dot] com", "jane%40gmail.com") into plain ones. */
// Words that end a sentence in front of a bare domain. "E-MAIL ME @acme.com"
// names no mailbox, so "me" must not become one.
const NOT_LOCAL = new Set([
  "me", "us", "at", "to", "the", "a", "an", "or", "and", "is", "my", "our",
  "email", "e-mail", "mail", "write", "contact", "reach", "call", "here",
]);

// A real domain: labels, then a dotted TLD of letters.
const HOST_FRAG = "[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}";

export function plainAddresses(text: string): string {
  return text
    .replace(/\\u00[0-9a-f]{2}/gi, " ")
    .replace(/%40/gi, "@")
    .replace(/%20/gi, " ")
    .replace(/\s*[\[({]\s*at\s*[\])}]\s*/gi, "@")
    .replace(/\s*[\[({]\s*dot\s*[\])}]\s*/gi, ".")
    // "DRN @THEPETLONGEVITYPROJECT.COM" — a space beside the @ is the
    // commonest way a site hides an address from a scraper. Close the gap
    // only when the right side is a real domain and the left side is a
    // plausible mailbox rather than the last word of the sentence.
    .replace(
      new RegExp(`([a-z0-9._%+-]{2,})\\s+@\\s*(${HOST_FRAG})`, "gi"),
      (whole, local: string, domain: string) =>
        NOT_LOCAL.has(local.toLowerCase()) ? whole : `${local}@${domain}`,
    )
    .replace(new RegExp(`([a-z0-9._%+-]{2,})@\\s+(${HOST_FRAG})`, "gi"), "$1@$2");
}

/**
 * Pull addresses out of free text. Reads the written-out forms people use on
 * their own pages ("jane [at] gmail [dot] com") the way a human reader would.
 */
export function extractEmails(text: string): string[] {
  const prepared = plainAddresses(text);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of prepared.matchAll(EMAIL_RE)) {
    const email = m[0].toLowerCase().replace(/\.+$/, "");
    const { local, domain } = splitEmail(email);
    if (isJunk(local, domain)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/**
 * How well does the part before the @ fit this person's name? 0 to 1.
 *   john.smith / johnsmith88   → 1
 *   jsmith                     → 0.8
 *   johns                      → 0.7
 *   smith                      → 0.5
 *   john                       → 0.45
 */
export function nameMatch(localRaw: string, name: PersonName): number {
  const alpha = localRaw.toLowerCase().split("+")[0].replace(/[^a-z]/g, "");
  const f = fold(name.first);
  const l = fold(name.last);
  if (!alpha || !f) return 0;

  if (!l) {
    if (alpha === f) return 0.6;
    return f.length >= 5 && alpha.includes(f) ? 0.4 : 0;
  }

  const mids = name.middle.map(fold).filter(Boolean);
  if (alpha === f + l || alpha === l + f) return 1;
  if (mids.length) {
    if (alpha === [f, ...mids, l].join("")) return 1;
    if (alpha === [f, ...mids.map((m) => m[0]), l].join("")) return 1;
  }
  if (alpha === f[0] + l || alpha === l + f[0]) return 0.8;
  if (f.length >= 3 && l.length >= 3 && alpha.includes(f) && alpha.includes(l)) return 0.85;
  if (f.length > 1 && alpha === f + l[0]) return 0.7;
  if (l.length >= 4 && alpha === l) return 0.5;
  if (f.length >= 3 && alpha === f) return 0.45;
  if (l.length >= 5 && alpha.includes(l)) return 0.45;
  if (f.length >= 5 && alpha.includes(f)) return 0.4;
  if (alpha === f[0] + l[0]) return 0.2;
  return 0;
}

// ---------- domains, handles ----------

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "or", "ne", "go"]);

/** careers.mckinsey.com → mckinsey.com ; www.bbc.co.uk → bbc.co.uk */
export function registrable(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const p = h.split(".");
  if (p.length <= 2) return h;
  const n = p[p.length - 1].length === 2 && SECOND_LEVEL.has(p[p.length - 2]) ? 3 : 2;
  return p.slice(-n).join(".");
}

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;

/** Accepts "mckinsey.com", "https://www.mckinsey.com/careers", "jane@mckinsey.com". Null if it is not a domain. */
export function toDomain(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  if (s.includes("@")) s = s.slice(s.lastIndexOf("@") + 1);
  s = s.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/^www\./, "");
  return DOMAIN_RE.test(s) ? s : null;
}

/** "https://www.linkedin.com/in/jane-doe-123/" → "jane-doe-123" */
export function linkedinHandle(input: string): string | null {
  const s = input.trim();
  const m = s.match(/linkedin\.com\/in\/([^/?#\s]+)/i);
  if (m) return decodeURIComponent(m[1]).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{2,99}$/i.test(s) ? s.toLowerCase() : null;
}

/** "https://github.com/torvalds" or "@torvalds" → "torvalds" */
export function githubLogin(input: string): string | null {
  const s = input.trim();
  const m = s.match(/github\.com\/([a-z0-9](?:[a-z0-9-]{0,38}))/i);
  if (m) return m[1];
  const bare = s.replace(/^@/, "");
  return /^[a-z0-9](?:[a-z0-9-]{0,38})$/i.test(bare) ? bare : null;
}

/**
 * A link we are willing to show: http or https only. Profile fields and search
 * results are written by strangers, so anything else (javascript:, data:) is dropped.
 * A bare "site.dev" gets https:// added.
 */
export function httpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const s = raw.trim();
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Digits with an optional leading +, for de-duplicating phone numbers. */
export function phoneKey(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  return digits.startsWith("+") ? `+${digits.slice(1).replace(/\+/g, "")}` : digits.replace(/\+/g, "");
}

const MAIL_HOSTS: Record<string, string> = {
  google: "Google", microsoft: "Microsoft 365", proofpoint: "Proofpoint", mimecast: "Mimecast",
  zoho: "Zoho", proton: "Proton",
};

/** Friendly name for a mail host id from an MX lookup ("google" → "Google"). */
export function mailHostName(provider: string | null | undefined): string | null {
  return provider ? MAIL_HOSTS[provider] ?? null : null;
}
