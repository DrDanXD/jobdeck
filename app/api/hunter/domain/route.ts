import { searchDomain } from "@/lib/hunter/engine";
import { cachedLookup, ctx, field } from "@/lib/hunter/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { domain, fresh? } → DomainResult. "domain" may also be a company name.
export async function POST(req: Request) {
  return cachedLookup(
    req,
    "domain",
    (p) => ({ domain: field(p.domain, 160) }),
    (input) => searchDomain(input.domain, ctx()),
    (r) => r.emails[0]?.value ?? null,
  );
}
