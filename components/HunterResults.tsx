"use client";
import { useState } from "react";
import type { EmailHit, Evidence, SourceReport, VerifyResult } from "@/lib/hunter/types";

// Type rule for this screen, same as the rest of the app:
// monospace = an address someone actually published or a provider returned.
// sans      = our judgement (format guesses, strength words).

export async function post<T>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.redirected || res.status === 401) throw new Error("Your session ended. Sign in again.");
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(json?.error ?? "Something broke. Try again.");
  return json as T;
}

export function strength(confidence: number): { word: string; color: string } {
  if (confidence >= 80) return { word: "Strong", color: "var(--jade)" };
  if (confidence >= 55) return { word: "Likely", color: "var(--bone)" };
  if (confidence >= 30) return { word: "Possible", color: "var(--haze)" };
  return { word: "Long shot", color: "var(--haze)" };
}

function kindLabel(hit: EmailHit): string {
  if (hit.basis === "guess") return "FORMAT GUESS";
  if (hit.kind === "role") return "SHARED INBOX";
  if (hit.kind === "work") return "WORK";
  return /@(gmail|googlemail)\.com$/.test(hit.value) ? "GMAIL" : "PERSONAL";
}

const VERDICT_COLOR: Record<VerifyResult["verdict"], string> = {
  valid: "var(--jade)", risky: "var(--bone)", invalid: "var(--ember)", unchecked: "var(--haze)",
};

export function Receipts({ evidence }: { evidence: Evidence[] }) {
  return (
    <ul className="mt-2 space-y-1">
      {evidence.map((e, i) => (
        <li key={i} className="text-[12px] leading-snug" style={{ color: "var(--haze)" }}>
          {e.url ? (
            <a href={e.url} target="_blank" rel="noopener noreferrer" className="underline decoration-rule underline-offset-2"
              style={{ color: "var(--bone)" }}>
              {e.label} ↗
            </a>
          ) : (
            <span style={{ color: "var(--bone)" }}>{e.label}</span>
          )}
          {e.note ? <span> · {e.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch { /* clipboard blocked: the address is on screen to select by hand */ }
  }
  return (
    <button onClick={copy} className="py-1" style={{ color: done ? "var(--jade)" : "var(--indigo)" }}>
      {done ? "Copied" : "Copy"}
    </button>
  );
}

type SaveFn = (value: string, source: string) => Promise<string | null>;

function SaveButton({ value, source, onSave }: { value: string; source: string; onSave: SaveFn }) {
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [err, setErr] = useState("");
  async function save() {
    setState("saving"); setErr("");
    const problem = await onSave(value, source);
    if (problem) { setErr(problem); setState("idle"); } else setState("saved");
  }
  return (
    <>
      <button onClick={save} disabled={state !== "idle"} className="py-1 disabled:opacity-70"
        style={{ color: state === "saved" ? "var(--jade)" : "var(--indigo)" }}>
        {state === "saved" ? "Saved to Network" : state === "saving" ? "Saving" : "Save"}
      </button>
      {err && <p className="basis-full text-[12px]" style={{ color: "var(--ember)" }}>{err}</p>}
    </>
  );
}

export function EmailRow({ hit, onSave }: { hit: EmailHit; onSave?: SaveFn }) {
  const [check, setCheck] = useState<VerifyResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState("");
  const s = strength(hit.confidence);
  const found = hit.basis === "found";
  const first = hit.evidence[0];
  const source = first ? [first.label, first.url].filter(Boolean).join(" ") : "";

  async function verify() {
    setChecking(true); setErr("");
    try { setCheck(await post<VerifyResult>("/api/hunter/verify", { email: hit.value })); }
    catch (e) { setErr((e as Error).message); }
    setChecking(false);
  }

  return (
    <div className="px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <p className={`min-w-0 break-all text-[15px] ${found ? "data" : ""}`}
          style={{ color: found ? "var(--bone)" : "var(--haze)" }}>
          {hit.value}
        </p>
        <span className="shrink-0 text-[12px]" style={{ color: s.color }} title={`confidence ${hit.confidence} of 100`}>
          {s.word}
        </span>
      </div>

      <p className="eyebrow mt-1.5" style={{ color: found && hit.kind === "personal" ? "var(--jade)" : undefined }}>
        {kindLabel(hit)}{hit.status === "valid" ? " · VERIFIED" : ""}
      </p>

      <Receipts evidence={hit.evidence} />

      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
        <CopyButton value={hit.value} />
        <button onClick={verify} disabled={checking} className="py-1 disabled:opacity-60" style={{ color: "var(--indigo)" }}>
          {checking ? "Checking" : check ? "Check again" : "Verify"}
        </button>
        {onSave && <SaveButton value={hit.value} source={source} onSave={onSave} />}
      </div>

      {check && (
        <p className="mt-1 text-[13px] leading-snug">
          <span className="data text-[11px]" style={{ color: VERDICT_COLOR[check.verdict] }}>
            {check.verdict.toUpperCase()}
          </span>
          <span style={{ color: "var(--haze)" }}> · {check.reason}</span>
        </p>
      )}
      {err && <p className="mt-1 text-[12px]" style={{ color: "var(--ember)" }}>{err}</p>}
    </div>
  );
}

export function PhoneRow({ value, label, confidence, evidence, onSave }: {
  value: string; label?: string; confidence: number; evidence: Evidence[]; onSave?: SaveFn;
}) {
  const s = strength(confidence);
  const first = evidence[0];
  return (
    <div className="px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <a href={`tel:${value.replace(/[^\d+]/g, "")}`} className="data text-[15px]">{value}</a>
        <span className="shrink-0 text-[12px]" style={{ color: s.color }}>{s.word}</span>
      </div>
      <p className="eyebrow mt-1.5">{(label ?? "phone").toUpperCase()}</p>
      <Receipts evidence={evidence} />
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
        <CopyButton value={value} />
        {onSave && <SaveButton value={value} source={first?.label ?? ""} onSave={onSave} />}
      </div>
    </div>
  );
}

export function VerdictCard({ result }: { result: VerifyResult }) {
  return (
    <section className="card p-5">
      <p className="data break-all text-[15px]">{result.email}</p>
      <p className="title mt-3 text-[22px]" style={{ color: VERDICT_COLOR[result.verdict] }}>
        {result.verdict === "valid" ? "Deliverable"
          : result.verdict === "invalid" ? "Will bounce"
          : result.verdict === "risky" ? "Risky"
          : "Not confirmed"}
      </p>
      <p className="mt-1 text-[14px] leading-relaxed" style={{ color: "var(--haze)" }}>{result.reason}</p>
      <ul className="mt-4 space-y-2 border-t border-rule pt-4">
        {result.checks.map((c) => (
          <li key={c.label} className="flex items-baseline gap-3 text-[13px]">
            <span className="data w-4 shrink-0 text-center"
              style={{ color: c.pass === true ? "var(--jade)" : c.pass === false ? "var(--ember)" : "var(--haze)" }}>
              {c.pass === true ? "✓" : c.pass === false ? "✕" : "–"}
            </span>
            <span className="w-24 shrink-0">{c.label}</span>
            <span className="min-w-0" style={{ color: "var(--haze)" }}>{c.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STATE_TEXT: Record<SourceReport["state"], string> = {
  ok: "", empty: "nothing found", error: "failed", locked: "not connected", skipped: "skipped",
};

/** What each source did on this lookup. Nothing is hidden: failures and locked sources show too. */
export function SourceStrip({ sources }: { sources: SourceReport[] }) {
  return (
    <section>
      <p className="eyebrow mb-2">Where I looked</p>
      <div className="card divide-y divide-rule">
        {sources.map((s) => {
          const color = s.state === "ok" ? "var(--jade)" : s.state === "error" ? "var(--ember)" : "var(--haze)";
          const summary = s.state === "ok"
            ? (s.found > 0 ? `${s.found} found` : s.detail ?? "helped")
            : [STATE_TEXT[s.state], s.detail].filter(Boolean).join(" · ");
          return (
            <div key={s.id} className="flex items-baseline justify-between gap-4 px-5 py-3 text-[13px]">
              <span className="flex shrink-0 items-baseline gap-2">
                <span aria-hidden className="inline-block h-[6px] w-[6px] translate-y-[-1px] rounded-full" style={{ background: color }} />
                {s.label}
              </span>
              <span className="min-w-0 text-right text-[12px]" style={{ color: s.state === "error" ? "var(--ember)" : "var(--haze)" }}>
                {summary}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
