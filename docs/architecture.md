# Product Architecture

## One Product, Bounded Modules

Keep one application shell and shared client identities. The Work/Studio switch
changes context, not accounts or tenants. Work keeps task views and team
management; Studio leads with the editorial calendar and loads details only on
selection. Idea Station stays outside the content workflow.

Start with a modular application backed by Supabase PostgreSQL/Auth, with private
media storage and background jobs when those features arrive. Do not create a
network service for every feature. Extract services only for measured scaling,
isolation, or ownership needs. Calendar/feed should share content records; tasks
may link to them but must not own posts or approval history.

## Current Boundaries

| Module | Responsibility |
| --- | --- |
| `navigation/` | Route highlighting, appearance and group preferences, and pure task-view scopes |
| `features/studio/` | Brand-scoped planning, feed projection, post drawer, creative uploads and review UI |
| `20261123_studio.sql` | Content records and artwork policies |
| `20261125_internal_studio.sql` | Staff-only permissions and revision-checked approval transitions |
| `20261125_workspace_release_safety.sql` | Blocks legacy direct brand deletes and retires workspace reset |
| `20261125_workspace_storage_cleanup.sql`, `studio-artwork-cleanup` | Delayed cleanup of unreferenced Studio artwork through the Storage API |
| `20261123_client_onboarding.sql`, `20261123_client_portal.sql` | Historical migrations: workspace ownership, membership, security guards and archived records |
| `features/access/` | Searchable people directory, account-profile compatibility and explicit offboarding boundary |
| `20261123_account_offboarding.sql` | Reversible access removal, safe client-record deletion and task client-reference integrity |
| `20261123_removed_login_retention.sql` | Delayed deletion of Auth logins without deleting historical profiles |
| Existing task modules / `app.js` | Existing task workflows, retained behind thin integration callbacks |

Read one selected brand with indexed ownership keys. The server derives
workspace and editor identity; the browser cannot choose them. Managers require
a brand assignment. Local group expansion is a preference, never an authorization
decision.

The existing client record owns primary contact/email, brand brief, and main asset
folder. Brand updates go through the existing client form, not a second copy
of identity or contact information.

## Staff-Only Boundary

The application rejects non-staff roles before loading workspace data. The
legacy `client` role remains a non-staff marker for preserved accounts; the
database blocks assigning that role or promoting its holders. New staff signups
remain pending until an admin approves them.

Portal and onboarding pages are absent from the app. Their source modules and
records are kept dormant, with browser reads and legacy writes disabled in the
database. Studio RLS is staff-only, even if the old UI is cached or an external
session still has a valid Auth token. The migration does not delete accounts or
set new removal deadlines.

Account changes and logout invalidate in-flight reads and clear rendered
internal data. Previously downloaded information and existing Drive permissions
are unaffected by the pause. Studio artwork uses signed URLs that expire after
five minutes; revocation blocks new URLs, not URLs already issued.

## Studio Content Lifecycle

Posts and stories live in `studio_posts`, separate from task retention and the
Idea Station scratchpad. Calendar reads load metadata for one brand and month;
the feed is a bounded projection of the same post records. The drawer loads
the caption and latest 100 feedback entries only when opened. Images live in
a private bucket and filenames are unique; the approval API never accepts a
public image URL or trusts a client password/role as a source of workspace identity.

All drafts are internal. Only an admin or assigned manager may approve an
internal submission. The author or an authorized manager records manual
sharing and the client's response; internal approval cannot mark a post as
published. These actions lock the post and reject stale versions. Activities
record the actor and creative revision. Editing the post returns it to Draft;
earlier artwork and captions are not preserved as immutable snapshots in this MVP.
Browser reload restores the Studio view, not open editors. Dirty editors warn
before closing or reloading rather than saving private drafts in browser storage.

The recorded client response is a staff entry, not an authenticated client
signature. Staff may record manual posting only after recording client approval.
Social posting or messaging requires a separate integration; no action or date
here sends anything automatically.

## Navigation And Offboarding

Clients remains a Work destination. The brand name opens Studio for that brand.
Idea Station is a secondary action on the brand card. Studio is an internal mode,
not another client tab or a portal.

People & access shows staff only. Removal is an explicit,
admin-only operation: set `profiles.removed_at`, revoke approval/reminders and
remove staff assignments and portal grants atomically. Keep Auth identity and
historical task references instead of breaking authorship/ownership through hard
deletion. Retained membership rows preserve agency context but confer no access
while approval is false. Restore requires admin approval and explicit reassignment;
client access cannot be restored through staff management. Self-removal is blocked.
Archived onboarding ownership does not prevent staff removal. Profile reads handle the pre-offboarding schema without breaking
login, while mutation requests never fall back to insecure browser deletes.

Removed logins have a server-managed 720-hour deadline, measured from the removal
or from installation for existing removals. Approval before the deadline clears
the schedule; expired or deleted logins cannot be reactivated through account
management. The hourly purge detaches the generated Auth foreign key, clears the
login email on the retained profile, and hard-deletes the Auth row in one transaction.
Task assignee and author references continue to point to the same profile ID.
The job uses the team-role advisory lock and bounded row locks to serialize with
account changes, and defers blocked accounts instead of deleting their data or
halting other eligible purges. No browser or service-role RPC can run the purge.

Deleting a brand is separate from removing a contact. Browser clients cannot
delete a brand directly. The guarded operation locks/checks its
current version, coordinates with recurring generation, detaches the removed brand
from shared tasks, removes exclusive tasks, rewrites/removes recurrence templates,
and finally deletes the brand with its client-scoped documents/publications.
An array-reference trigger acquires key-share locks so task writes cannot retain
a concurrently deleted client ID. Database tests cover rollback, role checks,
restoration, retained history and preservation of other clients' work.
The Work JSON export is partial and does not back up Studio or archived client
records. Workspace reset is retired in the UI and database until there is a
tested backup and restore workflow.

## Multi-Agency Launch Gate

This increment is NOT a public multi-tenant SaaS launch. The new module uses
`agency_workspaces`, `agency_memberships` (workspace-specific roles), and
`agency_clients` ownership. Existing records are attached to BingeBerry once;
current signup/client-creation triggers keep today's legacy flow intact. Membership
administration is not exposed to browser writes. New-agency provisioning and
workspace switching are intentionally not available.

Legacy profile roles are still global, existing tasks are agency-wide, and several
RPCs/documents operate on the legacy workspace. Adding workspace-aware Studio
does not secure those legacy APIs. Before onboarding a second agency, implement:

- Agency-scoped task, profile, client, finance and assignment reads/writes, including all SECURITY DEFINER RPCs and background workers.
- Workspace-keyed recurring/checklist/settings documents and occurrence ledgers.
- Tenant-safe signup/invitations and per-workspace approval/roles; remove legacy auto-attachment for other agency users.
- Cross-workspace reference validation, private media policies, and scoped/revocable client links.
- Negative tests covering cross-agency discovery, mutations, jobs, finance, signup, and shared-link access.

Do not manually provision foreign agencies on this project merely because the new
Studio RLS tests pass. Those tests cover the new module, not the legacy app.

## Reliability And Capacity

Keep completed-task 24-hour permanent deletion unchanged and isolated from
content plans and archived records. Revision checks and review activity do not
constitute immutable creative snapshots. Formal proofing would need its own
content-revision and approval evidence design.

Before wider rollout, replace legacy whole-workspace task reads with indexed,
server-filtered pagination and aggregates. Add upload quotas, thumbnails,
monitoring, backup/restore tests and realistic
load tests before making capacity claims. Heavy media processing and future social
publishing should not block interactive requests or rely on unlimited Edge Function
execution time. Retain portability through explicit repository/domain interfaces.

## Verification And Deployment

Run `npm test` and `npm run test:mobile`. The database tests apply the new migration
twice, preserve task snapshots, test new-module cross-workspace/role access and
rejected direct writes, and verify rollback and stale revisions. UI/browser tests
use fixtures, never production Supabase. [Follow the release order in the README](../README.md#staff-only-studio-release)
as the single source of truth. Internal Studio precedes grid editing and swaps.
Do not rerun older migrations afterward: they define superseded access and editing rules.
