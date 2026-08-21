import { supabaseServer } from "@/lib/supabase-server";
import DeadlineRow, { type Window } from "@/components/DeadlineRow";
import AddWindow from "@/components/AddWindow";

export const dynamic = "force-dynamic";

export default async function Radar() {
  const supabase = await supabaseServer();

  const { data, error } = await supabase
    .from("firm_windows")
    .select(`id, role_title, grad_band, closes_on, campus_event_on, source_url,
             excludes_f1, status, last_verified,
             employers ( name, city, state )`)
    .order("excludes_f1", { ascending: true })
    .order("closes_on", { ascending: true, nullsFirst: false });

  const windows = (data ?? []) as unknown as Window[];

  return (
    <div className="space-y-4">
      <header>
        <p className="eyebrow">Deadline radar</p>
        <h1 className="title mt-1 text-[24px]">
          {windows.length} {windows.length === 1 ? "window" : "windows"}
        </h1>
        <p className="mt-1 text-[14px]" style={{ color: "var(--haze)" }}>
          Sorted by what closes first. Re-verify anything older than three weeks.
        </p>
      </header>

      {error && (
        <div className="card p-5">
          <p className="text-[14px]" style={{ color: "var(--ember)" }}>
            Couldn&apos;t load windows: {error.message}
          </p>
        </div>
      )}

      {!error && windows.length === 0 && (
        <div className="card p-6">
          <p className="text-[15px]">Nothing logged yet.</p>
          <p className="mt-2 text-[14px]" style={{ color: "var(--haze)" }}>
            Start with the firms whose windows close soonest. One row each — firm, role,
            closing date, and whether the posting rules out F-1 candidates.
          </p>
        </div>
      )}

      {windows.map((w) => <DeadlineRow key={w.id} w={w} />)}

      <AddWindow />
    </div>
  );
}
