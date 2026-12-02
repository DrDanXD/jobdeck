"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { applyPattern } from "@/lib/hunter/patterns";
import { mailHostName, parseName } from "@/lib/hunter/text";
import type { CatalogEntry } from "@/lib/hunter/engine"; // type only: the engine never ships to the browser
import type { DomainResult, FindResult, PatternInfo, VerifyResult } from "@/lib/hunter/types";
import { CopyButton, EmailRow, PhoneRow, Receipts, SourceStrip, VerdictCard, post } from "./HunterResults";

type Mode = "person" | "domain" | "verify";

export interface RecentLookup { id: number; mode: string; query: Record<string, string>; best_email: string | null; created_at: string }

interface Props {
  sources: CatalogEntry[];
  recent: RecentLookup[];
  initial: { name: string; company: string; contactId: string };
}

const MODES: { id: Mode; label: string }[] = [
  { id: "person", label: "Person" },
  { id: "domain", label: "Company" },
  { id: "verify", label: "Verify" },
];

const input = "w-full rounded-[10px] border border-rule bg-slate px-3 py-3 text-[16px] outline-none placeholder:text-haze";
const primary = "w-full rounded-[10px] py-3 text-[15px] font-medium disabled:opacity-50";

function when(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function patternBasis(p: PatternInfo): string {
  if (p.basis === "provider") return "reported by a data provider";
  if (p.basis === "named") return `matches ${p.votes} known ${p.votes === 1 ? "person" : "people"} here`;
  return `read from ${p.votes} public addresses here`;
}

export default function HunterPanel({ sources, recent, initial }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("person");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // person
  const [name, setName] = useState(initial.name);
  const [company, setCompany] = useState(initial.company);
  const [linkedin, setLinkedin] = useState("");
  const [github, setGithub] = useState("");
  const [more, setMore] = useState(false);
  const [person, setPerson] = useState<FindResult | null>(null);
  // the Network row this lookup fills in; set once a new contact is created too
  const [contactId, setContactId] = useState<number | null>(initial.contactId ? Number(initial.contactId) : null);

  // company
  const [domainText, setDomainText] = useState("");
  const [domain, setDomain] = useState<DomainResult | null>(null);
  const [buildName, setBuildName] = useState("");

  // verify
  const [emailText, setEmailText] = useState("");
  const [verdict, setVerdict] = useState<VerifyResult | null>(null);

  async function run<T>(path: string, payload: unknown, done: (r: T) => void) {
    setBusy(true); setError("");
    try { done(await post<T>(path, payload)); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  function findPerson(fresh = false, over?: { name: string; company: string; linkedin: string; github: string }) {
    const q = over ?? { name, company, linkedin, github };
    if (!q.name.trim() && !q.linkedin.trim() && !q.github.trim()) {
      setError("Type a name, or paste a LinkedIn or GitHub link.");
      return;
    }
    setPerson(null);
    run<FindResult>("/api/hunter/find", { ...q, fresh }, setPerson);
  }

  function findDomain(fresh = false, over?: string) {
    const d = over ?? domainText;
    if (!d.trim()) { setError("Type a company or its web domain."); return; }
    setDomain(null);
    run<DomainResult>("/api/hunter/domain", { domain: d, fresh }, setDomain);
  }

  function verify() {
    if (!emailText.trim()) { setError("Type an email address."); return; }
    setVerdict(null);
    run<VerifyResult>("/api/hunter/verify", { email: emailText }, setVerdict);
  }

  // Arriving from Network with a name already filled in: run it straight away.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !initial.name) return;
    started.current = true;
    findPerson(false, { name: initial.name, company: initial.company, linkedin: "", github: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function replay(r: RecentLookup) {
    setError("");
    if (r.mode === "domain") {
      const d = r.query.domain ?? "";
      setMode("domain"); setDomainText(d); findDomain(false, d);
      return;
    }
    const q = { name: r.query.name ?? "", company: r.query.company ?? "", linkedin: r.query.linkedin ?? "", github: r.query.github ?? "" };
    setMode("person"); setName(q.name); setCompany(q.company); setLinkedin(q.linkedin); setGithub(q.github);
    setMore(Boolean(q.linkedin || q.github)); setContactId(null);
    findPerson(false, q);
  }

  async function saveToNetwork(field: "email" | "phone", value: string, source: string): Promise<string | null> {
    if (!person) return "Nothing to save yet.";
    const sb = supabaseBrowser();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return "Your session ended. Sign in again.";

    const patch = field === "email" ? { email: value, email_source: source || null } : { phone: value };
    let problem: { code?: string; message: string } | null = null;

    if (contactId) {
      const { error: e } = await sb.from("contacts").update(patch).eq("id", contactId);
      problem = e;
    } else {
      const { data, error: e } = await sb.from("contacts").insert({
        owner_id: user.id,
        name: person.query.name ?? person.profile.name ?? value,
        organization: person.profile.company ?? person.query.company ?? person.query.domain,
        role_title: person.profile.title ?? null,
        category: "professional",
        warmth: "cold",
        status: "Found",
        linkedin_url: person.profile.linkedin ?? null,
        ...patch,
      }).select("id").single();
      problem = e;
      if (data) setContactId(data.id);
    }

    if (problem) {
      const missingColumn = problem.code === "PGRST204" || problem.code === "42703";
      return missingColumn ? "Run supabase/hunter.sql once in Supabase, then save again." : problem.message;
    }
    router.refresh();
    return null;
  }

  const personal = person?.emails.filter((e) => e.basis === "found" && e.kind === "personal") ?? [];
  const work = person?.emails.filter((e) => e.basis === "found" && e.kind !== "personal") ?? [];
  const guesses = person?.emails.filter((e) => e.basis === "guess") ?? [];
  const built = domain?.pattern && buildName.trim()
    ? (() => {
        const n = parseName(buildName);
        const local = n ? applyPattern(domain.pattern.pattern, n) : null;
        return local ? `${local}@${domain.domain}` : null;
      })()
    : null;

  const showIdle = (mode === "person" && !person) || (mode === "domain" && !domain) || (mode === "verify" && !verdict);

  return (
    <div className="space-y-5">
      <div className="card flex p-1" role="tablist" aria-label="What to look up">
        {MODES.map((m) => (
          <button key={m.id} role="tab" aria-selected={mode === m.id}
            onClick={() => { setMode(m.id); setError(""); }}
            className="flex-1 rounded-[12px] py-2.5 text-[14px]"
            style={{
              background: mode === m.id ? "var(--ink)" : "transparent",
              color: mode === m.id ? "var(--bone)" : "var(--haze)",
            }}>
            {m.label}
          </button>
        ))}
      </div>

      {/* ---------- forms ---------- */}
      {mode === "person" && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); findPerson(); }}>
          <input className={input} aria-label="Full name" placeholder="Full name" autoComplete="off"
            value={name} onChange={(e) => setName(e.target.value)} />
          <input className={input} aria-label="Company or domain" placeholder="Company or domain (mckinsey.com)"
            autoComplete="off" autoCapitalize="none" value={company} onChange={(e) => setCompany(e.target.value)} />
          {more ? (
            <>
              <input className={input} aria-label="LinkedIn profile URL" placeholder="LinkedIn profile URL" inputMode="url"
                autoComplete="off" autoCapitalize="none" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} />
              <input className={input} aria-label="GitHub username" placeholder="GitHub username"
                autoComplete="off" autoCapitalize="none" value={github} onChange={(e) => setGithub(e.target.value)} />
            </>
          ) : (
            <button type="button" onClick={() => setMore(true)} className="text-[13px]" style={{ color: "var(--indigo)" }}>
              + LinkedIn or GitHub link
            </button>
          )}
          <button type="submit" disabled={busy} className={primary} style={{ background: "var(--indigo)", color: "#fff" }}>
            {busy ? "Hunting" : "Find"}
          </button>
        </form>
      )}

      {mode === "domain" && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); findDomain(); }}>
          <input className={input} aria-label="Company or domain" placeholder="Company or domain (stripe.com)"
            autoComplete="off" autoCapitalize="none" value={domainText} onChange={(e) => setDomainText(e.target.value)} />
          <button type="submit" disabled={busy} className={primary} style={{ background: "var(--indigo)", color: "#fff" }}>
            {busy ? "Searching" : "Search company"}
          </button>
        </form>
      )}

      {mode === "verify" && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); verify(); }}>
          <input className={input} aria-label="Email address" placeholder="name@company.com" type="email" inputMode="email"
            autoComplete="off" autoCapitalize="none" value={emailText} onChange={(e) => setEmailText(e.target.value)} />
          <button type="submit" disabled={busy} className={primary} style={{ background: "var(--indigo)", color: "#fff" }}>
            {busy ? "Checking" : "Verify"}
          </button>
        </form>
      )}

      {error && <p className="text-[13px]" style={{ color: "var(--ember)" }}>{error}</p>}
      {busy && mode !== "verify" && (
        <p className="text-[13px]" style={{ color: "var(--haze)" }}>
          Asking every connected source at once. This can take up to half a minute.
        </p>
      )}

      {/* ---------- person result ---------- */}
      {mode === "person" && person && (
        <div className="space-y-5">
          <section className="card p-5">
            <p className="eyebrow">Result</p>
            <h2 className="title mt-1 text-[20px]">{person.query.name ?? person.profile.name ?? "Unknown name"}</h2>
            {(person.profile.title || person.profile.company || person.query.company || person.query.domain) && (
              <p className="mt-1 text-[14px]" style={{ color: "var(--haze)" }}>
                {[person.profile.title, person.profile.company ?? person.query.company ?? person.query.domain, person.profile.location]
                  .filter(Boolean).join(" · ")}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
              {person.profile.linkedin && <a href={person.profile.linkedin} target="_blank" rel="noopener noreferrer" style={{ color: "var(--indigo)" }}>LinkedIn ↗</a>}
              {person.profile.github && <a href={person.profile.github} target="_blank" rel="noopener noreferrer" style={{ color: "var(--indigo)" }}>GitHub ↗</a>}
              {person.profile.website && <a href={person.profile.website} target="_blank" rel="noopener noreferrer" style={{ color: "var(--indigo)" }}>Website ↗</a>}
            </div>
            {person.notes.map((n) => (
              <p key={n} className="mt-3 text-[13px] leading-relaxed" style={{ color: "var(--haze)" }}>{n}</p>
            ))}
            {person.cached && (
              <p className="mt-3 text-[12px]" style={{ color: "var(--haze)" }}>
                Saved result from {when(person.ranAt)}.{" "}
                <button onClick={() => findPerson(true)} style={{ color: "var(--indigo)" }}>Run it again</button>
              </p>
            )}
          </section>

          {personal.length > 0 && (
            <section>
              <p className="eyebrow mb-2">Personal · {personal.length}</p>
              <div className="card divide-y divide-rule">
                {personal.map((h) => <EmailRow key={h.value} hit={h} onSave={(v, s) => saveToNetwork("email", v, s)} />)}
              </div>
            </section>
          )}

          {work.length > 0 && (
            <section>
              <p className="eyebrow mb-2">Work · {work.length}</p>
              <div className="card divide-y divide-rule">
                {work.map((h) => <EmailRow key={h.value} hit={h} onSave={(v, s) => saveToNetwork("email", v, s)} />)}
              </div>
            </section>
          )}

          {person.phones.length > 0 && (
            <section>
              <p className="eyebrow mb-2">Phone · {person.phones.length}</p>
              <div className="card divide-y divide-rule">
                {person.phones.map((p) => <PhoneRow key={p.value} {...p} onSave={(v) => saveToNetwork("phone", v, "")} />)}
              </div>
            </section>
          )}

          {guesses.length > 0 && (
            <section>
              <p className="eyebrow mb-2">Work address, best guess</p>
              <div className="card divide-y divide-rule">
                {guesses.map((h) => <EmailRow key={h.value} hit={h} onSave={(v, s) => saveToNetwork("email", v, s)} />)}
              </div>
              <p className="mt-2 text-[12px] leading-relaxed" style={{ color: "var(--haze)" }}>
                Nobody published these. They are built from the company's address format. Verify before you send.
              </p>
            </section>
          )}

          {person.emails.length === 0 && person.phones.length === 0 && (
            <div className="card p-5">
              <p className="text-[15px]">No published address found yet.</p>
              <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--haze)" }}>
                Three ways to widen the net: add the company's domain, paste the LinkedIn or GitHub link,
                or connect one more source below.
              </p>
            </div>
          )}

          <SourceStrip sources={person.sources} />
        </div>
      )}

      {/* ---------- company result ---------- */}
      {mode === "domain" && domain && (
        <div className="space-y-5">
          <section className="card p-5">
            <p className="eyebrow">Company</p>
            <h2 className="data mt-1 text-[20px]">{domain.domain}</h2>
            <p className="mt-2 text-[14px]" style={{ color: "var(--haze)" }}>
              {domain.mx === null ? "Mail server could not be checked right now."
                : domain.mx.hasMx ? `Receives mail${mailHostName(domain.mx.provider) ? ` through ${mailHostName(domain.mx.provider)}` : ""}.`
                : "Has no mail server."}
            </p>
            {domain.notes.map((n) => (
              <p key={n} className="mt-2 text-[13px] leading-relaxed" style={{ color: "var(--haze)" }}>{n}</p>
            ))}

            <div className="mt-4 border-t border-rule pt-4">
              <p className="eyebrow">Address format</p>
              {domain.pattern ? (
                <>
                  <p className="data mt-2 text-[16px]" style={{ color: "var(--jade)" }}>{domain.pattern.pattern}@{domain.domain}</p>
                  <p className="mt-1 text-[12px]" style={{ color: "var(--haze)" }}>{patternBasis(domain.pattern)}</p>
                  <input className={`${input} mt-3`} aria-label="Name to build an address for" placeholder="Type a name to build their address"
                    autoComplete="off" value={buildName} onChange={(e) => setBuildName(e.target.value)} />
                  {built && (
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <span className="break-all text-[15px]" style={{ color: "var(--haze)" }}>{built}</span>
                      <span className="shrink-0 text-[13px]"><CopyButton value={built} /></span>
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--haze)" }}>
                  Not enough public addresses to read the format yet.
                </p>
              )}
            </div>

            {domain.cached && (
              <p className="mt-3 text-[12px]" style={{ color: "var(--haze)" }}>
                Saved result from {when(domain.ranAt)}.{" "}
                <button onClick={() => findDomain(true)} style={{ color: "var(--indigo)" }}>Run it again</button>
              </p>
            )}
          </section>

          {domain.emails.length > 0 && (
            <section>
              <p className="eyebrow mb-2">Published addresses · {domain.emails.length}</p>
              <div className="card divide-y divide-rule">
                {domain.emails.map((e) => (
                  <div key={e.value} className="px-5 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="data min-w-0 break-all text-[15px]">{e.value}</p>
                      <span className="shrink-0 text-[13px]"><CopyButton value={e.value} /></span>
                    </div>
                    {(e.name || e.position) && (
                      <p className="mt-1 text-[13px]" style={{ color: "var(--haze)" }}>
                        {[e.name, e.position].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    <Receipts evidence={e.evidence} />
                  </div>
                ))}
              </div>
            </section>
          )}

          <SourceStrip sources={domain.sources} />
        </div>
      )}

      {/* ---------- verify result ---------- */}
      {mode === "verify" && verdict && <VerdictCard result={verdict} />}

      {/* ---------- idle: history and coverage ---------- */}
      {showIdle && !busy && (
        <>
          {mode !== "verify" && recent.length > 0 && (
            <section>
              <p className="eyebrow mb-2">Recent</p>
              <div className="card divide-y divide-rule">
                {recent.map((r) => (
                  <button key={r.id} onClick={() => replay(r)} className="flex w-full items-start justify-between gap-3 px-5 py-3 text-left">
                    <span className="min-w-0">
                      <span className="block truncate text-[15px]">
                        {r.mode === "domain" ? r.query.domain : r.query.name || r.query.linkedin || r.query.github}
                      </span>
                      <span className="data block truncate text-[12px]" style={{ color: r.best_email ? "var(--jade)" : "var(--haze)" }}>
                        {r.best_email ?? "nothing published"}
                      </span>
                    </span>
                    <span className="data shrink-0 text-[11px]" style={{ color: "var(--haze)" }}>{when(r.created_at).toUpperCase()}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section>
            <p className="eyebrow mb-2">Sources · {sources.filter((s) => s.enabled).length} of {sources.length} on</p>
            <div className="card divide-y divide-rule">
              {sources.map((s) => (
                <div key={s.id} className="flex items-baseline justify-between gap-4 px-5 py-3 text-[13px]">
                  <span className="flex shrink-0 items-baseline gap-2">
                    <span aria-hidden className="inline-block h-[6px] w-[6px] translate-y-[-1px] rounded-full"
                      style={{ background: s.enabled ? "var(--jade)" : "var(--rule)" }} />
                    {s.label}
                  </span>
                  <span className="data min-w-0 text-right text-[11px]" style={{ color: "var(--haze)" }}>
                    {s.enabled ? (s.free ? "FREE · ON" : "ON") : `ADD ${s.keys.join(" / ")}`}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[12px] leading-relaxed" style={{ color: "var(--haze)" }}>
              Every extra source is more people you can reach. Keys go in Vercel → Environment Variables.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
