"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase-browser";

export default function AddApplication() {
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const router = useRouter();

  async function save() {
    if (!company.trim() || !role.trim()) { setErr("Company and role are both required."); return; }
    setBusy(true); setErr("");
    const sb = supabaseBrowser();
    const { data: { user } } = await sb.auth.getUser();
    const { error } = await sb.from("applications").insert({
      owner_id: user!.id,
      company_name: company.trim(),
      role_title: role.trim(),
      status: "applied",
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setCompany(""); setRole(""); setOpen(false); router.refresh();
  }

  const input = "w-full rounded-[10px] border border-rule bg-slate px-3 py-3 text-[16px] outline-none placeholder:text-haze";

  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="w-full rounded-[12px] border border-dashed py-4 text-[14px]"
        style={{ borderColor: "var(--rule)", color: "var(--indigo)" }}>
        + Log an application
      </button>
    );
  }

  return (
    <div className="card space-y-3 p-5">
      <p className="eyebrow">New application</p>
      <input className={input} placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} />
      <input className={input} placeholder="Role" value={role} onChange={(e) => setRole(e.target.value)} />
      {err && <p className="text-[13px]" style={{ color: "var(--ember)" }}>{err}</p>}
      <div className="flex gap-3 pt-1">
        <button onClick={save} disabled={busy}
          className="flex-1 rounded-[10px] py-3 text-[15px] font-medium disabled:opacity-50"
          style={{ background: "var(--indigo)", color: "#fff" }}>
          {busy ? "Saving" : "Save"}
        </button>
        <button onClick={() => { setOpen(false); setErr(""); }}
          className="rounded-[10px] border border-rule px-5 text-[15px]" style={{ color: "var(--haze)" }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
