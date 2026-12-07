// Dan's Hunter. Run: npx tsx tests/hunter.test.ts
// No network: every outside service is replaced by a fixture shaped like the
// provider's documented response. Everyone named here is made up.

import {
  canonical, classify, cleanEmail, extractEmails, githubLogin, httpUrl, isEmail, linkedinHandle, nameMatch,
  parseName, registrable, toDomain,
} from "../lib/hunter/text";
import { applyPattern, detectPattern, guessWorkEmails, patternOf } from "../lib/hunter/patterns";
import { emailsFromHtml, fetchPage, nameNear, parseMx } from "../lib/hunter/http";
import { findPerson, searchDomain, sourceCatalog, verifyEmail } from "../lib/hunter/engine";
import type { Ctx, DomainExample } from "../lib/hunter/types";

let pass = 0, fail = 0;
function eq(label: string, got: unknown, want: unknown) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  const ok = a === b;
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) console.log(`      got  ${a}\n      want ${b}`);
}
const ok = (label: string, cond: boolean) => eq(label, cond, true);

// ---------- fixtures ----------

type Reply = (url: URL, init?: RequestInit) => Response;
type Route = [string | RegExp, Reply];

function net(routes: Route[], env: Record<string, string> = {}): Ctx & { calls: string[] } {
  const calls: string[] = [];
  const fake = async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    for (const [m, reply] of routes) {
      if (typeof m === "string" ? url.startsWith(m) : m.test(url)) return reply(new URL(url), init);
    }
    return new Response("not found", { status: 404 });
  };
  return { fetch: fake as typeof fetch, env, calls };
}
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
const html = (s: string) => new Response(s, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

const MX_GOOGLE: Route = ["https://dns.google/resolve", () => json({ Status: 0, Answer: [{ type: 15, data: "10 aspmx.l.google.com." }] })];
const MX_NONE: Route = ["https://dns.google/resolve", () => json({ Status: 3 })];

const ada = parseName("Ada Quill")!;
const ex = (email: string, first?: string, last?: string): DomainExample =>
  ({ email, first, last, evidence: { source: "site", label: "Company site" } });

async function main() {
  // ---------- names ----------
  eq("name: plain", parseName("Ada Quill"), { full: "Ada Quill", first: "Ada", last: "Quill", middle: [] });
  eq("name: last, first", parseName("Quill, Ada")?.full, "Ada Quill");
  eq("name: title and suffix", parseName("Dr. Ada M. Quill, PhD"), { full: "Ada M Quill", first: "Ada", last: "Quill", middle: ["M"] });
  eq("name: nickname in brackets", parseName("Ada (Addie) Quill")?.full, "Ada Quill");
  eq("name: single word", parseName("Ada")?.last, "");
  eq("name: nothing usable", parseName("  ()  "), null);

  // ---------- addresses ----------
  eq("extract: plain and written-out forms",
    extractEmails("Reach ada.quill@gmail.com or ada [at] acmerobotics [dot] io. Also Ada.Quill@Gmail.com."),
    ["ada.quill@gmail.com", "ada@acmerobotics.io"]);
  eq("extract: drops image names, hashes, placeholders",
    extractEmails("logo@2x.png you@example.com 9f8e7d6c5b4a39281706f5e4d3c2b1a0@o1.ingest.sentry.io real@acmerobotics.io."),
    ["real@acmerobotics.io"]);
  eq("extract: url-encoded mailto", extractEmails("mailto:ada%40acmerobotics.io"), ["ada@acmerobotics.io"]);
  // A space beside the @ is the commonest anti-scraper trick. Real example:
  // thepetlongevityproject.com publishes its only address this way.
  eq(
    "extract: space before the @, in caps",
    extractEmails("IF YOU CANNOT REACH US BY PHONE, E-MAIL ME AT: DRN @THEPETLONGEVITYPROJECT.COM"),
    ["drn@thepetlongevityproject.com"],
  );
  eq("extract: space on both sides of the @", extractEmails("ada @ acmerobotics.io"), ["ada@acmerobotics.io"]);
  eq("extract: space after the @", extractEmails("ada@ acmerobotics.io"), ["ada@acmerobotics.io"]);
  eq("extract: a sentence ending in a bare domain names no mailbox", extractEmails("E-mail me @acmerobotics.io"), []);
  eq("extract: a handle is not an address", extractEmails("Follow us @acmerobotics on X"), []);
  ok("isEmail accepts a normal address", isEmail("ada.quill+news@gmail.com"));
  ok("isEmail rejects double dots", !isEmail("ada..quill@gmail.com"));
  eq("cleanEmail: github noreply is unusable", cleanEmail("123+ada@users.noreply.github.com"), null);
  eq("classify: gmail is personal", classify("ada.quill@gmail.com"), "personal");
  eq("classify: company is work", classify("ada@acmerobotics.io"), "work");
  eq("classify: info@ is a shared inbox", classify("info@acmerobotics.io"), "role");
  eq("canonical: gmail ignores dots and plus tags", canonical("A.da.Quill+jobs@googlemail.com"), "adaquill@gmail.com");
  eq("canonical: other hosts keep their dots", canonical("ada.quill@acmerobotics.io"), "ada.quill@acmerobotics.io");

  eq("match: first.last", nameMatch("ada.quill", ada), 1);
  eq("match: firstlast + digits", nameMatch("adaquill88", ada), 1);
  eq("match: initial + last", nameMatch("aquill", ada), 0.8);
  eq("match: last only", nameMatch("quill", ada), 0.5);
  eq("match: first only", nameMatch("ada", ada), 0.45);
  eq("match: a stranger", nameMatch("bob.stone", ada), 0);

  eq("registrable: subdomain", registrable("careers.acmerobotics.io"), "acmerobotics.io");
  eq("registrable: co.uk", registrable("www.bbc.co.uk"), "bbc.co.uk");
  eq("toDomain: url", toDomain("https://www.acmerobotics.io/team?x=1"), "acmerobotics.io");
  eq("toDomain: a company name is not a domain", toDomain("Acme Robotics"), null);
  eq("linkedin handle", linkedinHandle("https://www.linkedin.com/in/Ada-Quill-123/?trk=x"), "ada-quill-123");
  eq("github login", githubLogin("https://github.com/adaquill"), "adaquill");
  eq("links: bare site gets https", httpUrl("adaquill.dev"), "https://adaquill.dev/");
  eq("links: script and data links are dropped", [httpUrl("javascript:alert(1)"), httpUrl("data:text/html,x")], [undefined, undefined]);

  // ---------- formats ----------
  eq("pattern: apply", applyPattern("{f}{last}", ada), "aquill");
  eq("pattern: an initial cannot fill {first}", applyPattern("{first}.{last}", parseName("T. Kumar")!), null);
  eq("pattern: reverse lookup", patternOf("ada.quill", "Ada", "Quill"), "{first}.{last}");
  eq("pattern: a trailing number is still the same format",
    patternOf("aquill3", "Ada", "Quill"), "{f}{last}");
  eq("pattern: a format detected despite the collision numbers",
    detectPattern([ex("aquill3@acme.io", "Ada", "Quill"), ex("bstone@acme.io", "Bob", "Stone")], "acme.io"),
    { pattern: "{f}{last}", basis: "named", votes: 2 });
  eq("pattern: learned from named people",
    detectPattern([ex("bstone@acmerobotics.io", "Bob", "Stone"), ex("cvega@acmerobotics.io", "Cy", "Vega"), ex("info@acmerobotics.io")], "acmerobotics.io"),
    { pattern: "{f}{last}", basis: "named", votes: 2 });
  eq("pattern: read from shape",
    detectPattern([ex("bob.stone@acmerobotics.io"), ex("cy.vega@acmerobotics.io"), ex("press@acmerobotics.io")], "acmerobotics.io"),
    { pattern: "{first}.{last}", basis: "shape", votes: 2 });
  eq("pattern: team mailboxes and list hosts are not people",
    detectPattern([ex("press.office@acmerobotics.io"), ex("client.services@acmerobotics.io"), ex("dev-team@lists.acmerobotics.io"), ex("bob.stone@lists.acmerobotics.io")], "acmerobotics.io"),
    null);
  eq("pattern: one word before the @ is a shape we can read, but not which name",
    detectPattern([ex("zygi@acme.io"), ex("steinke@acme.io"), ex("press@acme.io")], "acme.io"),
    { pattern: "{first}", basis: "single", votes: 2 });
  eq("pattern: one single address is not enough",
    detectPattern([ex("zygi@acme.io"), ex("info@acme.io")], "acme.io"), null);
  eq("guess: a one-word format offers both names and says why",
    guessWorkEmails(ada, "acme.io", { pattern: "{first}", basis: "single", votes: 2 }).map((g) => [g.value, g.confidence]),
    [["ada@acme.io", 50], ["quill@acme.io", 45]]);
  eq("guess: known format gives one confident guess",
    guessWorkEmails(ada, "acmerobotics.io", { pattern: "{f}{last}", basis: "named", votes: 3 }).map((g) => [g.value, g.confidence]),
    [["aquill@acmerobotics.io", 70]]);
  eq("guess: unknown format gives three low ones",
    guessWorkEmails(ada, "acmerobotics.io", null).map((g) => [g.value, g.confidence]),
    [["ada.quill@acmerobotics.io", 30], ["aquill@acmerobotics.io", 20], ["ada@acmerobotics.io", 12]]);

  // ---------- dns, pages ----------
  eq("mx: google", parseMx("a.io", { Status: 0, Answer: [{ type: 15, data: "1 aspmx.l.google.com." }] })?.provider, "google");
  eq("mx: null MX means no mail", parseMx("a.io", { Status: 0, Answer: [{ type: 15, data: "0 ." }] })?.hasMx, false);
  eq("mx: no such domain", parseMx("a.io", { Status: 3 })?.hasMx, false);
  eq("mx: resolver failure is unknown, not 'no mail'", parseMx("a.io", { Status: 2 }), null);

  const page = `<html><script>var x="skip@acmerobotics.io"</script><body><p>Ada Quill, CTO</p>
    <a href="mailto:ada.quill@acmerobotics.io?subject=hi">Email</a> <span>bob&#64;acmerobotics&#46;io</span>
    <script type="application/ld+json">{"email":"hello@acmerobotics.io"}</script></body></html>`;
  eq("page: text, mailto and structured data", emailsFromHtml(page).emails.sort(),
    ["ada.quill@acmerobotics.io", "bob@acmerobotics.io", "hello@acmerobotics.io"]);
  ok("page: name next to the address", nameNear("Ada Quill — ada.q@acmerobotics.io", "ada.q@acmerobotics.io", "Ada", "Quill"));

  const guard = net([["https://hop.acmerobotics.io", () => new Response(null, { status: 302, headers: { location: "http://localhost/admin" } })]]);
  eq("fetch: refuses raw IPs", await fetchPage(guard, "http://169.254.169.254/latest/meta-data"), null);
  eq("fetch: refuses internal names", await fetchPage(guard, "http://db.internal/"), null);
  eq("fetch: refuses a redirect to localhost", await fetchPage(guard, "https://hop.acmerobotics.io/"), null);
  eq("fetch: never called the refused hosts", guard.calls, ["https://hop.acmerobotics.io/"]);

  // ---------- person lookup: free sources only ----------
  const github: Route[] = [
    ["https://api.github.com/search/users", () => json({ total_count: 2, items: [{ login: "adaquill", type: "User" }, { login: "ada-q-bot", type: "User" }] })],
    ["https://api.github.com/users/adaquill/repos", () => json([{ full_name: "adaquill/arm", fork: false, size: 10 }, { full_name: "adaquill/forked", fork: true, size: 10 }])],
    ["https://api.github.com/users/adaquill", () => json({ login: "adaquill", name: "Ada Quill", company: "@acmerobotics", location: "Baltimore", email: "ada.quill@gmail.com", blog: "javascript:alert(1)", html_url: "https://github.com/adaquill" })],
    ["https://api.github.com/users/ada-q-bot", () => json({ login: "ada-q-bot", name: "Build Bot", email: "bot@elsewhere.io", html_url: "https://github.com/ada-q-bot" })],
    ["https://api.github.com/repos/adaquill/arm/commits", () => json([
      { html_url: "https://github.com/adaquill/arm/commit/1", author: { login: "adaquill" }, commit: { author: { name: "Ada Quill", email: "adaquill@gmail.com" } } },
      { html_url: "https://github.com/adaquill/arm/commit/2", author: { login: "adaquill" }, commit: { author: { name: "Ada Quill", email: "7+adaquill@users.noreply.github.com" } } },
      { html_url: "https://github.com/adaquill/arm/commit/3", author: { login: "someone-else" }, commit: { author: { name: "Other", email: "other@gmail.com" } } },
    ])],
  ];
  const site: Route[] = [
    ["https://acmerobotics.io/team", () => html(`<p>Bob Stone bob.stone@acmerobotics.io</p><p>Cy Vega cy.vega@acmerobotics.io</p>`)],
    ["https://acmerobotics.io/contact", () => html(`<a href="mailto:hello@acmerobotics.io">hello</a>`)],
  ];

  const free = net([MX_GOOGLE, ...github, ...site]);
  const r1 = await findPerson({ name: "Ada Quill", company: "acmerobotics.io" }, free);
  eq("person: gmail first, then the work guess", r1.emails.map((e) => [e.value, e.kind, e.basis]),
    [["ada.quill@gmail.com", "personal", "found"], ["ada.quill@acmerobotics.io", "work", "guess"]]);
  eq("person: profile and commit merged into one mailbox with both receipts",
    r1.emails[0].evidence.map((e) => e.label), ["GitHub profile", "Public commit"]);
  ok("person: two receipts raise confidence", r1.emails[0].confidence > 88);
  eq("person: company format read from its own site", r1.pattern, { pattern: "{first}.{last}", basis: "shape", votes: 2 });
  eq("person: guess uses that format", r1.emails[1].confidence, 55);
  eq("person: github profile carried over", [r1.profile.github, r1.profile.location], ["https://github.com/adaquill", "Baltimore"]);
  eq("person: a script link in a stranger's profile is never passed on", r1.profile.website, undefined);
  eq("person: source states", r1.sources.map((s) => [s.id, s.state]),
    [["github", "ok"], ["github-org", "empty"], ["site", "ok"], ["web", "locked"], ["hunter", "locked"], ["apollo", "locked"], ["pdl", "locked"]]);
  ok("person: the other commit author and the bot never appear",
    !JSON.stringify(r1.emails).includes("other@gmail.com") && !JSON.stringify(r1.emails).includes("bot@elsewhere.io"));
  ok("person: no key, no paid call", !free.calls.some((u) => /hunter\.io|apollo\.io|peopledatalabs|firecrawl|brave|serper/.test(u)));

  const dead = await findPerson({ name: "Ada Quill", company: "acmerobotics.io" }, net([MX_NONE]));
  eq("person: no mail server means no guesses", dead.emails, []);
  ok("person: and says why", dead.notes[0].includes("no mail server"));

  let threw = "";
  try { await findPerson({ name: "" }, net([])); } catch (e) { threw = (e as Error).message; }
  eq("person: empty input is refused", threw, "Give me a name, a LinkedIn URL or a GitHub username.");

  // ---------- person lookup: every provider on ----------
  const paid: Route[] = [
    ["https://api.hunter.io/v2/email-finder", (u) => {
      ok("hunter: asked with name and domain", u.searchParams.get("first_name") === "Ada" && u.searchParams.get("domain") === "acmerobotics.io");
      return json({ data: { first_name: "Ada", last_name: "Quill", email: "ada@acmerobotics.io", score: 91, domain: "acmerobotics.io", position: "CTO", company: "Acme Robotics", verification: { status: "valid" }, sources: [{ uri: "https://acmerobotics.io/team" }] } });
    }],
    ["https://api.apollo.io/api/v1/people/match", (u, init) => {
      ok("apollo: POST with the key in a header", init?.method === "POST" && (init.headers as Record<string, string>)["x-api-key"] === "k");
      ok("apollo: asks for personal addresses", u.searchParams.get("reveal_personal_emails") === "true");
      return json({ person: { name: "Ada Quill", title: "Chief Technology Officer", email: "email_not_unlocked@domain.com", personal_emails: ["a.d.a.quill@gmail.com"], linkedin_url: "http://www.linkedin.com/in/ada-quill", organization: { name: "Acme Robotics" }, contact: { phone_numbers: [{ sanitized_number: "+14105550100", type: "mobile" }] } } });
    }],
    ["https://api.peopledatalabs.com/v5/person/enrich", (u) => {
      ok("pdl: asked by name and company", u.searchParams.get("name") === "Ada Quill" && u.searchParams.get("company") === "acmerobotics.io");
      return json({ status: 200, likelihood: 8, data: { full_name: "ada quill", work_email: "ada@acmerobotics.io", personal_emails: ["ada.quill@gmail.com"], recommended_personal_email: "ada.quill@gmail.com", mobile_phone: "+1 410-555-0100", phone_numbers: ["+14105550100"], job_title: "cto", job_company_name: "acme robotics", linkedin_url: "linkedin.com/in/ada-quill" } });
    }],
    ["https://api.firecrawl.dev/v2/search", () => json({ success: false, code: "insufficient_credits" }, 402)],
    ["https://api.search.brave.com/res/v1/web/search", () => json({ web: { results: [
      { url: "https://adaquill.dev/about", title: "About Ada Quill", description: "Robotics engineer. Write to ada [at] adaquill [dot] dev" },
      { url: "https://rocketreach.co/ada-quill", title: "Ada Quill email", description: "a***@gmail.com wrong.person@gmail.com" },
      { url: "https://www.linkedin.com/in/ada-quill?trk=x", title: "Ada Quill - CTO - Acme Robotics | LinkedIn", description: "" },
    ] } })],
    ["https://adaquill.dev/about", () => html(`<h1>Ada Quill</h1><p>Personal: <a href="mailto:ada.quill@gmail.com">mail me</a></p>`)],
  ];
  const all = net([MX_GOOGLE, ...github, ...site, ...paid],
    { HUNTER_API_KEY: "k", APOLLO_API_KEY: "k", PDL_API_KEY: "k", FIRECRAWL_API_KEY: "k", BRAVE_API_KEY: "k" });
  const r2 = await findPerson({ name: "Ada Quill", company: "acmerobotics.io" }, all);

  eq("waterfall: one row per mailbox, personal first, no guesses once a real work address exists",
    r2.emails.map((e) => [e.value, e.kind, e.basis]),
    [["ada.quill@gmail.com", "personal", "found"], ["ada@acmerobotics.io", "work", "found"], ["ada@adaquill.dev", "work", "found"]]);
  ok("waterfall: an address written as 'ada [at] adaquill [dot] dev' beside her name is read",
    r2.emails[2]?.evidence[0]?.note === "name appears next to the address");
  const gmail = r2.emails[0];
  eq("waterfall: the gmail is backed by four independent sources",
    Array.from(new Set(gmail.evidence.map((e) => e.source))).sort(), ["apollo", "github", "pdl", "web"]);
  eq("waterfall: confidence caps at 99", gmail.confidence, 99);
  eq("waterfall: hunter's verification carries through",
    r2.emails.find((e) => e.value === "ada@acmerobotics.io")?.status, "valid");
  ok("waterfall: apollo's locked-address placeholder is dropped", !JSON.stringify(r2.emails).includes("email_not_unlocked"));
  ok("waterfall: contact-seller pages are never used as a source", !JSON.stringify(r2).includes("wrong.person") && !all.calls.some((u) => u.includes("rocketreach")));
  eq("waterfall: same phone from two providers is one row", r2.phones.map((p) => [p.value, p.evidence.length]), [["+14105550100", 2]]);
  eq("waterfall: a provider's profile beats GitHub's", [r2.profile.title, r2.profile.company], ["CTO", "Acme Robotics"]);
  ok("waterfall: linkedin link kept", (r2.profile.linkedin ?? "").includes("linkedin.com/in/ada-quill"));
  // github-org is "empty" here: this fixture serves no commit search. It has its own block below.
  eq("waterfall: every source answered", r2.sources.map((s) => s.state), ["ok", "empty", "ok", "ok", "ok", "ok", "ok"]);
  ok("waterfall: firecrawl ran dry, brave took over", all.calls.some((u) => u.includes("firecrawl")) && all.calls.some((u) => u.includes("brave")));

  // LinkedIn link only: providers name the person, then the open sources search by that name
  const linkOnly = net([MX_GOOGLE, ...github, paid[2]], { PDL_API_KEY: "k" });
  linkOnly.fetch = ((orig) => (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("peopledatalabs")) {
      linkOnly.calls.push(url);
      return json({ status: 200, likelihood: 9, data: { full_name: "ada quill", personal_emails: [true], mobile_phone: true } });
    }
    return orig(input as RequestInfo, init);
  }) as typeof fetch)(linkOnly.fetch);
  const r3 = await findPerson({ linkedin: "https://www.linkedin.com/in/ada-quill" }, linkOnly);
  eq("link only: name learned from the provider", r3.query.name, "ada quill");
  eq("link only: github then searched by that name", r3.emails.map((e) => e.value), ["ada.quill@gmail.com"]);
  ok("link only: free-plan yes/no answers are explained, not shown as data",
    r3.sources.find((s) => s.id === "pdl")?.detail?.includes("yes/no") === true);

  // a failing provider never sinks the lookup
  const flaky = net([MX_GOOGLE, ...github, ["https://api.hunter.io", () => json({ errors: [{ details: "bad key" }] }, 401)]], { HUNTER_API_KEY: "k" });
  const r4 = await findPerson({ name: "Ada Quill", company: "acmerobotics.io" }, flaky);
  eq("failure: hunter error is reported", r4.sources.find((s) => s.id === "hunter"), { id: "hunter", label: "Hunter", state: "error", detail: "Hunter rejected the API key.", found: 0, ms: r4.sources.find((s) => s.id === "hunter")!.ms });
  eq("failure: the rest still answers", r4.emails[0]?.value, "ada.quill@gmail.com");

  // hunter has no address for the person: it hands back the company format instead
  const formatOnly = net([MX_GOOGLE,
    ["https://api.hunter.io/v2/email-finder", () => json({ data: { email: null, domain: "acmerobotics.io" } })],
    ["https://api.hunter.io/v2/domain-search", () => json({ data: { domain: "acmerobotics.io", pattern: "{first}", emails: [{ value: "bob@acmerobotics.io", first_name: "Bob", last_name: "Stone", position: "CEO", confidence: 94, sources: [{ uri: "https://acmerobotics.io/team" }] }] } })],
  ], { HUNTER_API_KEY: "k" });
  const r5 = await findPerson({ name: "Ada Quill", company: "Acme Robotics" }, formatOnly);
  eq("format: domain adopted from the provider", r5.query.domain, "acmerobotics.io");
  eq("format: one guess from the reported format", r5.emails.map((e) => [e.value, e.basis, e.confidence]), [["ada@acmerobotics.io", "guess", 75]]);

  // ---------- GitHub commits: a company's own repositories ----------
  const orgNet = net([
    MX_GOOGLE,
    [/\/search\/users\?q=.*type%3Aorg/, () => json({ items: [{ login: "acmerobotics" }] })],
    ["https://api.github.com/search/commits", () => json({ items: [
      { html_url: "https://github.com/acmerobotics/arm/commit/a", commit: { author: { name: "Bob Stone", email: "bstone@acmerobotics.io" } } },
      { html_url: "https://github.com/acmerobotics/arm/commit/b", commit: { author: { name: "Cy Vega", email: "cvega@acmerobotics.io" } } },
      { html_url: "https://github.com/acmerobotics/arm/commit/c", commit: { author: { name: "GitHub Actions", email: "actions@github.com" } } },
      { html_url: "https://github.com/acmerobotics/arm/commit/d", commit: { author: { name: "Ada Quill", email: "ada.quill@gmail.com" } } },
      { html_url: "https://github.com/acmerobotics/arm/commit/e", commit: { author: { name: "Outside Helper", email: "helper@elsewhere.io" } } },
    ] })],
    ["https://api.github.com/search/users", () => json({ total_count: 0, items: [] })],
  ]);

  const org = await findPerson({ name: "Ada Quill", company: "acmerobotics.io" }, orgNet);
  eq("commits: the company's format is cracked from its own commit history",
    org.pattern, { pattern: "{f}{last}", basis: "named", votes: 2 });
  eq("commits: a commit she signed becomes her address, with the commit as the receipt",
    org.emails.filter((e) => e.basis === "found").map((e) => [e.value, e.evidence[0].label, e.evidence[0].note]),
    [["ada.quill@gmail.com", "Commit in acmerobotics", "signed \"Ada Quill\" in acmerobotics's code"]]);
  eq("commits: and her work address follows the cracked format",
    org.emails.filter((e) => e.basis === "guess").map((e) => [e.value, e.confidence]), [["aquill@acmerobotics.io", 65]]);
  ok("commits: build robots are not people", !JSON.stringify(org).includes("actions@github.com"));
  ok("commits: an outside contributor's own domain is not treated as the company's", !JSON.stringify(org).includes("helper@elsewhere.io"));

  const orgDomain = await searchDomain("acmerobotics.io", orgNet);
  eq("commits: company search uses it too",
    orgDomain.emails.map((e) => e.value), ["bstone@acmerobotics.io", "cvega@acmerobotics.io"]);
  eq("commits: with the people named", orgDomain.emails.map((e) => e.name), ["Bob Stone", "Cy Vega"]);

  // A university keeps its addresses in a lab's organisation, well down the
  // search results, so a token buys a wider scan.
  const manyOrgs = (env: Record<string, string>) => {
    const n = net([
      MX_GOOGLE,
      [/\/search\/users\?q=.*type%3Aorg/, () => json({ items: [{ login: "uni-coursera" }, { login: "uni-dvrk" }, { login: "uni-lab" }] })],
      [/\/search\/commits\?q=.*org%3Auni-lab/, () => json({ items: [
        { html_url: "https://github.com/uni-lab/x/commit/a", commit: { author: { name: "Bob Stone", email: "bstone@acmerobotics.io" } } },
        { html_url: "https://github.com/uni-lab/x/commit/b", commit: { author: { name: "Cy Vega", email: "cvega3@acmerobotics.io" } } },
      ] })],
      ["https://api.github.com/search/commits", () => json({ items: [] })],
      ["https://api.github.com/search/users", () => json({ total_count: 0, items: [] })],
    ], env);
    return n;
  };
  const withToken = manyOrgs({ GITHUB_TOKEN: "t" });
  const deep = await searchDomain("acmerobotics.io", withToken);
  eq("commits: a token scans several organisations and reaches the third",
    deep.emails.map((e) => e.value), ["bstone@acmerobotics.io", "cvega3@acmerobotics.io"]);
  eq("commits: and cracks the format through the collision number",
    deep.pattern, { pattern: "{f}{last}", basis: "named", votes: 2 });

  const noToken = manyOrgs({});
  const shallow = await searchDomain("acmerobotics.io", noToken);
  eq("commits: without a token only the first organisation is scanned, to stay inside the free limit",
    [shallow.emails.length, noToken.calls.filter((u) => u.includes("/search/commits")).length], [0, 2]);

  const noOrg = await findPerson({ name: "Ada Quill", company: "acmerobotics.io" },
    net([MX_GOOGLE, [/\/search\/users\?q=.*type%3Aorg/, () => json({ items: [] })]]));
  eq("commits: no matching organisation is simply empty",
    noOrg.sources.find((s) => s.id === "github-org")?.state, "empty");

  // ---------- company search ----------
  const d1 = await searchDomain("https://www.acmerobotics.io/about", net([MX_GOOGLE, ...site]));
  eq("company: people first, shared inbox last", d1.emails.map((e) => [e.value, e.kind]),
    [["bob.stone@acmerobotics.io", "work"], ["cy.vega@acmerobotics.io", "work"], ["hello@acmerobotics.io", "role"]]);
  eq("company: format", d1.pattern?.pattern, "{first}.{last}");
  eq("company: mail host", d1.mx?.provider, "google");
  const d2 = await searchDomain("Acme Robotics", formatOnly);
  eq("company: name resolved through hunter, people named", [d2.domain, d2.domainGuessed, d2.emails[0]?.name, d2.emails[0]?.position], ["acmerobotics.io", true, "Bob Stone", "CEO"]);
  threw = "";
  try { await searchDomain("gmail.com", net([])); } catch (e) { threw = (e as Error).message; }
  ok("company: gmail.com is refused as a company", threw.includes("public mailbox provider"));
  threw = "";
  try { await searchDomain("Acme Robotics", net([])); } catch (e) { threw = (e as Error).message; }
  ok("company: a bare name with no way to resolve it asks for the domain", threw.includes("Type the domain"));

  // ---------- verify ----------
  eq("verify: bad format", (await verifyEmail("not-an-email", net([]))).verdict, "invalid");
  eq("verify: dead domain", (await verifyEmail("ada@acmerobotics.io", net([MX_NONE]))).verdict, "invalid");
  const v1 = await verifyEmail("Ada@AcmeRobotics.io", net([MX_GOOGLE]));
  eq("verify: live domain, no verifier key", [v1.email, v1.verdict, v1.checks.map((c) => c.pass)], ["ada@acmerobotics.io", "unchecked", [true, true, null]]);
  const hv = (status: string, http = 200): Ctx => net([MX_GOOGLE, ["https://api.hunter.io/v2/email-verifier", () => json({ data: { status, score: 88 } }, http)]], { HUNTER_API_KEY: "k" });
  eq("verify: hunter valid", (await verifyEmail("ada@acmerobotics.io", hv("valid"))).verdict, "valid");
  eq("verify: hunter invalid", (await verifyEmail("ada@acmerobotics.io", hv("invalid"))).verdict, "invalid");
  eq("verify: accept-all is risky", (await verifyEmail("ada@acmerobotics.io", hv("accept_all"))).verdict, "risky");
  eq("verify: still running", (await verifyEmail("ada@acmerobotics.io", hv("", 202))).checks[2].detail, "Hunter is still checking. Run it again in a few seconds.");
  eq("verify: throwaway", (await verifyEmail("x@mailinator.com", net([MX_GOOGLE]))).verdict, "risky");
  ok("verify: dns down is 'unchecked', never 'invalid'", (await verifyEmail("ada@acmerobotics.io", net([]))).verdict === "unchecked");

  // ---------- catalog ----------
  eq("catalog: free sources on, paid ones wait for a key",
    sourceCatalog({ BRAVE_API_KEY: "k" }).map((s) => [s.id, s.enabled]),
    [["github", true], ["github-org", true], ["site", true], ["web", true], ["hunter", false], ["apollo", false], ["pdl", false]]);
  ok("catalog: never contains a key value", !JSON.stringify(sourceCatalog({ HUNTER_API_KEY: "secret-123" })).includes("secret-123"));

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
