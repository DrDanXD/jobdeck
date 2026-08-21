import { daysUntil, fmt } from "@/lib/dates";

export default function MilestoneRow({
  label, date, tone = "muted",
}: { label: string; date: string | null; tone?: "primary" | "muted" }) {
  const left = daysUntil(date);
  return (
    <div className="flex items-center gap-3 border-b border-rule py-3 last:border-0">
      <span
        className="h-[6px] w-[6px] shrink-0 rounded-full"
        style={{ background: tone === "primary" ? "var(--indigo)" : "var(--haze)" }}
      />
      <span className="eyebrow flex-1 truncate" style={{ color: tone === "primary" ? "var(--bone)" : "var(--haze)" }}>
        {label}
      </span>
      <span className="data text-[12px]" style={{ color: "var(--haze)" }}>
        {fmt(date)}
        {left !== null && left >= 0 && ` · ${left}d`}
      </span>
    </div>
  );
}
