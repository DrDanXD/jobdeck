// The open web: search for pages that name the person, then read those pages.
// Needs one search key. Any of the three works; if one fails (out of credits,
// rate limited) the next one is tried.

import type { Ctx, DomainExample, Profile, Query, RawEmail, Source, SourceOutput } from "../types";
import { SourceError } from "../types";
import { body, call, emailsFromHtml, fetchPage, nameNear } from "../http";
import { classify, extractEmails, fold, nameMatch, registrable, splitEmail } from "../text";

export interface WebResult { url: string; title: string; text: string }

interface SearchProvider {
  key: string;
  name: string;
  search(ctx: Ctx, query: string, limit: number): Promise<WebResult[]>;
}

function fail(name: string, status: number): never {
  if (status === 401 || status === 403) throw new SourceError(`${name} rejected the API key.`);
  if (status === 402) throw new SourceError(`${name} is out of credits.`);
  if (status === 429) throw new SourceError(`${name} rate limit reached.`);
  throw new SourceError(`${name} answered ${status}.`);
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

const firecrawl: SearchProvider = {
  key: "FIRECRAWL_API_KEY",
  name: "Firecrawl",
  async search(ctx, query, limit) {
    const res = await call(ctx, "https://api.firecrawl.dev/v2/search", {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.env.FIRECRAWL_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ query, limit }),
    }, 15_000);
    if (!res.ok) fail(this.name, res.status);
    const json = await body(res);
    const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json?.data?.web) ? json.data.web : [];
    return rows.map((r: any) => ({ url: str(r.url), title: str(r.title), text: str(r.description) || str(r.snippet) }));
  },
};

// Request format (POST google.serper.dev/search, X-API-KEY) is the commonly
// used one; only the response shape was confirmed against Serper's own page.
const serper: SearchProvider = {
  key: "SERPER_API_KEY",
  name: "Serper",
  async search(ctx, query, limit) {
    const res = await call(ctx, "https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": ctx.env.SERPER_API_KEY ?? "", "content-type": "application/json" },
      body: JSON.stringify({ q: query, num: limit }),
    }, 12_000);
    if (!res.ok) fail(this.name, res.status);
    const json = await body(res);
    const rows = Array.isArray(json?.organic) ? json.organic : [];
    return rows.map((r: any) => ({ url: str(r.link), title: str(r.title), text: str(r.snippet) }));
  },
};

const brave: SearchProvider = {
  key: "BRAVE_API_KEY",
  name: "Brave Search",
  async search(ctx, query, limit) {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
    const res = await call(ctx, url, {
      headers: { "X-Subscription-Token": ctx.env.BRAVE_API_KEY ?? "", accept: "application/json" },
    }, 12_000);
    if (!res.ok) fail(this.name, res.status);
    const json = await body(res);
    const rows = Array.isArray(json?.web?.results) ? json.web.results : [];
    return rows.map((r: any) => ({
      url: str(r.url),
      title: str(r.title),
      text: [str(r.description), ...(Array.isArray(r.extra_snippets) ? r.extra_snippets.map(str) : [])].join(" "),
    }));
  },
};

const PROVIDERS = [firecrawl, serper, brave];
export const WEB_KEYS = PROVIDERS.map((p) => p.key);

export function hasWebKey(env: Ctx["env"]): boolean {
  return WEB_KEYS.some((k) => Boolean(env[k]));
}

export async function searchWeb(ctx: Ctx, query: string, limit: number): Promise<WebResult[]> {
  let last: unknown = null;
  for (const p of PROVIDERS) {
    if (!ctx.env[p.key]) continue;
    try {
      return (await p.search(ctx, query, limit)).filter((r) => r.url);
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new SourceError("No web search key is set.");
}

// Pages we never read: login walls, and contact-data sellers whose pages show
// masked or recycled addresses rather than a first-hand source.
const BLOCKED = new Set([
  "linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "tiktok.com", "youtube.com",
  "rocketreach.co", "contactout.com", "zoominfo.com", "signalhire.com", "apollo.io", "lusha.com",
  "leadiq.com", "datanyze.com", "spokeo.com", "beenverified.com", "whitepages.com", "radaris.com",
  "truepeoplesearch.com", "peekyou.com", "clay.com", "seamless.ai", "hunter.io", "snov.io",
  "crunchbase.com", "pitchbook.com", "peopledatalabs.com", "emailsherlock.com",
]);

// Sites that are never a company's own home, for working a domain out of a company name.
const NOT_A_HOMEPAGE = new Set([
  ...BLOCKED, "wikipedia.org", "bloomberg.com", "glassdoor.com", "indeed.com", "yelp.com", "github.com",
  "medium.com", "reddit.com", "forbes.com", "google.com", "apple.com", "amazon.com", "g2.com",
  "trustpilot.com", "dnb.com", "owler.com", "wellfound.com", "ycombinator.com", "builtin.com",
  "craft.co", "tracxn.com", "cbinsights.com", "sec.gov", "opencorporates.com",
]);

function hostOf(url: string): string | null {
  try { return registrable(new URL(url).hostname); } catch { return null; }
}

/** "McKinsey & Company" → "mckinsey.com", via the top search result. Null if nothing fits. */
export async function resolveDomain(company: string, ctx: Ctx): Promise<string | null> {
  const results = await searchWeb(ctx, `${company} official website`, 5);
  const key = fold(company);
  const hosts = results.map((r) => hostOf(r.url)).filter((h): h is string => Boolean(h) && !NOT_A_HOMEPAGE.has(h as string));
  // prefer a host that shares a word with the company name
  const words = company.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const byName = hosts.find((h) => {
    const label = h.split(".")[0];
    return key.includes(fold(label)) || words.some((w) => label.includes(w));
  });
  return byName ?? hosts[0] ?? null;
}

export const webSource: Source = {
  id: "web",
  label: "Public web",
  keys: WEB_KEYS,

  skip(q) {
    if (q.name && q.name.last) return null;
    if (!q.name && q.domain) return null;
    return "needs a full name";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const queries: string[] = [];
    if (q.name) {
      const quoted = `"${q.name.full}"`;
      queries.push(`${quoted} email${q.company ? ` "${q.company}"` : q.domain ? ` ${q.domain}` : ""}`);
      queries.push(`${quoted} "@gmail.com"`);
      if (q.domain) queries.push(`${quoted} "@${q.domain}"`);
    } else {
      queries.push(`"@${q.domain}" email`);
    }

    const settled = await Promise.allSettled(queries.map((query) => searchWeb(ctx, query, 6)));
    const good = settled.filter((s): s is PromiseFulfilledResult<WebResult[]> => s.status === "fulfilled");
    if (good.length === 0) {
      const first = settled[0] as PromiseRejectedResult;
      throw first.reason instanceof Error ? first.reason : new SourceError("Web search failed.");
    }

    const results: WebResult[] = [];
    const seenUrls = new Set<string>();
    for (const g of good) for (const r of g.value) {
      if (seenUrls.has(r.url)) continue;
      seenUrls.add(r.url);
      results.push(r);
    }

    const emails: RawEmail[] = [];
    const examples: DomainExample[] = [];
    const profile: Profile = {};
    const seen = new Set<string>();

    const consider = (email: string, url: string, text: string) => {
      const { local, domain } = splitEmail(email);
      const atDomain = Boolean(q.domain) && registrable(domain) === registrable(q.domain!);
      const tag = `${email}|${url}`;
      if (seen.has(tag)) return;
      seen.add(tag);

      if (atDomain) examples.push({ email, confidence: 60, evidence: { source: "web", label: "Public web page", url } });
      if (!q.name || classify(email) === "role") return;

      const m = nameMatch(local, q.name);
      const near = nameNear(text, email, q.name.first, q.name.last);
      if (m >= 0.6 || (m >= 0.4 && near)) {
        emails.push({
          value: email,
          confidence: Math.min(90, Math.round(25 + 40 * m + (near ? 10 : 0) + (atDomain ? 12 : 0))),
          evidence: {
            source: "web",
            label: "Public web page",
            url,
            note: near ? "name appears next to the address" : undefined,
          },
        });
      }
    };

    const readable: WebResult[] = [];
    for (const r of results) {
      const host = hostOf(r.url);
      if (!host) continue;
      if (host === "linkedin.com" && q.name && !profile.linkedin && /linkedin\.com\/in\//i.test(r.url)) {
        const title = fold(r.title);
        if (title.includes(fold(q.name.first)) && title.includes(fold(q.name.last))) profile.linkedin = r.url.split("?")[0];
      }
      if (BLOCKED.has(host)) continue;
      const snippet = `${r.title} ${r.text}`;
      for (const email of extractEmails(snippet)) consider(email, r.url, snippet);
      if (!/\.(pdf|docx?|pptx?|xlsx?|zip)(\?|$)/i.test(r.url)) readable.push(r);
    }

    const pages = await Promise.all(readable.slice(0, 6).map((r) => fetchPage(ctx, r.url, 5_000)));
    for (const page of pages) {
      if (!page) continue;
      const { emails: found, text } = emailsFromHtml(page.html);
      for (const email of found) consider(email, page.url, text);
    }

    return { emails, examples, profile };
  },
};
