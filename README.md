# Jobdeck — Stage A

Deadline radar + dashboard. Login works, schema is written, both screens are live.
Stage B (deck, queue, tracker, ingest) comes later.

**Build verified:** `next build` compiles clean, 10 routes.

---

## Setup — 4 steps, all in your accounts

### 1. Put this code on GitHub
Upload this folder to your private `jobdeck` repo. Either drag the files into
github.com/<you>/jobdeck → **Add file → Upload files**, or from a terminal:

```bash
cd jobdeck
git init && git add . && git commit -m "Stage A"
git branch -M main
git remote add origin https://github.com/<you>/jobdeck.git
git push -u origin main
```

### 2. Create the tables, then seed them
Supabase → **SQL Editor** → **New query**. Run these four files in order,
one query at a time:

| # | File | What it does |
|---|---|---|
| 1 | `supabase/schema.sql` | 13 tables + row-level security |
| 2 | `supabase/seed_employers.sql` | 30 target firms. **No deadlines** — every date comes from you |
| 3 | `supabase/seed_tips.sql` | Phase-tagged dashboard tips |
| 4 | `supabase/seed_contacts.sql` | Your 45 contacts. **Edit the email on the last line first** |

Files 3 and 4 need you signed in at least once, because they attach rows to
your user id. Do step 4 (deploy), log in, then come back and run them.

### 3. Turn on email login
- Supabase → **Authentication → Providers**: enable **Email**, disable everything else.
- **Authentication → Providers → Email**: turn OFF "Confirm email" is not needed —
  leave defaults; magic link works either way.
- **Authentication → URL Configuration → Site URL**: your Vercel URL (step 4).
  Add `https://<your-vercel-url>/auth/callback` under **Redirect URLs**.

### 4. Deploy
Vercel → **Add New → Project** → import `jobdeck` → before clicking Deploy, open
**Environment Variables** and add all four:

```
NEXT_PUBLIC_SUPABASE_URL        Project URL
NEXT_PUBLIC_SUPABASE_ANON_KEY   anon public key
SUPABASE_SERVICE_ROLE_KEY       service_role key   ← secret
ANTHROPIC_API_KEY               sk-ant-...          ← secret, unused until Stage B
```

Deploy. Open the URL on your phone, sign in, then Share → **Add to Home Screen**.

---

## 5. Seed your own row

After your first login, Supabase → **Authentication → Users** → copy your UUID.
Then SQL Editor:

```sql
insert into profile (id, full_name, email, grad_date)
values ('<your-uuid>', 'Dhiyanesh Srinivasan', '<your email>', '2027-05-01');
```

Add `opt_start_date` later, once you know it — the dashboard countdown switches
from graduation to the deadline that actually binds (90 days of unemployment
allowance on post-completion OPT) as soon as that date exists.

---

## What you should see

- `/login` — one email field, magic link.
- `/dashboard` — countdown, next closing window, one tip with an action.
- `/radar` — sorted by what closes first. Inside 14 days gets a red left edge.
  F-1 excluded goes grey, struck through, sorts last. Verified more than 21
  days ago shows RE-CHECK.
- `/tracker` — log applications you send through firm portals. Anything silent
  for 7 days gets a red edge. Sent / responses / rate across the top.
- `/network` — your 45 contacts grouped by category, and at the top the count
  of people who actually work at your target firms. That number starts at 0.
- `/hunter` — Dan's Hunter. Find a person's email and phone, read a company's
  address format, or verify an address. See below.

## Dan's Hunter

`/hunter` — an email and contact finder. Type a name and a company; it asks
every connected source at once and merges the answers into one ranked list.
Every address shows where it was seen.

```
  name + company (or a LinkedIn / GitHub link)
                    │
   ┌───────┬───────┬┴──────┬────────┬────────┐
 GitHub  GitHub  Company  Public  Hunter  Apollo  PDL
 profile commits  site     web    (key)   (key)   (key)
 (free)  (free)  (free)   (key)
   └───────┴───────┴┬──────┴────────┴────────┘
                    │  merge: one row per mailbox, receipts kept
                    ▼
   Personal (Gmail first) → Work → Phone → Format guesses
                    │
              Copy · Verify · Save to Network
```

Three modes:

| Mode | You type | You get |
|---|---|---|
| Person | name + company or domain, or a LinkedIn / GitHub link | personal and work addresses, phone, each with its source |
| Company | a company or domain | its address format, published addresses, mail host |
| Verify | an address | format check, mail-server check, mailbox check (with a Hunter key) |

### Sources

| Source | Needs | What it adds |
|---|---|---|
| GitHub | nothing (`GITHUB_TOKEN` lifts the 60-calls-an-hour free limit) | public profile address, author address on public commits. Often a Gmail |
| GitHub commits | nothing (`GITHUB_TOKEN` lifts search from 10/min to 30/min) | reads a company's **own** public repositories. The single best free way to crack a tech company's address format |
| Company site | nothing | addresses the company prints on its own pages; reads its address format |
| Public web | one of `FIRECRAWL_API_KEY`, `SERPER_API_KEY`, `BRAVE_API_KEY` | pages that name the person: personal sites, staff pages, papers |
| Hunter | `HUNTER_API_KEY` | work address, company format, mailbox verification |
| Apollo | `APOLLO_API_KEY` | work address, sometimes personal |
| People Data Labs | `PDL_API_KEY` | personal addresses, mobile numbers |

No key is required. With none, GitHub, the company site, format guesses and
the mail-server check all work. Each key you add in Vercel → Environment
Variables switches on one more source; the screen shows which are on.

### Running it for nothing

`GITHUB_TOKEN` is free, needs no card, and is the one credential worth having.
Make it at github.com → Settings → Developer settings → Personal access
tokens. No scopes needed: public data only. It buys three things:

- profile lookups go from 60/hour to 5,000/hour
- search goes from 10/min to 30/min
- the commits source scans the top 3 organisations instead of 1

That third one is what cracks a university. A company's addresses sit in its
first organisation; a university's sit in some lab's organisation several
places down the list. Measured on real data: `jhu.edu` addresses live in
`JHU-CLSP` and `jhu-lcsr`, the 3rd and 5th results for "jhu".

Paid sources are all optional and the tool degrades to the free ones when a
key is missing or its credits run out. Nothing stops working.

### Setup

1. Supabase → SQL Editor → run `supabase/hunter.sql` (after `schema.sql`).
   It adds `email`, `phone`, `linkedin_url` to `contacts` and creates the
   lookup history. Until you run it, lookups still work; Save and history do not.
2. Add any keys from the table above in Vercel, then redeploy.
3. Open **Network**. Every contact without an address has a **Find email →**
   link that runs the lookup and saves the answer back to that contact.

### How to read a result

- **Monospace address** = someone published it or a provider returned it. Tap
  the receipt to see where.
- **Sans address under "best guess"** = built from the company's format.
  Nobody published it. Verify before you send.
- **Strong / Likely / Possible / Long shot** is a ranking, not a probability.
- A **number on the end** (`cpaxton3`) is what a university or a large firm
  adds when two people would otherwise collide. The format is still the same;
  the number is not predictable, so verify before sending.
- **Address format** is the real prize. Crack a company's format once and you
  can build an address for anyone there. Formats come from a provider, from
  matching real addresses against known names, or from the shape of public
  addresses. When a company uses one word before the @, the screen offers both
  the first and the last name, because the shape alone cannot say which.
- A repeat lookup inside 30 days is served from history and costs no credits.
  "Run it again" forces a fresh one.

### What it does not do

- It does not invent Gmail addresses. `john.smith@gmail.com` existing is not
  proof it belongs to your John Smith, so personal addresses only appear when
  a source ties them to the person.
- It does not read LinkedIn, contact-seller pages or leaked data.
- It does not test mailboxes over SMTP: serverless hosts block port 25.
  Mailbox checks go through Hunter's verifier instead.
- Apollo delivers fresh mobile numbers to a webhook later; this lookup does
  not wait for that. Phone numbers come mainly from People Data Labs. Free
  PDL plans answer contact fields with yes/no only, and the screen says so.

### Code

```
lib/hunter/engine.ts          the waterfall: run, merge, rank
lib/hunter/sources/*.ts       one file per source
lib/hunter/text.ts            names, addresses, domains (pure)
lib/hunter/patterns.ts        company address formats (pure)
lib/hunter/http.ts            DNS lookup, public-page reader
lib/hunter/server.ts          sign-in check, cache, history
app/api/hunter/{find,domain,verify}/route.ts
```

`lib/hunter` imports nothing from Next.js or Supabase except `server.ts`, so
the engine can move into its own product without a rewrite.

## Tests

```bash
npm test
```

- `tests/visa.test.ts` — 15 cases covering the visa exclusion detector,
  including the real Guidehouse posting wording that rules out F-1 and J-1
  candidates. If you ever change `lib/visa.ts`, run this first.
- `tests/hunter.test.ts` — 118 cases for Dan's Hunter. No network: every
  provider is replaced by a fixture shaped like its documented response.

## Structure

```
app/          layout, login, auth callback, dashboard, radar, hunter, api/hunter
components/   Nav, Countdown, MilestoneRow, DeadlineRow, AddWindow, HunterPanel, HunterResults
lib/          supabase-browser (anon), supabase-server (+ admin), dates, hunter/
supabase/     schema.sql, hunter.sql
middleware.ts auth guard — everything outside /login needs a session
```

## Rules that are load-bearing

- `NEXT_PUBLIC_*` is visible to anyone who opens the site. Only the URL and anon
  key ever carry that prefix.
- `supabaseAdmin()` in `lib/supabase-server.ts` bypasses row-level security.
  API route handlers only. Never import it anywhere that says `"use client"`.
- Monospace means a verified fact from a dataset. Sans means a judgement.
  Don't mix them — that split is how you'll read the screen at speed.
- `.env.local` is gitignored. Never commit a key.
