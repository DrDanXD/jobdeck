# Jobdeck — Stage A

Deadline radar + dashboard. Login works, schema is written, both screens are live.
Stage B (deck, queue, tracker, ingest) comes later.

**Build verified:** `next build` compiles clean, 6 routes.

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

## Tests

```bash
npx tsx tests/visa.test.ts
```

15 cases covering the visa exclusion detector, including the real Guidehouse
posting wording that rules out F-1 and J-1 candidates. All pass. If you ever
change `lib/visa.ts`, run this first.

## Structure

```
app/          layout, login, auth callback, dashboard, radar
components/   Nav, Countdown, MilestoneRow, DeadlineRow, AddWindow
lib/          supabase-browser (anon), supabase-server (+ admin), dates
supabase/     schema.sql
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
