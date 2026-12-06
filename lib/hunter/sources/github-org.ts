// A company's public repositories. Commit history often carries real work
// addresses, which is the best free way to crack a tech company's address
// format. Free; GITHUB_TOKEN raises the search limit from 10/min to 30/min.
//
// Commit search refuses a query made of qualifiers alone, so each search
// carries a common word. Two words cover far more history than one.

import type { Ctx, DomainExample, Query, RawEmail, Source, SourceOutput } from "../types";
import { gh } from "./github";
import { cleanEmail, fold, parseName, registrable, splitEmail } from "../text";

const TERMS = ["fix", "add"];

// Build systems and bots commit too. Their addresses are not people.
const MACHINE = /^(actions@github\.com|.*\+?(bot|ci|jenkins|buildkite|dependabot|renovate)@)/i;

function isMachine(email: string, name: string): boolean {
  return MACHINE.test(email) || /\b(bot|ci|action|pipeline)\b/i.test(name);
}

/** Does this commit's signed name belong to the person we are looking for? */
function signedBy(displayName: string, q: Query): boolean {
  if (!q.name || !q.name.last) return false;
  const tokens = displayName.split(/[^\p{L}]+/u).map(fold).filter(Boolean);
  return tokens.includes(fold(q.name.first)) && tokens.includes(fold(q.name.last));
}

/**
 * The company's GitHub organisations. A company often has several
 * ("anthropics", "anthropic-labs") and a university has dozens, with the
 * useful one well down the list, so we scan a few — but only when a token
 * lifts the search limit from 10/min to 30/min.
 */
async function findOrgs(q: Query, ctx: Ctx, limit: number): Promise<string[]> {
  const label = q.company ?? q.domain!.split(".")[0];
  if (label.length < 2) return [];
  const found = await gh(ctx, `/search/users?q=${encodeURIComponent(`${label} type:org`)}&per_page=5`);
  const items = Array.isArray(found?.items) ? found.items : [];
  return items.slice(0, limit).map((i: any) => i.login).filter(Boolean);
}

export const githubOrgSource: Source = {
  id: "github-org",
  label: "GitHub commits",
  keys: [],

  skip(q) {
    return q.domain || q.company ? null : "needs a company or domain";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const orgs = await findOrgs(q, ctx, ctx.env.GITHUB_TOKEN ? 3 : 1);
    if (orgs.length === 0) return {};

    // One org can rate-limit without sinking the others.
    const jobs = orgs.flatMap((org) =>
      TERMS.map(async (t) => ({
        org,
        result: await gh(ctx, `/search/commits?q=${encodeURIComponent(`${t} org:${org}`)}&per_page=30`),
      })),
    );
    const settled = await Promise.allSettled(jobs);
    const searches = settled
      .filter((r): r is PromiseFulfilledResult<{ org: string; result: any }> => r.status === "fulfilled")
      .map((r) => r.value);
    if (searches.length === 0 && settled.length > 0) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }

    const root = q.domain ? registrable(q.domain) : null;
    const examples: DomainExample[] = [];
    const emails: RawEmail[] = [];
    const seen = new Set<string>();

    for (const { org, result } of searches) {
      for (const item of Array.isArray(result?.items) ? result.items : []) {
        const author = item?.commit?.author ?? {};
        const email = cleanEmail(author.email);
        const signed = typeof author.name === "string" ? author.name : "";
        if (!email || isMachine(email, signed)) continue;

        const url = typeof item.html_url === "string" ? item.html_url : undefined;
        const atCompany = Boolean(root) && registrable(splitEmail(email).domain) === root;

        // An address at the company's own domain: real evidence of its format.
        if (atCompany && !seen.has(`x:${email}`)) {
          seen.add(`x:${email}`);
          const parsed = signed ? parseName(signed) : null;
          examples.push({
            email,
            first: parsed?.last ? parsed.first : undefined,
            last: parsed?.last || undefined,
            confidence: 85,
            evidence: { source: "github-org", label: `Commit in ${org}`, url, note: signed ? `signed "${signed}"` : undefined },
          });
        }

        // A commit signed with the name we are hunting for.
        if (signedBy(signed, q) && !seen.has(`p:${email}`)) {
          seen.add(`p:${email}`);
          emails.push({
            value: email,
            confidence: atCompany ? 90 : 68,
            evidence: {
              source: "github-org",
              label: `Commit in ${org}`,
              url,
              note: atCompany ? `signed "${signed}" with a company address` : `signed "${signed}" in ${org}'s code`,
            },
          });
        }
      }
    }

    return {
      emails,
      examples,
      note: examples.length === 0 && emails.length === 0
        ? `no ${q.domain ?? "company"} addresses in the public commits of ${orgs.join(", ")}`
        : undefined,
    };
  },
};
