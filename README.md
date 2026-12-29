# FRC 190 Manufacturing OS

Supabase is the application's only manufacturing backend. Reads come from the
normalized manufacturing schema; claims, progress, completion/undo, CAM
handoffs, finishing, profile allocation renames, and QC use one atomic
transaction RPC with stale-write protection and audit history. PDFs and STEP
files are served from private Supabase Storage, and their exact original names
come from the private attachment catalog.

The production details panels also support interactive 3D part previews. STEP
attachments are converted ahead of time into content-addressed GLB derivatives,
verified after upload, and registered against the exact source STEP SHA-256. The
browser lazy-loads the viewer only when details are opened, and receives the GLB
through an approved-user application route; neither the attachment catalog nor
the private Storage bucket is exposed to clients.

Each production requirement can carry one optional shop-wide part location at
any workflow stage. The current location is shown in Admin, Operations,
Production, and Finishing and can be changed or cleared by any approved
machinist or administrator. The guarded `On Robot` location is available only
after QC passes and any required finishing is complete.

The Onshape → Supabase BOM sync lives in [`integrations/onshape`](integrations/onshape)
and writes the engineering data (parts, requirements, routing, and files) that
this application reads. Administrators choose which robots to sync and start a
sync from the Admin page. Each sync is staged, and administrators approve, trim,
or deny it at `/admin/sync` before anything reaches the shop. See the [sync review runbook](docs/engineering-sync-review.md)
for setup, the GitHub Actions secrets it needs, and the token behind **Sync now**.

Administrators show or hide whole robots, such as last season's, from the Admin
page. See [Showing and hiding robots](docs/robot-visibility.md).

## To-Do List

- [X] Allow stealing of production tasks
- [ ] Cover edge cases such as: QC -> Finishing -> Tapping
- [X] Show material in production requirement
- [ ] Add stock size 
- [X] Filter by assembly
- [ ] Reduce clutter in operation detail panel

## Stack

- Next.js, React, TypeScript, Tailwind CSS, and shadcn/ui
- AG Grid Community for editable shop-floor tables
- TanStack Query for cached data and optimistic mutations
- Supabase Auth for email and password sign-in
- Next.js Route Handlers as the server-only manufacturing data gateway
- Vercel deployment

## Local setup

1. Copy `.env.example` to `.env.local`.
2. Add the Supabase project URL, publishable key, and server-only secret key.
3. Install the database schema and create the private Storage bucket in the
   order given in the
   [production-write runbook](docs/supabase-production-writes.md#production-activation).
   Filename order alone does not work: the manufacturing schema comes from
   `supabase/production`, and some migrations need the engineering-sync API.
4. Enable `manufacturing.write_control` only after the production schema is ready.
5. Set `INITIAL_ADMIN_EMAILS` to one or more comma-separated administrator emails. These accounts bootstrap user approval and role assignment.
6. Enable email/password auth, with `/auth/callback` as an allowed redirect path for email confirmation and password recovery.
7. Add `/auth/callback` and `/auth/callback?next=/reset-password` to the Supabase redirect allow list for each app origin.
8. To deliver notification emails, create a Resend API key, verify the sender domain, and set `RESEND_API_KEY` plus `NOTIFICATION_EMAIL_FROM`.
9. To post manufacturing activity to Slack, create an incoming webhook for the desired channel and set the server-only `SLACK_WEBHOOK_URL` variable.
10. To email alerts that the database creates itself (such as sync obsoletion), set `NOTIFICATION_WEBHOOK_SECRET` and add the `public.notifications` webhook described in [Requirement obsoletion](docs/requirement-obsoletion.md#stop-work-alerts-for-claimants).
11. Run `npm run dev`.

The preview scripts below need the Supabase CLI link
(`npx supabase link --project-ref <ref>`, which uses `supabase/config.toml`) and
refuse to run unless `NEXT_PUBLIC_SUPABASE_URL` points at the linked project.
After applying the part-preview production SQL, generate or refresh the private
GLB derivatives with:

```powershell
npm run manufacturing:generate-previews -- --apply
```

Authentication is mandatory. Missing Supabase server credentials fail closed
instead of loading demo data or falling back to another backend.

## Tests

`npm test` runs the unit tests under `lib/` and the SQL suites under
`scripts/manufacturing-migration/`. The SQL suites install the real schema into
in-memory PostgreSQL (PGlite) and never contact Supabase or Onshape.

`npm run e2e` drives the built app in a real browser against a local Supabase
stack and a made-up season of parts. It needs Docker; see
[`e2e/README.md`](e2e/README.md).

## Manufacturing writes

Operation actions use the atomic Supabase transaction RPC and also set:

- `Started At` and the signed-in machinist when work begins.
- `Completed At` and the signed-in machinist when work is completed.
- The linked production requirement's `Status`, `Machinist`, and `QC Outcome` as work advances through machining and inspection.

Operations also include whole-number `Claimed Quantity` and `Completed Quantity` fields plus a long-text `Quantity Ledger`. For batches larger than one, machinists choose how many parts to claim or complete. Claims can be released, completions can be reopened before QC passes, and the success notification offers an immediate undo action.

When all remaining parts are already claimed by someone else, the claim action becomes **Steal production requirement**. A second warning confirmation transfers only claimed quantities; completed quantities keep their original attribution. Each displaced account receives a durable unread website alert and a matching email.

Administrators can assign available work to any approved person who has a shop name, from **Assign to someone** in an operation's or finishing job's details or **Bulk assign** in the selection menu. Assigning claims the work for that person, so it appears under their **My work**, and sends them a website alert (live, through Supabase Realtime) and a matching email. A bulk assignment sends one alert per 50 items. Work that someone has already claimed is not reassigned. The part history records the administrator as the actor and names the assignee.

Supported operation statuses are Planned, Ready, In Progress, Blocked, and Complete. QC failures reuse these normal route states instead of introducing a separate rework status.

### CAM prerequisites

Haas CNC and Shop Sabre CNC operations have a separate, claimable CAM task at
the same operation number. For example, a Haas OP2 is paired with `CAM for
OP2`; CAM may proceed while OP1 manufacturing is underway, but the Haas work
does not become ready until both prerequisites are complete. CAM is one task
regardless of part quantity and accepts an optional shared-drive program path
when it is completed. It does not enter manufacturing QC.

The Operations table stores `Work Type`, `CAM Program Path`, and `CAM Notes`.

The Fabrication tab reads active rows from the Finishing table and joins their linked production requirements for part, assembly, status, and file details. A finishing job becomes claimable when its requirement reaches `Ready for Finishing`; claiming records the machinist on the Finishing row. Completing it advances the linked requirement to `Complete` unless the route contains a `Threaded Insert` operation, in which case finishing releases that operation and the requirement completes after the inserts are installed. Release and undo actions reverse those changes.

The shop UI treats the Onshape document name and assembly part number as separate identifiers. The document name comes from the requirement's `source_document` column and displays values such as `A-26C-0001`. The linked `Assembly` value, such as `A-190B-26…`, remains available for internal requirement identity and is not presented as the source document.

## Access and quality control

- New email/password accounts enter a pending state.
- Registration and account settings collect a first name and last initial. Shop assignments use the normalized `FirstName L.` display name rather than an email identifier.
- Authentication and account approval are required in every environment.
- An approved administrator assigns either the `machinist` or `admin` role.
- Approval and role checks are repeated on protected server routes; hiding the Admin tab is not the security boundary.
- Production requirements enter the administrator QC queue after every active pre-QC manufacturing operation is complete. `Threaded Insert` is the sole post-QC exception: it remains planned until QC passes and, when required, powder-coat finishing completes. Passing records the requirement-level review. Failing requires a reason and reopens the rejected quantity at OP1; later physical operations unlock in route order while CAM stays complete. Multi-quantity batches default to rejecting the full quantity, but an administrator may reject fewer units. Accepted units retain their completion credit while the batch remains held for reinspection.
- Supabase is the authoritative QC history by production requirement. Historical operation IDs are retained only as migration provenance. QC and its workflow update commit together in Supabase.
- Production notes belong to the production requirement and remain editable by approved users across Operations, Finishing, and Production. Inspection notes remain a separate administrator-only QC field. `supabase/production/20260909_requirement_notes.sql` adds both the production-note field and the private, append-only revision log for changes to either note type.
- Part location is independent from QC and can be changed at any workflow stage. The `On Robot` choice is enforced in both the application and the database and requires an effective passed review plus completed finishing (or no required finish).
- Location edits replace the current value and record the editor and time. Clearing records who cleared it.

## Notifications

The reusable notification service in `lib/notifications.ts` stores an in-site alert before attempting email delivery. Delivery state (`pending`, `sent`, `failed`, or `skipped`) and provider details remain attached to the notification so failed email delivery can be diagnosed or retried later. The dashboard presents unread alerts one at a time, subscribes to new alerts through Supabase Realtime, and marks each read only after it is acknowledged. The initial unread-alert request remains as a reconnect fallback.

`RESEND_API_KEY` and `NOTIFICATION_EMAIL_FROM` are server-only. Without both values, website alerts still work and email delivery is recorded as skipped.

`SLACK_WEBHOOK_URL` is optional and server-only. When configured, successful operation and finishing claims, releases, completions, and reopenings are posted to the webhook's channel. Messages also highlight Ready for QC, Ready for Finishing, post-QC-work-ready, and fully complete milestones. Passed, failed, forced, and undone QC reviews; part-location changes; CAM handoff edits; claim takeovers; administrator assignments; and administrator operation overrides are also posted. Slack delivery runs after the API response, retries one HTTP 429 response using Slack's `Retry-After` value, and never changes the result of the manufacturing transaction. No-op edits do not post. Keep the webhook URL out of source control; anyone holding it can post to the configured channel.

## Assembly GLB previews

To generate previews only for STEP-backed parts that have no existing GLB, run:

```powershell
npm run manufacturing:generate-previews -- --apply --missing-only
```

This skips both STEP-derived and assembly-derived previews, verifies each uploaded GLB, and checks that existing STEP-preview metadata remains unchanged. Do not combine `--missing-only` with `--force`.

Parts without STEP previews can use isolated meshes extracted from an Onshape assembly GLB. The `assembly_part_previews` table is a separate, private fallback; importing never updates `part_previews`, replaces an existing fallback, or overwrites a Storage object. The authenticated preview routes support both sources.

Obtain an inventory using the server-only `manufacturing_assembly_preview_inventory()` RPC and save its JSON array locally. Then run:

```powershell
node scripts/manufacturing-migration/extract-assembly-previews.mjs robot.glb parts.json migration-artifacts/robot-glb
node scripts/manufacturing-migration/validate-assembly-previews.mjs migration-artifacts/robot-glb
npm test
node --env-file=.env.local scripts/manufacturing-migration/upload-assembly-previews.mjs migration-artifacts/robot-glb --apply
```

The extractor preserves geometry and materials, centers each mesh, and exports one file per distinct mesh. It supports static, uncompressed, texture-free GLBs. Automatic registration requires an exact name that occurs once in the part inventory and identifies one mesh. Repeated instances of that mesh are allowed. Duplicate names, multiple candidate meshes, transformed body nodes, and missing names remain in `review.json`; resolve their CAD identity before associating them with parts. Mesh indices and the source GLB SHA-256 identify the extraction source.

Uploads use immutable SHA-256 paths, download each object to verify its hash, recheck current part identity and preview availability, and verify existing STEP-preview metadata after import. Local GLBs, inventories, review reports, and upload results remain under the git-ignored `migration-artifacts` directory. The full robot GLB is not uploaded.

## Vercel

Import this directory as a Vercel project, add the values from `.env.example`, and deploy. Set `NEXT_PUBLIC_APP_URL` to the production origin for canonical metadata.
