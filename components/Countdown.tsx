import { daysUntil, fmt } from "@/lib/dates";

export default function Countdown({
  date, label, startedOn,
}: { date: string | null; label: string; startedOn?: string | null }) {
  const left = daysUntil(date);
  const total = startedOn && date
    ? Math.max(1, (daysUntil(date) ?? 0) + Math.abs(daysUntil(startedOn) ?? 0))
    : null;
  const pct = total && left !== null ? Math.min(100, Math.max(0, ((total - left) / total) * 100)) : 0;

  return (
    <section className="card p-6">
      <p className="eyebrow">{label}</p>
      {left === null ? (
        <p className="mt-3 text-[15px]" style={{ color: "var(--haze)" }}>
          Add your OPT start date to switch this to the deadline that matters.
        </p>
      ) : (
        <>
          <p className="data mt-3 text-[64px] leading-none">{left}</p>
          <p className="mt-1 text-[14px]" style={{ color: "var(--haze)" }}>
            {left === 1 ? "day" : "days"}
          </p>
          <div className="mt-5 h-[6px] w-full rounded-full" style={{ background: "var(--rule)" }}>
            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--indigo)" }} />
          </div>
          <p className="data mt-2 text-[12px]" style={{ color: "var(--haze)" }}>{fmt(date)}</p>
        </>
      )}
    </section>
  );
}
