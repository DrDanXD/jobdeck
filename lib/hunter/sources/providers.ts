// Paid data providers. Each one is optional: set its key and it joins the
// waterfall. Request and response shapes follow each provider's public docs.

import type { Ctx, DomainExample, Evidence, Query, RawEmail, RawPhone, Source, SourceOutput, VerifyStatus } from "../types";
import { SourceError } from "../types";
import { body, call } from "../http";
import { cleanEmail } from "../text";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function hasPersonKeys(q: Query): boolean {
  return Boolean(q.linkedin) || Boolean(q.name && q.name.last && (q.company || q.domain));
}

// ---------- Hunter (hunter.io): work addresses, formats, verification ----------

const HUNTER_STATUS = new Set(["valid", "invalid", "accept_all", "webmail", "disposable", "unknown"]);

export async function hunterGet(ctx: Ctx, path: string, params: Record<string, string>): Promise<{ status: number; data: any }> {
  const url = new URL(`https://api.hunter.io/v2/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await call(ctx, url.toString(), { headers: { "X-API-KEY": ctx.env.HUNTER_API_KEY ?? "" } }, 15_000);
  if (res.status === 401) throw new SourceError("Hunter rejected the API key.");
  if (res.status === 429) throw new SourceError("Hunter quota or rate limit reached.");
  const json = await body(res);
  if (res.status >= 400 && res.status !== 404) {
    throw new SourceError(text(json?.errors?.[0]?.details) ?? `Hunter answered ${res.status}.`);
  }
  return { status: res.status, data: json?.data ?? null };
}

function hunterExamples(data: any): DomainExample[] {
  const out: DomainExample[] = [];
  for (const e of Array.isArray(data?.emails) ? data.emails : []) {
    const email = cleanEmail(e?.value);
    if (!email) continue;
    out.push({
      email,
      first: text(e.first_name),
      last: text(e.last_name),
      position: text(e.position),
      confidence: typeof e.confidence === "number" ? clamp(e.confidence, 1, 99) : 70,
      evidence: { source: "hunter", label: "Hunter", url: text(e.sources?.[0]?.uri) },
    });
  }
  return out;
}

export const hunterSource: Source = {
  id: "hunter",
  label: "Hunter",
  keys: ["HUNTER_API_KEY"],

  skip(q) {
    if (hasPersonKeys(q)) return null;
    if (!q.name && (q.domain || q.company)) return null; // company search
    return "needs a name plus a company, or a LinkedIn URL";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const where: Record<string, string> = q.domain ? { domain: q.domain } : q.company ? { company: q.company } : {};

    // domain search: no person, just the company
    if (!q.name && !q.linkedin) {
      const { data } = await hunterGet(ctx, "domain-search", { ...where, limit: "10" });
      return { examples: hunterExamples(data), pattern: text(data?.pattern), domain: text(data?.domain) };
    }

    const who: Record<string, string> = {};
    if (q.name && q.name.last) { who.first_name = q.name.first; who.last_name = q.name.last; }
    if (q.linkedin) who.linkedin_handle = q.linkedin;

    const { data } = await hunterGet(ctx, "email-finder", { ...where, ...who });
    const out: SourceOutput = { domain: text(data?.domain) };
    const email = cleanEmail(data?.email);

    if (email) {
      const uris: string[] = (Array.isArray(data.sources) ? data.sources : []).map((s: any) => text(s?.uri)).filter(Boolean);
      const status = HUNTER_STATUS.has(data.verification?.status) ? (data.verification.status as VerifyStatus) : undefined;
      const more: Evidence[] = uris.slice(0, 3).map((url) => ({ source: "hunter", label: "Seen on", url }));
      out.emails = [{
        value: email,
        confidence: typeof data.score === "number" ? clamp(data.score, 1, 99) : 70,
        status,
        evidence: {
          source: "hunter",
          label: "Hunter",
          note: uris.length ? `seen on ${uris.length} public page${uris.length === 1 ? "" : "s"}` : "built from the company's format",
        },
        more,
      }];
      const fullName = [text(data.first_name), text(data.last_name)].filter(Boolean).join(" ");
      out.profile = {
        name: fullName || undefined,
        title: text(data.position),
        company: text(data.company),
        linkedin: text(data.linkedin_url),
      };
      return out;
    }

    // no address for this person: learn the company's format instead
    const domain = q.domain ?? out.domain;
    if (domain) {
      const ds = await hunterGet(ctx, "domain-search", { domain, limit: "10" });
      out.examples = hunterExamples(ds.data);
      out.pattern = text(ds.data?.pattern);
    }
    return out;
  },
};

// ---------- Apollo (apollo.io): work address, sometimes personal ----------

export const apolloSource: Source = {
  id: "apollo",
  label: "Apollo",
  keys: ["APOLLO_API_KEY"],

  skip(q) {
    return hasPersonKeys(q) ? null : "needs a name plus a company, or a LinkedIn URL";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const url = new URL("https://api.apollo.io/api/v1/people/match");
    if (q.name) {
      url.searchParams.set("first_name", q.name.first);
      if (q.name.last) url.searchParams.set("last_name", q.name.last);
    }
    if (q.company) url.searchParams.set("organization_name", q.company);
    if (q.domain) url.searchParams.set("domain", q.domain);
    if (q.linkedin) url.searchParams.set("linkedin_url", `https://www.linkedin.com/in/${q.linkedin}`);
    url.searchParams.set("reveal_personal_emails", "true");

    const res = await call(ctx, url.toString(), {
      method: "POST",
      headers: {
        "x-api-key": ctx.env.APOLLO_API_KEY ?? "",
        "content-type": "application/json",
        "cache-control": "no-cache",
        accept: "application/json",
      },
    }, 15_000);
    if (res.status === 401 || res.status === 403) throw new SourceError("Apollo rejected the API key, or this plan has no enrichment access.");
    if (res.status === 402 || res.status === 422) throw new SourceError("Apollo could not run this lookup (credits or plan).");
    if (res.status === 429) throw new SourceError("Apollo rate limit reached.");
    if (!res.ok) throw new SourceError(`Apollo answered ${res.status}.`);

    const p = (await body(res))?.person;
    if (!p) return {};

    const evidence: Evidence = { source: "apollo", label: "Apollo", url: text(p.linkedin_url) };
    const emails: RawEmail[] = [];

    const work = cleanEmail(p.email);
    // Apollo returns a placeholder when an address exists but is not unlocked on the plan
    if (work && !work.startsWith("email_not_unlocked")) {
      const verified = p.email_status === "verified";
      emails.push({ value: work, confidence: verified ? 90 : 70, status: verified ? "valid" : undefined, evidence });
    }
    for (const raw of Array.isArray(p.personal_emails) ? p.personal_emails : []) {
      const email = cleanEmail(raw);
      if (email) emails.push({ value: email, confidence: 75, evidence });
    }

    // Numbers Apollo already holds for the person. Fresh mobile reveals are
    // delivered to a webhook later, which this lookup does not wait for.
    const phones: RawPhone[] = [];
    const numbers = Array.isArray(p.contact?.phone_numbers) ? p.contact.phone_numbers
      : Array.isArray(p.phone_numbers) ? p.phone_numbers : [];
    for (const n of numbers) {
      const value = text(n?.sanitized_number) ?? text(n?.raw_number);
      if (value) phones.push({ value, label: text(n?.type), confidence: 70, evidence });
    }

    return {
      emails,
      phones,
      profile: {
        name: text(p.name),
        title: text(p.title),
        company: text(p.organization?.name),
        linkedin: text(p.linkedin_url),
        location: [text(p.city), text(p.state), text(p.country)].filter(Boolean).join(", ") || undefined,
      },
    };
  },
};

// ---------- People Data Labs: personal addresses and mobile numbers ----------

export const pdlSource: Source = {
  id: "pdl",
  label: "People Data Labs",
  keys: ["PDL_API_KEY"],

  skip(q) {
    return hasPersonKeys(q) ? null : "needs a name plus a company, or a LinkedIn URL";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const url = new URL("https://api.peopledatalabs.com/v5/person/enrich");
    if (q.linkedin) url.searchParams.set("profile", `linkedin.com/in/${q.linkedin}`);
    if (q.name) url.searchParams.set("name", q.name.full);
    const company = q.company ?? q.domain;
    if (company) url.searchParams.set("company", company);
    url.searchParams.set("min_likelihood", "6");

    const res = await call(ctx, url.toString(), { headers: { "X-Api-Key": ctx.env.PDL_API_KEY ?? "" } }, 15_000);
    if (res.status === 404) return {}; // no match
    if (res.status === 401 || res.status === 403) throw new SourceError("People Data Labs rejected the API key.");
    if (res.status === 402) throw new SourceError("People Data Labs is out of credits.");
    if (res.status === 429) throw new SourceError("People Data Labs rate limit reached.");
    if (!res.ok) throw new SourceError(`People Data Labs answered ${res.status}.`);

    const json = await body(res);
    const d = json?.data;
    if (!d) return {};

    const confidence = clamp((typeof json.likelihood === "number" ? json.likelihood : 6) * 10, 30, 90);
    const evidence: Evidence = { source: "pdl", label: "People Data Labs", url: text(d.linkedin_url) ? `https://${String(d.linkedin_url).replace(/^https?:\/\//, "")}` : undefined };

    const emails: RawEmail[] = [];
    const add = (raw: unknown, bonus = 0) => {
      const email = cleanEmail(raw);
      if (email && !emails.some((e) => e.value === email)) emails.push({ value: email, confidence: clamp(confidence + bonus, 1, 95), evidence });
    };
    add(d.recommended_personal_email, 5);
    for (const e of Array.isArray(d.personal_emails) ? d.personal_emails : []) add(e);
    add(d.work_email);

    const phones: RawPhone[] = [];
    const mobile = text(d.mobile_phone);
    if (mobile) phones.push({ value: mobile, label: "mobile", confidence, evidence });
    for (const n of Array.isArray(d.phone_numbers) ? d.phone_numbers : []) {
      const value = text(n);
      if (value && value !== mobile) phones.push({ value, confidence: clamp(confidence - 10, 1, 95), evidence });
    }

    // Free PDL plans answer these fields with true/false instead of the value.
    const hidden = [d.work_email, d.personal_emails, d.recommended_personal_email, d.mobile_phone, d.phone_numbers].some((v) => v === true);

    return {
      emails,
      phones,
      profile: {
        name: text(d.full_name),
        title: text(d.job_title),
        company: text(d.job_company_name),
        linkedin: evidence.url,
      },
      note: hidden ? "People Data Labs has contact details for this person, but this plan only shows yes/no." : undefined,
    };
  },
};
