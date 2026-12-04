// GitHub: the public profile address and the author address on public commits.
// Free. Without a token GitHub allows 60 calls an hour; GITHUB_TOKEN lifts that.

import type { Ctx, Profile, Query, RawEmail, Source, SourceOutput } from "../types";
import { SourceError } from "../types";
import { body, call, UA } from "../http";
import { cleanEmail, fold } from "../text";

const API = "https://api.github.com";

/** One GitHub API call. Null when the thing does not exist; throws a SourceError when GitHub says no. */
export async function gh(ctx: Ctx, path: string): Promise<any> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": UA,
    "x-github-api-version": "2022-11-28",
  };
  if (ctx.env.GITHUB_TOKEN) headers.authorization = `Bearer ${ctx.env.GITHUB_TOKEN}`;

  const res = await call(ctx, `${API}${path}`, { headers }, 8_000);
  // 404 no such user, 409 empty repository, 422 query GitHub will not run
  if (res.status === 404 || res.status === 409 || res.status === 422) return null;
  if (res.status === 401) throw new SourceError("GitHub rejected GITHUB_TOKEN.");
  if (res.status === 403 || res.status === 429) {
    const limited = res.status === 429 || res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after");
    if (!limited) throw new SourceError("GitHub refused this request.");
    throw new SourceError(ctx.env.GITHUB_TOKEN
      ? "GitHub rate limit reached. Try again in a minute."
      : "GitHub's free hourly limit is used up. Add GITHUB_TOKEN to lift it.");
  }
  if (!res.ok) throw new SourceError(`GitHub answered ${res.status}.`);
  return body(res);
}

/** 1 = both names on the profile, 0.6 = last name plus matching initial, 0 = someone else. */
function profileScore(profileName: unknown, q: Query): number {
  if (!q.name) return 0;
  const first = fold(q.name.first);
  const last = fold(q.name.last);
  const have = String(profileName ?? "").split(/\s+/).map(fold).filter(Boolean);
  if (have.includes(first) && (!last || have.includes(last))) return 1;
  if (last && have.includes(last) && have.some((h) => h[0] === first[0])) return 0.6;
  return 0;
}

function atCompany(user: any, q: Query): boolean {
  const hay = fold(`${user.company ?? ""} ${user.bio ?? ""} ${user.blog ?? ""} ${user.email ?? ""}`);
  const needles = [q.company ? fold(q.company) : "", q.domain ? fold(q.domain.split(".")[0]) : ""];
  return needles.some((n) => n.length >= 3 && hay.includes(n));
}

function confidenceFor(score: number, company: boolean, crowd: number): number {
  let c = 35 + 35 * score;
  if (company) c += 18;
  else if (crowd > 20) c -= 25;      // a very common name with nothing else tying it down
  else if (crowd > 5) c -= 15;
  else if (crowd > 1) c -= 5;
  return Math.max(15, Math.min(90, Math.round(c)));
}

function describe(user: any): string {
  return [user.name, user.company, user.location].filter(Boolean).join(" · ");
}

async function commitEmails(ctx: Ctx, login: string, confidence: number): Promise<RawEmail[]> {
  const repos = await gh(ctx, `/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&per_page=6`);
  const own = (Array.isArray(repos) ? repos : []).filter((r) => !r.fork && r.size > 0).slice(0, 2);

  const lists = await Promise.all(own.map(async (r) => ({
    repo: r.full_name as string,
    commits: await gh(ctx, `/repos/${r.full_name}/commits?author=${encodeURIComponent(login)}&per_page=10`),
  })));

  const out: RawEmail[] = [];
  for (const { repo, commits } of lists) {
    for (const c of Array.isArray(commits) ? commits : []) {
      // only commits GitHub itself attributes to this account
      if (String(c?.author?.login ?? "").toLowerCase() !== login.toLowerCase()) continue;
      const email = cleanEmail(c?.commit?.author?.email);
      if (!email || out.some((e) => e.value === email)) continue;
      out.push({
        value: email,
        confidence,
        evidence: {
          source: "github",
          label: "Public commit",
          url: c.html_url,
          note: `signed "${c.commit.author.name}" in ${repo}`,
        },
      });
    }
  }
  return out;
}

export const githubSource: Source = {
  id: "github",
  label: "GitHub",
  keys: [],

  skip(q) {
    if (q.github) return null;
    return q.name && q.name.last ? null : "needs a full name or a GitHub username";
  },

  async run(q, ctx): Promise<SourceOutput> {
    let logins: string[] = [];
    let crowd = 0;
    const explicit = Boolean(q.github);

    if (q.github) {
      logins = [q.github];
    } else {
      const name = q.name!;
      const found = await gh(ctx, `/search/users?q=${encodeURIComponent(`fullname:${name.first} ${name.last}`)}&per_page=5`);
      crowd = Number(found?.total_count ?? 0);
      logins = (Array.isArray(found?.items) ? found.items : [])
        .filter((i: any) => i.type === "User")
        .slice(0, 3)
        .map((i: any) => i.login);
    }

    const users = (await Promise.all(logins.map((l) => gh(ctx, `/users/${encodeURIComponent(l)}`)))).filter(Boolean);

    const ranked = users
      .map((user) => ({ user, score: explicit ? 1 : profileScore(user.name, q), company: atCompany(user, q) }))
      .filter((r) => r.score >= 0.6)
      .sort((a, b) => Number(b.company) - Number(a.company) || b.score - a.score);

    const emails: RawEmail[] = [];
    let profile: Profile | undefined;

    for (const [i, r] of ranked.entries()) {
      const confidence = explicit ? 92 : confidenceFor(r.score, r.company, crowd);
      const note = describe(r.user) || undefined;

      const profileEmail = cleanEmail(r.user.email);
      if (profileEmail) {
        emails.push({
          value: profileEmail,
          confidence,
          evidence: { source: "github", label: "GitHub profile", url: r.user.html_url, note },
        });
      }

      // commit history only for the best match: it costs three calls
      if (i === 0) {
        profile = {
          name: r.user.name ?? undefined,
          company: r.user.company ?? undefined,
          location: r.user.location ?? undefined,
          github: r.user.html_url,
          website: r.user.blog || undefined,
        };
        emails.push(...await commitEmails(ctx, r.user.login, Math.max(15, confidence - 4)));
      }
    }

    return { emails, profile };
  },
};
