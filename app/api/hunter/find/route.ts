import { findPerson } from "@/lib/hunter/engine";
import { cachedLookup, ctx, field } from "@/lib/hunter/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { name?, company?, linkedin?, github?, fresh? } → FindResult
export async function POST(req: Request) {
  return cachedLookup(
    req,
    "person",
    (p) => ({
      name: field(p.name, 120),
      company: field(p.company, 160),
      linkedin: field(p.linkedin, 200),
      github: field(p.github, 100),
    }),
    (input) => findPerson(input, ctx()),
    (r) => r.emails.find((e) => e.basis === "found")?.value ?? null,
  );
}
