import { supabaseServer } from "@/lib/supabase-server";
import AppCard from "@/components/AppCard";
import AddApplication from "@/components/AddApplication";

export const dynamic = "force-dynamic";

export default async function Tracker() {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("applications")
    .select("id, company_name, role_title, status, applied_on, last_activity")
    .order("applied_on", { ascending: false });

  const apps = (data ?? []) as any[];
  const total = apps.length;
  const responded = apps.filter((a) => a.status !== "applied" && a.status !== "closed").length;
  const rate = total ? Math.round((responded / total) * 100) : 0;

  return (
    <div className="space-y-4">
      <header>
        <p className="eyebrow">Tracker</p>
        <h1 className="title mt-1 text-[24px]">{total} applications</h1>
      </header>

      <section className="card flex divide-x divide-rule p-0">
        {[["Sent", total], ["Responses", responded], ["Rate", `${rate}%`]].map(([l, v]) => (
          <div key={String(l)} className="flex-1 px-4 py-4 text-center">
            <p className="data text-[22px]">{v as any}</p>
            <p className="eyebrow mt-1">{l as string}</p>
          </div>
        ))}
      </section>

      {apps.length === 0 && (
        <div className="card p-6">
          <p className="text-[15px]">Nothing logged yet.</p>
          <p className="mt-2 text-[14px]" style={{ color: "var(--haze)" }}>
            Log applications you send through firm portals here. The deck feeds this
            automatically once Stage B is running.
          </p>
        </div>
      )}

      <div className="space-y-3">
        {apps.map((a) => <AppCard key={a.id} a={a} />)}
      </div>

      <AddApplication />
    </div>
  );
}
