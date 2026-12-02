// The company's own website: home, contact, about, team, people.
// Free. Addresses a company prints on its own site are the best evidence of
// its format, and sometimes the person is listed outright.

import type { DomainExample, RawEmail, Source, SourceOutput } from "../types";
import { emailsFromHtml, fetchPage, nameNear } from "../http";
import { classify, nameMatch, registrable, splitEmail } from "../text";

const PATHS = ["", "/contact", "/about", "/team", "/people"];

export const siteSource: Source = {
  id: "site",
  label: "Company site",
  keys: [],

  skip(q) {
    return q.domain ? null : "needs a company domain";
  },

  async run(q, ctx): Promise<SourceOutput> {
    const domain = q.domain!;
    const root = registrable(domain);
    const pages = await Promise.all(PATHS.map((p) => fetchPage(ctx, `https://${domain}${p}`, 5_000)));

    const emails: RawEmail[] = [];
    const examples: DomainExample[] = [];
    const seenPages = new Set<string>();
    const seenEmails = new Set<string>();

    for (const page of pages) {
      if (!page || seenPages.has(page.url)) continue;
      seenPages.add(page.url);
      const { emails: found, text } = emailsFromHtml(page.html);

      for (const email of found) {
        if (registrable(splitEmail(email).domain) !== root) continue;
        if (seenEmails.has(email)) continue;
        seenEmails.add(email);
        examples.push({ email, confidence: 80, evidence: { source: "site", label: "Company site", url: page.url } });

        if (!q.name || classify(email) === "role") continue;
        const m = nameMatch(splitEmail(email).local, q.name);
        const near = nameNear(text, email, q.name.first, q.name.last);
        if (m >= 0.6 || (m >= 0.4 && near)) {
          emails.push({
            value: email,
            confidence: Math.min(90, Math.round(45 + 40 * m + (near ? 5 : 0))),
            evidence: {
              source: "site",
              label: "Company site",
              url: page.url,
              note: near ? "name appears next to the address" : undefined,
            },
          });
        }
      }
    }

    return { emails, examples };
  },
};
