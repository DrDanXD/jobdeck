export const DAY = 86400000;

export function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const target = new Date(iso + "T00:00:00Z").getTime();
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime();
  return Math.round((target - today) / DAY);
}

export function addDays(iso: string, n: number): string {
  return new Date(new Date(iso + "T00:00:00Z").getTime() + n * DAY).toISOString().slice(0, 10);
}

export function fmt(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

/**
 * The deadline that actually binds.
 * On OPT you may accrue at most 90 days of unemployment during post-completion OPT,
 * so the real target is an offer within 90 days of the OPT start date.
 * Before OPT dates are known, fall back to graduation.
 */
export function offerDeadline(optStart: string | null, gradDate: string | null) {
  if (optStart) return { date: addDays(optStart, 90), label: "OFFER IN HAND BY", anchored: true };
  if (gradDate) return { date: gradDate, label: "GRADUATION", anchored: false };
  return { date: null, label: "SET YOUR DATES", anchored: false };
}
