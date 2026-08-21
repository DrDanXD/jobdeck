"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase-browser";

const BLANK = {
  firm: "", role_title: "", grad_band: "Dec 2026 - Jul 2027",
  closes_on: "", campus_event_on: "", source_url: "", excludes_f1: false,
};

export default function AddWindow() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const router = useRouter();

  async function save() {
    if (!f.firm.trim() || !f.role_title.trim()) {
      setErr("Firm and role are both required.");
      return;
    }
    setBusy(true); setErr("");
    const sb = supabaseBrowser();
    const normalized = f.firm.trim().toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+(INC|LLC|CORP|LP|LTD)$/, "").trim();

    let { data: emp } = await sb.from("employers").select("id").eq("name_normalized", normalized).maybeSingle();
    if (!emp) {
      const ins = await sb.from("employers")
        .insert({ name: f.firm.trim(), name_normalized: normalized, is_target: true })
        .select("id").single();
      if (ins.error) { setErr(ins.error.message); setBusy(false); return; }
      emp = ins.data;
    }

    const { error } = await sb.from("firm_windows").insert({
      employer_id: emp!.id,
      role_title: f.role_title.trim(),
      grad_band: f.grad_band || null,
      closes_on: f.closes_on || null,
      campus_event_on: f.campus_event_on || null,
      source_url: f.source_url || null,
      excludes_f1: f.excludes_f1,
      last_verified: new Date().toISOString().slice(0, 10),
    });

    setBusy(false);
    if (error) { setErr(error.message); return; }
    setF(BLANK); setOpen(false); router.refresh();
  }

  const input = "w-full rounded-[10px] border border-rule bg-slate px-3 py-3 text-[16px] outline-none placeholder:text-haze";

  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="w-full rounded-[12px] border border-dashed py-4 text-[14px]"
        style={{ borderColor: "var(--rule)", color: "var(--indigo)" }}>
        + Add a window
      </button>
    );
  }

  return (
    <div className="card space-y-3 p-5">
      <p className="eyebrow">New window</p>
      <input className={input} placeholder="Firm, e.g. L.E.K. Consulting"
        value={f.firm} onChange={(e) => setF({ ...f, firm: e.target.value })} />
      <input className={input} placeholder="Role, e.g. Associate — Life Sciences"
        value={f.role_title} onChange={(e) => setF({ ...f, role_title: e.target.value })} />
      <input className={input} placeholder="Graduation band"
        value={f.grad_band} onChange={(e) => setF({ ...f, grad_band: e.target.value })} />

      <label className="eyebrow block">Closes on</label>
      <input type="date" className={input} value={f.closes_on}
        onChange={(e) => setF({ ...f, closes_on: e.target.value })} />

      <label className="eyebrow block">Campus event</label>
      <input type="date" className={input} value={f.campus_event_on}
        onChange={(e) => setF({ ...f, campus_event_on: e.target.value })} />

      <input className={input} placeholder="Source URL"
        value={f.source_url} onChange={(e) => setF({ ...f, source_url: e.target.value })} />

      <label className="flex items-center gap-3 py-1 text-[14px]">
        <input type="checkbox" checked={f.excludes_f1}
          onChange={(e) => setF({ ...f, excludes_f1: e.target.checked })}
          className="h-5 w-5 accent-[#F26D5B]" />
        Posting excludes F-1 / J-1 candidates
      </label>

      {err && <p className="text-[13px]" style={{ color: "var(--ember)" }}>{err}</p>}

      <div className="flex gap-3 pt-1">
        <button onClick={save} disabled={busy}
          className="flex-1 rounded-[10px] py-3 text-[15px] font-medium disabled:opacity-50"
          style={{ background: "var(--indigo)", color: "#fff" }}>
          {busy ? "Saving" : "Save window"}
        </button>
        <button onClick={() => { setOpen(false); setErr(""); }}
          className="rounded-[10px] border border-rule px-5 text-[15px]" style={{ color: "var(--haze)" }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
