"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { daysUntil, fmt } from "@/lib/dates";

const FLOW = ["applied", "screened", "first_round", "final", "closed"];
const NICE: Record<string, string> = {
  applied: "Applied", screened: "Screened", first_round: "First round",
  final: "Final", closed: "Closed",
};

export default function AppCard({ a }: { a: any }) {
  const [status, setStatus] = useState(a.status);
  const idle = a.last_activity ? -(daysUntil(a.last_activity) ?? 0) : 0;
  const stalled = status === "applied" && idle >= 7;

  async function move(dir: 1 | -1) {
    const next = FLOW[Math.min(FLOW.length - 1, Math.max(0, FLOW.indexOf(status) + dir))];
    setStatus(next);
    await supabaseBrowser().from("applications")
      .update({ status: next, last_activity: new Date().toISOString().slice(0, 10) })
      .eq("id", a.id);
  }

  return (
    <div className="card p-4" style={{ borderLeft: stalled ? "2px solid var(--ember)" : undefined }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="title truncate text-[16px]">{a.company_name}</p>
          <p className="truncate text-[13px]" style={{ color: "var(--haze)" }}>{a.role_title}</p>
        </div>
        <span className="data shrink-0 text-[10px]" style={{ color: "var(--haze)" }}>
          {NICE[status]?.toUpperCase()}
        </span>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <span className="data text-[11px]" style={{ color: stalled ? "var(--ember)" : "var(--haze)" }}>
          {fmt(a.applied_on)}{stalled ? ` · ${idle}d silent` : ""}
        </span>
        <div className="flex gap-3 text-[13px]">
          <button onClick={() => move(-1)} style={{ color: "var(--haze)" }}>←</button>
          <button onClick={() => move(1)} style={{ color: "var(--indigo)" }}>Advance →</button>
        </div>
      </div>
    </div>
  );
}
