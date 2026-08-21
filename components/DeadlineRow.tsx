"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { daysUntil, fmt } from "@/lib/dates";

export type Window = {
  id: number;
  role_title: string;
  grad_band: string | null;
  closes_on: string | null;
  campus_event_on: string | null;
  source_url: string | null;
  excludes_f1: boolean;
  status: string;
  last_verified: string | null;
  employers: { name: string; city: string | null; state: string | null } | null;
};

export default function DeadlineRow({ w }: { w: Window }) {
  const [status, setStatus] = useState(w.status);
  const left = daysUntil(w.closes_on);
  const urgent = left !== null && left <= 14 && left >= 0 && status !== "applied";
  const stale = w.last_verified ? (daysUntil(w.last_verified) ?? 0) < -21 : true;

  async function mark(next: string) {
    setStatus(next);
    await supabaseBrowser().from("firm_windows").update({ status: next }).eq("id", w.id);
  }

  return (
    <article
      className="card relative p-5"
      style={{
        borderLeft: urgent ? "2px solid var(--ember)" : undefined,
        opacity: w.excludes_f1 ? 0.45 : 1,
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <h3
          className="title text-[17px] leading-snug"
          style={{ textDecoration: w.excludes_f1 ? "line-through" : undefined }}
        >
          {w.employers?.name ?? "Unknown firm"}
        </h3>
        {w.employers?.city && (
          <span className="eyebrow shrink-0">{w.employers.city}</span>
        )}
      </div>

      <p className="mt-1 text-[14px]" style={{ color: "var(--haze)" }}>{w.role_title}</p>
      {w.grad_band && (
        <p className="data mt-1 text-[12px]" style={{ color: "var(--haze)" }}>GRADS {w.grad_band.toUpperCase()}</p>
      )}

      <div className="mt-4 flex items-center gap-2">
        <span className="eyebrow">Closes</span>
        <span className="data text-[13px]">{fmt(w.closes_on)}</span>
        {left !== null && (
          <span className="data text-[13px]" style={{ color: urgent ? "var(--ember)" : "var(--haze)" }}>
            {left >= 0 ? `· in ${left}d` : "· passed"}
          </span>
        )}
      </div>

      {w.campus_event_on && (
        <div className="mt-1 flex items-center gap-2">
          <span className="eyebrow">Campus event</span>
          <span className="data text-[13px]">{fmt(w.campus_event_on)}</span>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {w.excludes_f1 && (
          <span className="data rounded-md border px-2 py-1 text-[10px]"
            style={{ color: "var(--ember)", borderColor: "var(--ember)" }}>
            F-1 EXCLUDED
          </span>
        )}
        {stale && !w.excludes_f1 && (
          <span className="data rounded-md border px-2 py-1 text-[10px]"
            style={{ color: "var(--haze)", borderColor: "var(--rule)" }}>
            RE-CHECK
          </span>
        )}
        <span className="data rounded-md border px-2 py-1 text-[10px]"
          style={{ color: "var(--haze)", borderColor: "var(--rule)" }}>
          {status.toUpperCase()}
        </span>
      </div>

      <div className="mt-4 flex gap-4 border-t border-rule pt-4 text-[14px]">
        {w.source_url && (
          <a href={w.source_url} target="_blank" rel="noreferrer" style={{ color: "var(--indigo)" }}>
            Open posting
          </a>
        )}
        {status !== "applied" ? (
          <button onClick={() => mark("applied")} style={{ color: "var(--jade)" }}>Mark applied</button>
        ) : (
          <button onClick={() => mark("watching")} style={{ color: "var(--haze)" }}>Undo</button>
        )}
      </div>
    </article>
  );
}
