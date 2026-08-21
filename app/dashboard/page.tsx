import Link from "next/link";
import { supabaseServer } from "@/lib/supabase-server";
import { offerDeadline, daysUntil } from "@/lib/dates";
import Countdown from "@/components/Countdown";
import MilestoneRow from "@/components/MilestoneRow";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();

  const { data: profile } = await supabase
    .from("profile")
    .select("opt_start_date, grad_date, full_name")
    .eq("id", user!.id)
    .maybeSingle();

  const { data: windows } = await supabase
    .from("firm_windows")
    .select("id, role_title, closes_on, status, excludes_f1, employers(name)")
    .eq("excludes_f1", false)
    .in("status", ["watching", "open"])
    .not("closes_on", "is", null)
    .gte("closes_on", new Date().toISOString().slice(0, 10))
    .order("closes_on", { ascending: true })
    .limit(1);

  const next = windows?.[0] as any;
  const goal = offerDeadline(profile?.opt_start_date ?? null, profile?.grad_date ?? "2027-05-01");

  // Dynamic tip — first rule that fires wins. See spec section 6.
  const closingIn = next ? daysUntil(next.closes_on) : null;
  const tip =
    closingIn !== null && closingIn <= 14
      ? { body: `${next.employers?.name ?? "A target firm"} closes in ${closingIn} days.`, href: "/radar", cta: "Open radar" }
      : !profile?.opt_start_date
      ? { body: "Add your OPT start date so the countdown tracks the deadline that binds, not graduation.", href: "/radar", cta: "Add dates" }
      : { body: "No window closing inside two weeks. Good time to add firms you haven't logged yet.", href: "/radar", cta: "Add a firm" };

  return (
    <div className="space-y-4">
      <Countdown date={goal.date} label={goal.label} />

      <section className="card px-5 py-2">
        <MilestoneRow
          label={next ? `${next.employers?.name ?? "Next"} · ${next.role_title}` : "No windows logged"}
          date={next?.closes_on ?? null}
          tone="primary"
        />
        <MilestoneRow label="OPT filing window" date={profile?.opt_start_date ?? null} />
        <MilestoneRow label="Graduation" date={profile?.grad_date ?? "2027-05-01"} />
      </section>

      <section className="card p-5">
        <p className="eyebrow">Today</p>
        <p className="mt-2 text-[15px] leading-relaxed">{tip.body}</p>
        <Link href={tip.href} className="mt-3 inline-block text-[14px] font-medium" style={{ color: "var(--indigo)" }}>
          {tip.cta} →
        </Link>
      </section>
    </div>
  );
}
