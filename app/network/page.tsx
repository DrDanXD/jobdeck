import Link from "next/link";
import { supabaseServer } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  professional: "People in industry",
  alumni: "Alumni",
  faculty: "Faculty",
  career_services: "Career services",
  club: "Clubs",
  student: "Students",
  admissions: "Admissions",
  organization: "Organisations",
};

export default async function Network() {
  const supabase = await supabaseServer();

  const base = "id, name, organization, role_title, category, warmth, status, purpose";
  const list = (columns: string) => supabase
    .from("contacts")
    .select(columns)
    .order("category", { ascending: true })
    .order("name", { ascending: true });

  // email and phone arrive with supabase/hunter.sql; before that, read without them
  let { data: contacts } = await list(`${base}, email, phone`);
  if (!contacts) ({ data: contacts } = await list(base));

  const { data: targets } = await supabase
    .from("employers").select("name").eq("is_target", true);

  const targetNames = new Set((targets ?? []).map((t: any) => t.name.toLowerCase()));
  const all = (contacts ?? []) as any[];
  const findHref = (c: any) =>
    `/hunter?name=${encodeURIComponent(c.name)}&company=${encodeURIComponent(c.organization ?? "")}&contact=${c.id}`;
  const atTargets = all.filter((c) =>
    c.organization && targetNames.has(String(c.organization).toLowerCase().trim())
  );

  const grouped = all.reduce((acc: Record<string, any[]>, c: any) => {
    (acc[c.category] ??= []).push(c);
    return acc;
  }, {} as Record<string, any[]>);

  return (
    <div className="space-y-5">
      <header>
        <p className="eyebrow">Network</p>
        <h1 className="title mt-1 text-[24px]">{all.length} contacts</h1>
      </header>

      <section className="card p-5">
        <p className="eyebrow">People at your targets</p>
        {atTargets.length === 0 ? (
          <>
            <p className="data mt-3 text-[40px] leading-none" style={{ color: "var(--ember)" }}>0</p>
            <p className="mt-3 text-[14px] leading-relaxed" style={{ color: "var(--haze)" }}>
              Nobody in your list currently works at a firm you are targeting. Advisors,
              alumni and club officers help you prepare; they do not decide. This is the
              gap that moves outcomes most.
            </p>
          </>
        ) : (
          <ul className="mt-3 space-y-2">
            {atTargets.map((c) => (
              <li key={c.id} className="flex items-baseline justify-between gap-3">
                <span className="text-[15px]">{c.name}</span>
                <span className="data text-[12px]" style={{ color: "var(--jade)" }}>{c.organization}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {Object.entries(grouped).map(([cat, list]) => (
        <section key={cat}>
          <p className="eyebrow mb-2">{LABELS[cat] ?? cat} · {list.length}</p>
          <div className="card divide-y divide-rule">
            {list.map((c) => (
              <div key={c.id} className="flex items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px]">{c.name}</p>
                  <p className="truncate text-[13px]" style={{ color: "var(--haze)" }}>
                    {[c.role_title, c.organization].filter(Boolean).join(" · ")}
                  </p>
                  {c.email ? (
                    <a href={`mailto:${c.email}`} className="data mt-1 block truncate text-[12px]" style={{ color: "var(--jade)" }}>
                      {c.email}
                    </a>
                  ) : (
                    <Link href={findHref(c)} className="mt-1 inline-block text-[12px]" style={{ color: "var(--indigo)" }}>
                      Find email →
                    </Link>
                  )}
                  {c.phone && (
                    <a href={`tel:${String(c.phone).replace(/[^\d+]/g, "")}`} className="data mt-0.5 block truncate text-[12px]" style={{ color: "var(--haze)" }}>
                      {c.phone}
                    </a>
                  )}
                </div>
                <span className="data shrink-0 text-[10px]"
                  style={{ color: c.warmth === "strong" ? "var(--jade)" : c.warmth === "warm" ? "var(--bone)" : "var(--haze)" }}>
                  {String(c.warmth ?? "").toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}

      {all.length === 0 && (
        <div className="card p-6">
          <p className="text-[15px]">No contacts loaded.</p>
          <p className="mt-2 text-[14px]" style={{ color: "var(--haze)" }}>
            Run <span className="data">seed_contacts.sql</span> in Supabase to import your sheet.
          </p>
        </div>
      )}
    </div>
  );
}
