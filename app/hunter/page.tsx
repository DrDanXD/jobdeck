import { supabaseServer } from "@/lib/supabase-server";
import { sourceCatalog } from "@/lib/hunter/engine";
import HunterPanel, { type RecentLookup } from "@/components/HunterPanel";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function Hunter({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();

  // Empty until supabase/hunter.sql has been run; the page works either way.
  const { data } = await supabase
    .from("hunter_lookups")
    .select("id, mode, query, best_email, created_at")
    .order("created_at", { ascending: false })
    .limit(8);

  return (
    <div className="space-y-5">
      <header>
        <p className="eyebrow">Dan&apos;s Hunter</p>
        <h1 className="title mt-1 text-[24px]">Who do you want to reach?</h1>
      </header>

      <HunterPanel
        sources={sourceCatalog(process.env)}
        recent={(data ?? []) as RecentLookup[]}
        initial={{ name: one(sp.name), company: one(sp.company), contactId: one(sp.contact) }}
      />
    </div>
  );
}
