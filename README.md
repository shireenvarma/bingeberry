# BingeBerry

This dashboard now uses Supabase for:

- user signup and login
- persistent JWT-backed sessions
- team profiles and roles
- clients, projects, timelines, and task assignment
- shared workspace documents for goals, recurring templates, checklist state, and settings
- recurring task generation with daily, weekly, and monthly repeat rules
- brand calendars, content drafts, and recorded approvals for agency staff

## Setup

1. Create a Supabase project.
2. In the Supabase SQL editor, run [`supabase/schema.sql`](/Users/sanchit/IdeaProjects/bingeberry/supabase/schema.sql).
   For a new installation, then run the migrations in the order under **Staff-Only Studio Release**.
   For an existing installation, run only migrations that have not been applied; do not rerun the base schema.
3. Copy [`supabase/config.example.js`](/Users/sanchit/IdeaProjects/bingeberry/supabase/config.example.js) to [`supabase/config.js`](/Users/sanchit/IdeaProjects/bingeberry/supabase/config.js) and fill in your project URL and anon key.
4. Start the local server from the repo root with `npm start`.
5. Open [http://127.0.0.1:4174](http://127.0.0.1:4174) in your browser.
6. Do not open `index.html` directly as a `file://` page. Supabase auth will fail there.

## Team Signup

For the deployed app, configure Supabase Dashboard → Authentication → URL Configuration with:

- Site URL: `https://shireenvarma.github.io/bingeberry/`
- Redirect URL: `https://shireenvarma.github.io/bingeberry/`

New teammates must use **Create an account**, then confirm their email. An administrator must then approve their workspace access from People & access. The confirmation dialog supports resending verification emails; use **Forgot Password** only to change a password.

## Auth model

- Users sign up with their own email and password.
- The first account created becomes `admin`.
- Later signups default to `team`.
- Admins can edit roles, assigned clients, and task ownership from the dashboard.
- Passwords are handled by Supabase Auth and are never visible in the UI.

## Product And UX Brief

These are standing project instructions for every future feature and fix; the user
does not need to repeat or explicitly invoke them.

After changes, stage required new files in Git and remove confirmed disposable
untracked artifacts. Keep ignored local dependencies and preserve unrelated user files.

Act as the product architect for an agency task platform. Translate requested
functionality into a complete, scalable workflow and make routine design decisions
without waiting for pixel-level instructions. Preserve BingeBerry's visual identity.

- Design for 100 teammates, brands, and task types, not only today's sample data.
- Use compact, labeled dropdowns for growing option lists; add search when needed.
- Combine filters predictably, show the current selection and result count, and provide a clear reset.
- Make full task information accessible through progressive disclosure instead of truncation alone.
- Separate selection, completion, and destructive actions; preserve role permissions.
- Support keyboard navigation, readable mobile layouts, empty states, loading, and errors.
- Make the entire card, row, or tile the drag surface, not a separate handle. Preserve click, tap, and keyboard access to its controls and normal scrolling on touchscreens.
- Keep feature logic in focused modules and identify required database migrations.
- Verify behavior, permission boundaries, and layout at realistic data sizes before calling work complete.

## Operational Notes

- Install test dependencies with `npm ci`, then run `npm test`.
- Existing accounts remain approved. New verified accounts need approval by an admin under People & access > Edit > Approved workspace access.
- Shared task visibility applies to approved members of this single agency workspace. Separate agencies must use separate Supabase projects until workspace isolation is implemented.
- Financial values and business goals are available only to admins and people granted goals access. Only admins can change financial values or delete brands.
- Shared edits use conflict detection; a stale edit asks the user to refresh instead of overwriting a teammate's work.
- Reminder time and recurring generation use `Asia/Kolkata`. Completed tasks are permanently deleted after 24 hours; the hourly cleanup may run up to one hour later. Reopening a task before cleanup cancels deletion until it is completed again. No manual cleanup is required.

## Deploying The Reliability Update

For an existing deployment, apply these in Supabase SQL Editor **before pushing the new frontend**:

1. `supabase/migrations/20261113_reliability.sql`
2. `supabase/migrations/20261113_reminders.sql`
3. `supabase/migrations/20261113_task_board_archive.sql`
4. `supabase/migrations/20261113_task_retention.sql` (apply last; supersedes archiving)

Apply older migrations first if they have not already been installed. The new migrations are rerunnable and preserve existing account approval. They add task transactions, conflict detection, finance restrictions, approval, an occurrence ledger, and scheduled jobs. They do not delete active tasks.

Then commit the changed frontend files, new helper modules, migrations, tests, `package.json`, and `package-lock.json`, and push to `main` for GitHub Pages. `.gitignore` excludes local IDE files, dependencies, and environment secrets.

## Enabling Reminder Email Delivery

Reminders now have a real database queue and a worker, replacing the inactive EmailJS settings. Email delivery requires an email provider and one-time deployment configuration:

1. Configure a verified sender in Resend. Store `RESEND_API_KEY`, `REMINDER_FROM`, and a random `REMINDER_CRON_SECRET` as Supabase Edge Function secrets. Never put them in `supabase/config.js`, GitHub Pages, or the repository.
2. Authenticate the Supabase CLI and link it to the BingeBerry project, then deploy with `supabase functions deploy task-reminders --no-verify-jwt`. The worker validates its own scheduler secret; ordinary anonymous and authenticated requests are rejected.
3. In Supabase Vault add `bingeberry_reminder_worker_url` with the deployed function URL, and `bingeberry_reminder_worker_token` with the same scheduler secret.
4. Run `supabase/schedule-reminder-worker.sql` in SQL Editor. It invokes the worker every minute using `pg_net` and Vault.
5. Create a test task assigned to an approved user with email reminders enabled, with a reminder due a few minutes ahead. Check `reminder_deliveries.sent_at` and the recipient's inbox after the scheduled minute.

Delivery uses leases, bounded retries, and provider idempotency keys. The queue is private; only the service role can claim or acknowledge deliveries. Completed tasks and opted-out or unassigned recipients are excluded. If configuration is missing, the worker returns a configuration error rather than marking reminders delivered. Existing Supabase Auth confirmation/reset emails still use Supabase SMTP settings, independently of task reminders.

## Manual Regression Check

After migration and deployment, test with an admin, manager, approved team member, and newly verified account. Verify approval, financial access, task creation from both forms, conflict handling in two tabs, filter combinations, a 500-word brief, drag and keyboard ordering, bulk deletion, and mobile navigation. Confirm tab switching preserves drafts and navigation, reset links show the password form, and a running timer survives reload. Automated tests use an isolated PostgreSQL engine and a DOM runtime; they do not modify the live database or send email.

## Workspace Features

- Business Goals and Client finances are admin-only. Client financial amounts are not shown in the client directory or its editor. Admins can edit amounts from **Business Goals > Client finances**.
- Browser Back and Forward restore workspace pages and Tasks scopes. Studio and Idea Station keep their selected brand and protect unsaved changes when you leave.
- Click a task title to open its detail panel without navigating away from the list. Full briefs and references remain readable; permitted users can explicitly save name, brief, due date, status, and priority changes. Other properties use the existing advanced edit form.
- Reference links can be entered in Quick Add or directly below the brief in the full task form. Read-only properties in the detail panel appear as text, not disabled editing controls.
- All Tasks has Table and Board views with shared brand, type, owner, status, and sorting controls. The chosen view is saved per user in that browser. The Board includes To Do, In Progress, In Review, Blocked, and Completed; Blocked preserves the existing workflow.
- Assignee lanes start collapsed and preserve their open state as the board updates. Drag a card anywhere outside its form controls to change status within the same assignee lane, or use Move to. Press and hold first on touchscreens. Permissions and optimistic concurrency checks apply to both methods. Moving a card never changes priority. For manual ordering, drag a row in the table or focus its title and press Alt + Up/Down.
- Quick Add is available only to admins and managers. Team members can still use normal Add Task. Both views open the same task details panel.
- **Retention correction:** run `supabase/migrations/20261113_task_retention.sql` in Supabase SQL Editor before deploying this frontend. It restores automatic permanent deletion after 24 hours, including completed tasks previously archived by the earlier Board migration. Existing installations only need this new migration; do not rerun the archive migration afterward. The existing hourly job is reused (or installed if missing). Maintenance is server-side and cannot be invoked by ordinary members.
- No archive view or manual cleanup is needed. The legacy `archived_at` database column is retained for compatibility but does not exempt a task from deletion. Deletion removes task briefs and reference links, not external Pinterest/Drive content. No social publishing, client-sharing, or approval automation is added by this Board update.
- The detail panel is a separate native-dialog UI module with mobile styling, focus restoration, draft protection, and optimistic conflict detection.

## Unified Navigation

The sidebar groups existing routes under Work and Tools, with a single Clients
entry, People & access and Settings. Open **Tasks** and use **Show** for All Tasks,
Today, This Week, This Month, Overdue or High Priority. The scope applies to both
Table and Board and combines with the existing filters. This Week means
Monday-Sunday in local calendar time. The Board groups tasks into collapsible
assignee lanes, including Unassigned. Shared tasks appear under each assignee;
moving a card changes its status, not its assignment. Recurring
Work is kept separate from calendar date filters. Group expansion is remembered
per user; client names are no longer appended to an unbounded sidebar list.
Reloading the same tab restores the active page for the signed-in account,
including the saved task view or Studio brand, month and view. It does not
reopen drawers or restore unsaved forms.

Open **Clients** and select a brand name to go straight to its Studio calendar.
Use **Idea Station** on the brand card to capture ideas separately. Contact
details, brand guidelines, folders and project settings still live on the brand
record. None of this requires client accounts.

## Staff-Only Studio Release

Client onboarding, Shared updates and the client portal are paused. Only
approved staff enter the app, and the role editor no longer offers Client.
Applying `20261125_internal_studio.sql` in Supabase disables old portal and
onboarding browser access too, including existing client sessions. It preserves
Auth users, legacy client roles, access records, and content history without
promoting users to staff or starting any new login-deletion deadlines.
Previously downloaded content and third-party link permissions are unaffected.

Apply migrations in this order, skipping ones already installed:

1. Apply migrations dated before November 23, 2026, in filename order.
2. `20261123_client_onboarding.sql`, then `20261123_client_portal.sql`. These are
   historical schema prerequisites, not enabled product features.
3. `20261123_account_offboarding.sql`, then `20261123_removed_login_retention.sql`.
4. `20261123_idea_station.sql`, then `20261123_idea_station_references.sql`.
5. `20261123_studio.sql`, then `20261125_internal_studio.sql`, then `20261125_studio_grid_editing.sql`, then `20261125_studio_grid_swaps.sql`.
6. `20261125_workspace_release_safety.sql`, then `20261125_workspace_storage_cleanup.sql`.
7. `20261126_studio_feed_formats.sql`.
8. `20261126_admin_finances.sql`, then `20261126_restore_client_metadata_access.sql`.

If Studio artwork cleanup is already installed, apply any remaining migrations in steps 7 and 8 before deploying. Step 8 preserves existing amounts and goals while restricting access to admins. If you already ran the finance migration and the login screen reports `permission denied for table clients`, run only `20261126_restore_client_metadata_access.sql` and retry loading the workspace. No frontend redeploy is required for that repair.
Grid moves and deletion require `20261125_studio_grid_editing.sql`; swapping
two posts also requires `20261125_studio_grid_swaps.sql`. Do not rerun earlier
migrations afterward.
The local development server uses the configured Supabase project. Use a test
brand or a separate project when making changes. Automated tests use isolated
fixtures and do not modify the live database.

**Export Work data (JSON)** includes tasks, clients, Idea Station, and other
Work data. It is not a restorable workspace backup: Studio records and artwork
and archived client records are excluded. Workspace reset is disabled. Before
deploying, take a [database backup](https://supabase.com/docs/guides/platform/backups)
and back up the `studio-artwork` bucket separately if it already exists.

### Enable Studio Artwork Cleanup

The cleanup migration only queues files. Turn on the worker to remove unused
files after a 24-hour grace period. It cleans up replaced artwork and artwork
from permanently deleted records. Artwork referenced by active or archived
posts is retained. Previously orphaned Studio uploads older than a day are
also queued.

1. In **Edge Functions > Secrets**, set `STUDIO_CLEANUP_CRON_SECRET` to a strong random value (for example, generate it with `openssl rand -hex 32`). Keep it out of the repo.
2. From the repo root, run `npx supabase login` if needed, then `npx supabase functions deploy studio-artwork-cleanup --project-ref YOUR_PROJECT_REF --no-verify-jwt --use-api`. The worker checks the scheduler secret itself.
3. In Supabase **Vault**, add `bingeberry_studio_cleanup_url` with the value `https://YOUR_PROJECT_REF.supabase.co/functions/v1/studio-artwork-cleanup` and `bingeberry_studio_cleanup_token` with the exact secret from step 1.
4. In SQL Editor, run [`supabase/schedule-studio-artwork-cleanup.sql`](supabase/schedule-studio-artwork-cleanup.sql) after both migrations and the function deployment. In **Integrations > Cron**, check that `bingeberry-studio-artwork-cleanup` is active; check its HTTP results in the Edge Function logs.

## Purpose And Offboarding

Keep these responsibilities separate without duplicating everyday work:

- **Tasks:** who is doing what, due dates, progress and workload. Internal only.
- **Studio:** what is planned for each brand, which drafts are ready to send, and
  the response the team recorded from the client. Sharing happens outside Studio.

After the existing onboarding and portal migrations, apply
`supabase/migrations/20261123_account_offboarding.sql` if not already applied,
then `supabase/migrations/20261123_removed_login_retention.sql`. Do not rerun
older migrations afterward. Installing retention does not delete any accounts.

**People & access:** The searchable directory contains staff only.
Removed accounts are hidden from the current list and from new task assignment
and workload controls. Admins can choose Remove access on another person; the
operation atomically disables approval/reminders, records `profiles.removed_at`,
and removes staff client assignments. Existing tasks, ownership, and Auth
accounts initially remain. Reassign open work and repeating templates separately;
existing assignee history is not silently rewritten. Self-removal and stale-version
removal are rejected by the server, not just hidden by the UI. Retained historical
owners remain available in task filters with a removed label.
Existing task/template editors retain a removed assignee until explicitly changed,
while new assignment controls exclude removed people.

Within 30 days, restore the person via **Removed > Review access** and explicitly
approve/save. Select any needed client assignments again. Restoration cancels
the cleanup deadline. Accounts already removed when the new migration runs get a
fresh 30 days without changing their original removal date.

After the deadline, the next hourly `bingeberry-purge-removed-logins` job deletes
the Supabase Auth login only. The historical profile, tasks and client history
remain; the profile email is cleared so the same email can register a new account
without inheriting any old access. The existing completed-task retention is unchanged.
The job runs without a browser open. If a database dependency or lock blocks a
deletion, the login stays disabled and the job defers the retry for 24 hours.
Check the job in Supabase **Integrations > Cron**. Do not delete these Auth users
directly from the Auth dashboard: the profile foreign key intentionally prevents
that outside of the guarded cleanup.

**Local checks:** `node --test tests/removed-login-retention.test.mjs` uses a
disposable database to test expiration immediately. To check the live-backed UI
after installing the migration, run `npm start`, remove access for a disposable
test user in **People & access**, then select **Removed** to check the restore
deadline. Try signing in as that user in an incognito window to verify access is
denied. Restore the test user before the deadline, and check they return to the
current list. Do not backdate records or invoke the purge against the live database
to simulate the 30 days.

**Delete a client record:** Clients > Edit > Delete client is a different,
permanent operation with confirmation. It deletes the brand, its original brief,
Idea Station entries, Studio plans and feedback, archived onboarding and sharing
records, and tasks exclusive to that brand. Tasks
shared with other brands keep those brands and are not cascaded away. Recurring
templates are removed or updated so they do not recreate work for a deleted brand.
Contact login accounts are not deleted. New/stale task writes cannot reference
a removed brand. Use test clients only when validating this destructive operation.

## Mobile Layout

Phone-specific styles live in `mobile.css`, loaded only at widths up to 640px.
Desktop styling remains unchanged. Phones use labeled task cards, collapsible
filters and Quick Add, swipeable Board/week columns, persistent month controls,
single-column forms, safe-area spacing, and a compact floating timer. Team
members still use normal Add Task; all existing task permissions remain in force.
Mobile navigation has a backdrop, close/Escape support, focus trapping, and
background isolation; resizing back to desktop removes its mobile state.

Run `npm test` for DOM/database tests and `npm run test:mobile` for isolated Chrome
layout tests. The browser suite uses touch emulation at 320/390/430/640px and
desktop geometry/screenshot comparisons at 641/1280/1440px. It substitutes local
sample data and Auth responses; it never contacts the live database. It covers
all pages, task movement, draft preservation, edit forms, Auth, and timers.
Google Chrome must be installed; alternatively install Playwright Chromium with
`npx playwright install chromium` and run `BROWSER_CHANNEL=chromium npm run test:mobile`.
The mobile update adds no database migration and does not change task retention.

## Work and Studio

Use **Work** to manage tasks and people and **Studio** to plan content. Both use
the same sign-in and client list. Work restores the last page when you switch
back. The sidebar appearance button switches between light and dark themes on
this browser.

### Work Planner

Apply `supabase/migrations/20261207_work_planner.sql` after the existing
workspace migrations and before deploying the planner. The migration adds
planner storage and version-checked writes without changing existing tasks or
Studio posts.

Open **Tasks > Calendar** to plan personal and client work together. Use
**Month**, **Week**, **3 days**, or **Day**, and filter by brand or entry type.
Click a date to create an entry. **Task** opens the normal task form with the
date, brand and your assignment filled in. Tasks appear by due date; the existing
completion and 24-hour cleanup behavior applies. Shoots, meetings, events,
and reminders stay on the planner until deleted. Reminders can be checked off
individually by each assignee. They do not send notifications.

**Studio > Work schedule** shows the same planner filtered to the Studio brand.
It is also available from each client card. A social entry does not create a
second Studio draft or publish anything; artwork and approvals still use the
existing Studio tools. Admins see the full schedule. Other staff see only items
assigned to them in planner views. Task visibility in the existing Work table
and Board is unchanged.

### Social Briefs and Client Proofs

After the Work Planner migration, apply `20261207_social_deliverables.sql`
and then `20261216_studio_review_workflow.sql` before deploying this build.
If social deliverables are already installed, apply only the newer migration.

In either work calendar, **Social media post > Brief** creates one assigned Work
task. Studio's **SM Calendar** shows it alongside brand tasks and content.
Instagram grid shows a gray **In process** tile. Completing the brief opens the
Studio form. Submitting an uploaded cover completes the task and replaces
the placeholder in one database transaction. A Drive link is optional here.
The Studio
post stays after normal completed-task cleanup. Direct **Post for approval**
and **Final post** entries skip the task, and only a brand manager or admin
can mark content final. Neither option publishes to Instagram.

Choose **Export this grid as PDF** from the Instagram grid to download the PDF
directly, without a print dialog. This internal planning PDF includes every
Post, Reel, and Carousel for the selected brand and month that has an uploaded
cover, even if still in review. Unfinished briefs are skipped. Grid previews
come first, followed by each post's cover, caption, and any Drive link.

### Calendar and Tasks refinement

After Work Planner and Social Deliverables, apply
`supabase/migrations/20261207_workspace_calendar_refinement.sql`.
Personal reminder checklist items never send email.

- **Tasks > Assigned to me** filters your task list and calendar. Use the
  **Reminders** view alongside Table, Board, and Calendar to check off your
  personal reminders. Completed reminders are collapsed but can be reopened.
  Meetings, shoots, and events stay in Calendar. Overview still includes
  today's reminders in progress.
- **Add Task** has searchable brand and assignee pickers and calendar color
  swatches. Team members create tasks for themselves, choose only their
  assigned brands, and cannot delete tasks. Apply
  `supabase/migrations/20261217_task_brand_scope.sql` before deploying to enforce
  brand scope for team-created tasks at the database level.
- Pick a calendar color or leave the default for its type. The holiday layer
  shows [India's 2026–27 central-government holidays](https://www.iirs.gov.in/holidaycalender)
  and selected [UN observances](https://www.un.org/en/observances/list-days-weeks).
  Switch to India only or hide the layer. Check the published dates before
  relying on provisional holidays.
- Repeating tasks appear ahead of time on the Work calendar. **Manage repeats**
  in Tasks opens the template editor; **Settings > Planning history** keeps
  the legacy monthly checklist available.
- Full client records are available to admins and assigned staff. Shared tasks
  still show brand labels. Business Goals and client finances remain admin-only.

### Calendar Email Invitations

In the Work calendar or a brand's Work Schedule, add a meeting, shoot, or event,
set its time (IST), and expand **Add members**. Enter multiple addresses separated
by commas, pick saved contacts for the selected brand, or choose to email
assigned teammates. The full task form offers the same controls for open,
one-time tasks. A task reminder is timed relative to 9:00 AM IST on its due date.

Guests do not need accounts. Each gets a private email with the title and
schedule, without the internal brief, references, dashboard link, or guest
list. Add contact addresses in **Clients > Edit client > Contact emails**,
or opt in to saving new addresses from an entry as an admin or assigned manager.
An invitation is queued on save. Pick a reminder one day before, three hours
before, or none. The one-day option falls back to three hours for short notice;
if that time has also passed, only the invitation is queued. Rescheduling
replaces pending emails; removing an entry stops pending delivery.

For a meeting, paste a join URL in **Google Meet link**. Meeting emails include
the scheduled date and time (IST), the link, and a greeting that uses the saved
contact name when the email identifies that contact. Invitations include a
30-minute calendar event. Changes to the title, time, or link send an update;
**Cancel meeting** stops pending reminders and sends a cancellation to guests
who were already notified of the upcoming meeting. Calendar updates and
cancellations use the same event ID. These messages do not create or revoke
the Google Meet room itself.

If guest email is already live, apply
`supabase/migrations/20261208_meeting_email_lifecycle.sql`, redeploy
`task-reminders`, then deploy the frontend. Keep the existing Gmail credentials,
Vault secrets, and Cron job. No new Google permission is needed.

Enable delivery in this order:

1. After Calendar Refinement, run
   `supabase/migrations/20261207_workspace_guest_invitations.sql`, then
   `supabase/migrations/20261208_meeting_email_lifecycle.sql`.
2. Configure one sender: **Google Workspace** (see below) or **Resend**.
   Edge Functions need the existing `REMINDER_CRON_SECRET`, even when
   sending through Gmail. Create it if the worker is not configured.
3. Deploy the updated `task-reminders` Edge Function with `--no-verify-jwt`.
   It still authenticates the caller with the scheduler secret. If the
   `bingeberry-reminder-worker` Cron job does not already exist, add the
   two Vault values and run `supabase/schedule-reminder-worker.sql` as
   described in **Enabling Reminder Email Delivery**. Do not make a second job.
4. After deploying the frontend, add a test meeting using an inbox you control.
   Confirm one invitation and the organizer's Reply-To. With the worker active
   the first attempt runs on its next polling cycle. The local test suite uses
   fake recipients and does not contact the live mail provider or Supabase.

#### Use Your Google Workspace Mailbox

Use the actual Google Workspace mailbox that owns the sender address (not a
forwarding address or Google Group). This does not change DNS, Supabase Auth
email, or existing internal task reminders. Only one mailbox is authorized,
not the whole domain; the worker does not read that mailbox's messages.

1. In an organization-owned Google Cloud project, [enable the Gmail API](https://developers.google.com/workspace/guides/enable-apis).
   Under [Google Auth platform](https://developers.google.com/workspace/guides/configure-oauth-consent),
   set the audience to **Internal** and allow `gmail.send` and
   `userinfo.email` (used only to check the selected address). Create a
   [Desktop app OAuth client](https://developers.google.com/workspace/guides/create-credentials)
   and download its JSON outside the repository.
2. From the repository, run:

   ```sh
   node scripts/authorize-invitation-gmail.mjs "/path/to/desktop-client.json" contact@bingeberry.com
   ```

   Open the Google URL printed by the script and approve it as that mailbox.
   The script verifies the selected address and writes a private temporary
   environment file. It does not print the refresh token. If Workspace blocks
   consent, ask the Workspace admin to approve this internal app.
3. Import the temporary file into the correct Supabase project:

   ```sh
   supabase secrets set --env-file "/path/printed/by/the/script/worker.env" --project-ref YOUR_PROJECT_REF
   ```

   Remove the temporary file after import. Never paste it or the OAuth JSON
   into chat, commit it, or store it in a shared location. The file sets
   `WORK_INVITES_PROVIDER=gmail`, `WORK_INVITES_FROM`, and
   `WORK_INVITES_GMAIL_OAUTH`. No Resend key is needed for guest delivery.
4. Complete the worker deployment and Cron steps above. The authorization
   lasts until Google or an administrator revokes or expires the grant; if it
   stops working, run the authorization again. Gmail does not offer the same
   provider-side idempotency key as Resend. The worker uses its existing
   database leases and a stable Message-ID, but an ambiguous delivery failure
   followed by a retry can result in a duplicate.

#### Use Resend Instead

If already using Resend, [verify the sender's domain](https://resend.com/docs/dashboard/domains/introduction)
and set `WORK_INVITES_PROVIDER=resend`, `WORK_INVITES_FROM` (for example
`BingeBerry <contact@bingeberry.com>`), and `RESEND_API_KEY` in
**Edge Functions > Secrets**. Leave the existing `REMINDER_FROM` unchanged.

### Using Idea Station

Apply `supabase/migrations/20261123_idea_station.sql` after the existing client
onboarding and portal migrations. Then apply `supabase/migrations/20261123_idea_station_references.sql`.
If Idea Station is already installed, run only the references migration before
pushing the frontend. The Clients dropdown itself needs no migration.

Use **Idea Station** on a brand's card in **Clients** to capture a title or hook, with optional
notes and up to ten reference links. Separate links with commas, for example
`https://pin.it/abc, https://pin.it/xyz`. Saved links open individually and existing
single links are preserved. New ideas are private, unscheduled drafts.
Assigned teammates can view the client's ideas and edit/delete their own; admins
and assigned managers can manage the full list within their scope. Ideas never
appear in Studio. Idea Station is an internal scratchpad.

Admins can download ideas and references from **Settings > Data Management >
Export Work data (JSON)**. Ideas are listed under `ideas`, with their client IDs.
This is not a full database backup or a restore tool. Deleting a client also
permanently deletes its ideas; export first if you want to keep a copy.

For a manual smoke test after the migration, use a test client, save and edit a
draft, then verify an assigned teammate can see it and an unassigned teammate cannot.
`node --test tests/idea-station.test.mjs` exercises permission
checks and editing without using the live database.

### Using Studio

Apply the Studio migrations in the release order above. They create content
tables, a private artwork bucket and the internal approval and grid workflows. Skip the superseded
`20261123_content_calendar.sql`; if previously applied, its data is retained but
never imported to Studio.

In **Studio**, select a brand and use **New content** or a date in the calendar.
**SM Calendar** opens in Week view by default. Switch to Month for a wider plan,
or enable **Show work** in View options to see ordinary brand tasks and scheduled
work alongside content. **Work schedule** is the full brand-filtered operations
calendar for tasks, shoots, meetings, events, and reminders. These views do not
create duplicate records.

Plan an Instagram Post, Reel or Carousel with just a title, format and date.
Add a caption and cover image (one JPG, PNG or WebP up to 6 MB) when ready.
Reel and Carousel covers are labeled in
the editor and grid. This plans the format; it does not upload reels or carousel
slides to Instagram.

**Instagram grid** shows the selected brand and month's feed posts, latest
planned date first, nine at a time. Existing Stories stay on the calendar but
aren't offered for new content. Choose an empty
**Add post** tile to open the drawer with artwork ready to attach; set a planned
date before saving. Choose a filled tile or its calendar event to open the same
post, not a copy. A tile is a shortcut, not a fixed position: changing the
planned date changes where the post appears. Use the grid arrows when more than
nine posts are planned. An assigned colleague can view the plan and edit their
own items; admins and assigned managers can manage the brand's items.

Drag anywhere on an editable post tile (press and hold on touch) onto another
editable post. Both posts trade grid positions and planned dates in one update.
Drop onto an empty tile to pick a new date for only that post. With a keyboard,
focus a post, press M, and select a tile. Swapping different dates returns both
posts to Draft; swapping posts on the same day does not reset approvals.
**Delete from plan** in the drawer hides an unposted item from both views while
keeping its history. Posted items stay locked, and nothing is removed externally.

1. The creator submits a draft for **Internal review**. An admin or a manager
   assigned to that brand approves it or requests changes. To submit several
   drafts with artwork at once, use **Request approvals** from SM Calendar.
2. Once **Ready to send**, select internally approved items under **Prepare
   client proof**, download the PDF, and optionally copy the WhatsApp message.
   Downloading does not send anything. Share it manually, then **Mark as sent**
   on each shared post. If the PDF includes Drive links, verify client access.
3. Staff record the client's response. **Client approved** is separate from
   internal sign-off. Add the final Drive link before posting. Adding it to an
   approved post keeps that approval. After manually publishing, staff **Mark
   as posted**. BingeBerry does not auto-publish.

Edits to unposted content create a new revision and return it to Draft. The
history retains who recorded the internal decision and client reply on each
revision. Studio does not send messages, create share links, or publish posts.
Try the full cycle with a test brand and staff account before deploying.

### Later Content Workflow

- Add a cross-brand publishing queue when teams need to track upcoming and blocked posts across clients.
- Before public release, add full Studio backup and restore verification.
- Future publishing should be a separate server-side integration and job queue, with per-brand social accounts, protected credentials, retries, and provider capability checks. Calendar dates and client approval must not themselves trigger publication.

Future Instagram integration should use [Meta's official Instagram API documentation](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api).

- Team members can add tasks for themselves and update progress on their own tasks.
- Admins and managers can create and assign tasks, manage recurring templates, and reorder clients.
- Project timelines automatically create and update synced tasks for project-type clients.
