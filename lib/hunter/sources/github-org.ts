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

/** The company's GitHub organisation. The top match is reliably the right one. */
async function findOrg(q: Query, ctx: Ctx): Promise<string | null> {
  const label = q.company ?? q.domain!.split(".")[0];
  if (label.length < 2) return null;
  const found = await gh(ctx, `/search/users?q=${encodeURIComponent(`${label} type:org`)}&per_page=3`);
  const items = Array.isArray(found?.items) ? found.items : [];
  return items[0]?.login ?? null;
}

export const githubOrgSource: Source = {
  id: "github-org",
  label: "GitHub commits",
  keys: [],

  skip(q) {
    return q.domain || q.company ? null : "needs a company or domain";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const org = await findOrg(q, ctx);
    if (!org) return {};

    const searches = await Promise.all(
      TERMS.map((t) => gh(ctx, `/search/commits?q=${encodeURIComponent(`${t} org:${org}`)}&per_page=30`)),
    );

    const root = q.domain ? registrable(q.domain) : null;
    const examples: DomainExample[] = [];
    const emails: RawEmail[] = [];
    const seen = new Set<string>();

    for (const result of searches) {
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
        ? `${org}'s public commits carry no ${q.domain ?? "company"} addresses`
        : undefined,
    };
  },
};
