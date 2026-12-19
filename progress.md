# Project Progress & Handover

**App**: PennyWise Ledger. It has two modules: **Finance** (QuickBooks auto-debit journal entries, per-user) and **Tasks** (Asana replacement, shared workspace).
**Production**: https://pinch-a-penny-auto-debit.vercel.app (v1.5.1, commit `d25d860b`)
**Last updated**: 2026-12-14
**Read first**: `AGENTS.md` (same content as `CLAUDE.md`). It holds the stack, the tenancy rules and the key-file map. This file covers current status, what's next and the gotchas.

> ⚠ **This GitHub repo is PUBLIC.** Never commit Asana export data, customer names, phones, addresses or gate codes, staff emails, tokens or keys. Asana exports go to `~/AsanaExport/...` (outside the repo, and also gitignored).

---

## 1. Status at a glance

| Area | State |
|------|-------|
| Finance (PDF → QBO journal entries) | ✅ Live, in daily use, connected to **production** QuickBooks. Unchanged in this round. |
| Tasks: database (migration 007 workspaces/RLS, 008 search indexes) | ✅ Applied to production Supabase |
| Tasks: UI and API (projects, sections, tasks, subtasks, comments, followers, photos/files, repeating tasks, My Tasks, members/invites, advanced search, PWA) | ✅ Deployed. ⚠ Signed-in screens have **not** been checked on screen by anyone yet; see §5 |
| Left nav (Tasks section with projects on top, Finance below; slide-out menu on phones) | ✅ Deployed, not checked on screen |
| Asana structure seeded (8 projects, 30 sections, 8 sample tasks + 3 subtasks with comments/followers) | ✅ In production DB |
| Full Asana history import | ❌ Not started. Next step, §4.1 |
| Email notifications (daily digest + instant) | ❌ Not started, §4.2 |
| Ingest API for automations | ❌ Not started, §4.3 |
| Staff invites and cutover from Asana | ❌ Not started, §4.4 |

All work is committed and pushed to `master` (`origin` = GitHub `CamtheChamp/pinch-a-penny-auto-debit`). The tree is clean.

---

## 2. Tasks module: how it works (summary; details in AGENTS.md)

- **Tenancy:** task tables are scoped by `workspace_id`, not `user_id`.
  - RLS uses the security-definer `is_workspace_member(workspace_id)`.
  - App code resolves the workspace with `requireWorkspace()` (`lib/tasks-api.ts`) and filters every query with `.eq('workspace_id', ws.id)`.
  - Child rows are pinned to the parent's workspace by composite foreign keys.
- **People:** people columns reference `workspace_members.id`, not `auth.users`.
  - Placeholder members (`user_id` null) keep history for staff who haven't signed in.
  - `accept_workspace_invites()` (called in `/auth/callback`) claims a placeholder by email on first sign-in.
- **Access:** `user_profiles.accounting_enabled` gates the Finance pages and APIs (`middleware.ts`, `lib/access.ts`). Task-only staff never see accounting. The flag can only be set in SQL.
- **Sign-in:** Google, or an emailed magic link (`app/login/MagicLinkForm.tsx`). Allowed if the email is in `ALLOWED_EMAILS` **or** the user has an active workspace membership.
- **Files:** private Storage bucket `task-attachments`, keys `<workspace_id>/<task_id>/<uuid>-<name>` (`taskAttachmentPath`).
  - Upload has two steps (`/api/tasks/[id]/attachments`): `step:'sign'` returns a signed upload URL, the browser uploads directly, then `step:'register'` records the file. This avoids Vercel's 4.5 MB body limit.
  - Photos are shrunk to 1600px JPEG in the browser (`app/tasks/_components/photo.ts`).
- **Repeating tasks:** completing a task with `recurrence` creates the next copy (`completeTask` in `lib/tasks.ts`, `nextDueDate` in `lib/recurrence.ts`). The rule moves to the new copy. It covers weekly every N, monthly by date, monthly by Nth or last weekday, and yearly.
- **Search:** `GET /api/tasks/search` plus the `/tasks/search` page (`SearchView.tsx`).
  - Text covers title, notes and comments. Full-text search plus ILIKE substring matching handles phone numbers and addresses, backed by the trigram indexes from migration 008.
  - Filters: project, section, assignee, creator, follower, commenter, status, due/created/completed dates and presets, attachments, subtasks.
  - Also: sorting, paging, quick searches, and filters stored in the URL.
  - Pure parsing lives in `lib/tasks.ts` (`parseSearchFilters` etc.) and is tested.
- **Panel URL state:** `?task=<id>` opens the task panel. It slides in and out (`TasksApp.tsx` keeps it mounted briefly while it closes). On phones the back button closes it.

### Production DB state (Tasks)
- **Workspace:** one workspace, "Pinch A Penny #144 — Winter Springs".
- **Members (7):**
  - owner: Cameron;
  - admin: the shared Store 144 account;
  - 5 placeholders for Asana staff. Only one placeholder has an email; the others need emails before invites can claim them.
- **Asana IDs:** all members, projects, sections, sample tasks and comments carry `asana_gid`. Asana's default "Untitled section" was renamed **"General"**.
- **Not yet members:** the other Asana users (≈3 more people) don't exist as members yet. The importer creates them.
- **Migrations:** `007_workspaces_tasks.sql` and `008_task_search.sql` were applied through the Supabase MCP. They show in `supabase_migrations` as `workspaces_tasks` and `task_search`.

---

## 3. Finance module (unchanged; reference)

See AGENTS.md: Parser Logic, Journal Entry logic, QBO OAuth flow.

Open Finance items:
- [ ] QBO tokens are stored in plaintext. Encrypt them at rest.
- [ ] The second account must connect its own QuickBooks company. Its copied settings reference the owner's QBO account IDs.
- [ ] In the Intuit portal, rename the app ("Auto Debit Upload" → PennyWise Ledger) and finish the Error Handling / Security questionnaire.
- [ ] Nice-to-have: token refresh test, email on push failure, bulk upload parallelization.

---

## 4. Next steps (in order)

### 4.1 Full Asana history import (`scripts/import-asana.ts`, not written yet)
The goal is to bring over **everything**: ~12,100 tasks across 8 projects, open and completed, with subtasks at any depth, comments, history and attachments.

1. **Export, owner runs locally.** The script `scripts/asana-export.ts` exists. It is read-only, resumable, rate-limited, and redacts card numbers via `lib/card-redaction.ts`.
   1. The owner creates an Asana personal access token. Set it with `$env:ASANA_PAT = "..."`. Never commit it.
   2. Trial run: `npm run asana:export -- crawl --workspace "Pinch a Penny - Winter Springs" --limit 25`
   3. Inventory: `npm run asana:export -- crawl --workspace "..." --no-files`, then `npm run asana:export -- report --workspace "..."`. This gives counts and attachment bytes, which decide storage sizing (likely Supabase Pro).
   4. Full run: `npm run asana:export -- crawl --workspace "..."`. Expect 8–10 h; it can be stopped and resumed.
   5. Output lands in `~/AsanaExport/<slug>/`: `users.json`, `projects.json` (with sections and task_counts), `tasks/<gid>.json` (task, subtasks, stories, attachments with `local_file`), `files/`, `redactions.jsonl`, `errors.jsonl` and `runs.json`.
2. **Importer** (new, local-only system job): `scripts/import-asana.ts`, run with Node 24 like the export.
   - Uses the **service-role key** from a local env var `SUPABASE_SERVICE_ROLE_KEY`. It must never go on Vercel or into the repo. This is the only sanctioned non-RLS path.
   - **Idempotent:** upsert on `asana_gid` with **`on conflict (asana_gid) do update`**. The seeded samples were inserted with `do nothing`, so the importer must overwrite them.
   - **Members:** match `users.json` by `asana_gid` to existing members. Create placeholders (`user_id` null) for the rest. Former employees get `active=false`.
   - **Projects and sections:** keep Asana order in `position`. "Untitled section" becomes "General".
   - **Tasks:** subtasks get `parent_task_id`. Keep `created_at`, `completed_at`, `completed_by_member_id`, `created_by_member_id`, assignee and `due_on` (convert `due_at` to a store-timezone date). `position` follows Asana order within each section.
   - **Followers** go to `task_followers`.
   - **Stories:**
     - `comment_added` stories go to `task_comments`, keeping author and time.
     - Every other story goes to `task_activity` (`kind` = Asana `resource_subtype`, `payload` = text and raw fields).
   - **Attachments:**
     - Upload to the `task-attachments` bucket with `taskAttachmentPath()`.
     - Re-encode photos to at most 2048px JPEG. Use `sharp` (a new dev dependency) or keep originals; decide after the inventory.
     - PDFs and documents stay unchanged. Insert `task_attachments` rows.
   - **Inline image links:** rewrite `https://app.asana.com/app/asana/-/get_asset?asset_id=<gid>` links in comments and notes to the migrated attachment. The UI already linkifies URLs.
   - **Repeating rules:** Asana's API doesn't expose them. Set `tasks.recurrence` by hand for the known repeating tasks in Owner Tasks (monthly sales tax on the 5th, yearly insurance/licenses, etc.). Confirm the list with the owner.
   - **Secrets scan:** report (never print values) notes and comments that look like passwords or bank or routing numbers, alongside the card redactions. At least one Owner Tasks item is known to hold portal credentials and bank details. The owner was asked to remove them from Asana before the export.
3. **Reconciliation.** Per project, the imported totals must exactly equal `projects.json` task_counts (total, completed, incomplete). Comment and attachment counts must match the export report, and every `task_attachments.storage_path` must resolve. Spot-check 10 tasks across 2021–2026 against Asana.

### 4.2 Notifications
- Two kinds:
  - a **daily digest** per member (due today, overdue, new assignments and comments);
  - an **instant email** when someone is assigned a task or @mentioned.
- **The owner must pick the email provider.** Choose it through the Vercel Marketplace; Resend is the usual pick.
- Use **Vercel Schedules** (not legacy crons) for the digest, in store time zone `America/New_York`.
- Add a per-member opt-out setting.
- The same provider should become Supabase's **custom SMTP** (see §4.4).

### 4.3 Ingest API for automations
- Add `POST /api/tasks/ingest`, authenticated by a per-workspace bearer token. Store only its hash, in a new table (migration 009). It creates tasks and comments, for example by project and section name.
- An external nightly automation currently writes "Nightly Field Report Review" items into the **PCP Follow Up** project in Asana. Point it at this endpoint at cutover.

### 4.4 Staff onboarding and cutover
- **Magic-link emails:** Supabase's built-in email sender allows only a few emails an hour.
  - Configure custom SMTP in the Supabase dashboard (Auth → SMTP).
  - Customize the Magic Link template to link `{{ .SiteURL }}`-independent: `<app>/auth/callback?token_hash={{ .TokenHash }}&type=email`. This makes it work across devices. The callback already handles `token_hash`.
  - ⚠ The Supabase **Site URL** points at a different app that shares this project (see §6). Don't rely on it.
- **Invites:** invite staff from `/tasks/settings`. First add emails to the placeholder members so the invites claim their history.
- **Side-by-side run:** run both systems for 1–2 weeks. Then do a delta export with `--since <last run>` and re-import, switch the automation, and make Asana read-only. Archive the export somewhere off the repo.

### 4.5 Smaller follow-ups
- **Supabase security advisor:** `is_workspace_member`, `is_workspace_admin` and `current_member_id` are callable by `anon`. Revoking `EXECUTE` from `anon` is low-risk hardening. `accept_workspace_invites` is intentionally callable by `authenticated`.
- **Web push** for the installed home-screen app. Optional, later.
- **Public repo:** consider making the repo private. `docs/1-4.pdf` are real store reports used as parser test fixtures, and `ALLOWED_EMAILS` values appear in docs.
- **Vercel CLI:** it is outdated (59.x vs 69.x): `npm i -g vercel@latest`.

---

## 5. Not yet verified (needs a human signed in)
No one has checked these signed-in screens in production. Automated checks were unit tests, builds, RLS simulations in SQL and signed-out route checks.
- [ ] Left nav: expanding and collapsing sections, the project list, the phone menu, and New project.
- [ ] A project board with the seeded samples: sections, quick add, drag reorder, completing a task.
- [ ] The task panel: slide animation, comments, followers, the subtask link, and history.
- [ ] Photo or file upload to real Storage, both from a phone and from a desktop.
- [ ] Search page: filters, quick searches, "Load more", and the header box's Enter key.
- [ ] Magic-link sign-in for a non-Google email, and an invite being accepted, including the placeholder claim.
- [ ] A task-only user gets 403 on Finance pages and APIs and is redirected from `/` to `/tasks`.
- [ ] Installing the home-screen app on iPhone and Android.

---

## 6. Environment, deploy and gotchas

**Supabase:** project `qonhadvvgfegdituotbw`.
- Since 2026-12-19 it is **Pinch A Penny-only**. It used to be shared with an unrelated StrongLifts 5x5 tracker (table `public.user_state`); on 2026-12-19 that tracker moved its cloud sync to the Jupiter Supabase project (`fitness.user_state`) and `public.user_state` was dropped from this project. A leftover StrongLifts redirect URL may still be listed under Authentication → URL Configuration until the owner removes it in the dashboard.
- Other projects in the same org are out of scope.
- The Supabase CLI isn't installed locally. Migrations so far were applied through an MCP connector. Use the dashboard SQL editor or the CLI.
- Keep `supabase/migrations/` as the source of truth, and keep numbering sequential: next is `009`.

**There is no staging environment.** `.env.local` (anon key only) points at the **production** database, and QBO only works when deployed. Testing has meant `npm test` plus deploying to production.
- Be careful with local writes: they hit live data.
- Recommended: Vercel preview deployments plus a Supabase branch.

**Deploy** (CLI, logged in on the owner's machine):
```powershell
vercel env rm NEXT_PUBLIC_APP_VERSION production --yes
"1.X.Y-<short sha>" | vercel env add NEXT_PUBLIC_APP_VERSION production   # bash: printf "%s" "$VER" | ...
vercel --prod --yes
```
Version history: 1.4.0 Tasks MVP → 1.5.0 nav + search → 1.5.1 panel animation. Commit before deploying so the version label carries a real commit hash.

**Vercel production environment variables:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_APP_URL`, `ALLOWED_EMAILS`, `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_REDIRECT_URI`, `QBO_ENVIRONMENT` (=`production`; never change it without approval).

**Code gotchas:**
- **Line endings:** `core.autocrlf=true`, so files on disk are CRLF. Scripted find-and-replace edits must normalize `\r\n` first or they silently miss.
- **Jest and the `@/` alias:** Jest (ts-jest, CommonJS) can't resolve `@/`. Files under `lib/` that tests import use **relative** imports.
- **Typed selects:** Supabase typed `.select()` needs a single string literal. The column lists in `lib/tasks-api.ts` are `as const` literals; concatenating with `+` breaks the types (`GenericStringError`).
- **Route types:** `RouteContext<'/api/...'>` types come from `npx next typegen`. Run it after adding routes if `tsc` complains.
- **Stale build output:** if `next build` fails on a stale `.next/dev/types/validator.ts`, delete `.next/dev`.
- **`next-env.d.ts`:** it flips between the dev and build paths. Restore it with `git checkout -- next-env.d.ts` before committing.
- **Linting:** there's no ESLint config, so `npm run lint` isn't set up.
- **Checks to run:** `npx jest` (192 tests), `npx tsc --noEmit` (ignore the jest-global noise in `__tests__`), `npm run build`.
- **Never import the service-role client:** `grep -r "from '@/lib/db'" app` must stay empty.
- **Adding a Finance page or API:** add its path to `isAccountingPath` (`lib/access.ts`) and to its test.
- **Adding a task table:** give it `workspace_id`, a composite foreign key to its parent, and the four `ws_*` RLS policies, and add an `asana_gid` column if Asana data maps to it.
