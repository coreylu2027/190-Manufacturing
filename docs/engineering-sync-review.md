# Staged Onshape sync review

The Onshape sync no longer writes straight into the shop. It stages what it
would commit, and an approved administrator reviews it in **Admin → Onshape sync
review** (`/admin/sync`), then approves it, approves it with changes skipped, or
denies it.

## Flow

1. An administrator presses **Sync now** (or starts **Sync Onshape BOM** in
   GitHub Actions). The workflow reads [the saved robots](#choosing-robots) and
   runs `integrations/onshape/OnshapeToSupabase.py` with
   `STAGE_FOR_REVIEW=true`. It resolves Onshape, exports and uploads changed
   drawings and STEP files to private Storage (content-addressed, never
   overwriting), then calls `manufacturing_stage_engineering_sync`.
2. The payload is stored in `manufacturing.engineering_sync_proposals` and the
   run becomes `staged`. Every approved admin gets an in-app alert (and email,
   if the notifications webhook is configured) with a **Review now** link. A
   newer staged sync replaces any proposal still waiting.
3. The review page diffs the payload against current rows, using the same scope
   and matching rules as the engineering RPC:
   - **New** and **Removed** requirements, and **New revision** when a part's
     required revision changes (old requirement retired, new one created);
   - **Changed** quantity, routing, finishing, or source document;
   - **Back in BOM** for a previously removed requirement that returns;
   - **Part details** (name, description, material, method, vendor, category,
     COTS) and **Files** (new drawing PDFs and STEP files);
   - **Main membership** flags, in Main-discovery mode.

   Each item shows recorded shop work it touches (claims, completed counts, QC,
   On Robot) and predicts obsoletion and stop-work alerts. Values are compared
   with what Onshape last delivered, and active shop corrections are called out.
   Link, BOM-position, and revision-marker updates are counted, not listed.
4. **Approve** commits the included changes through the unchanged
   `manufacturing_apply_engineering_sync` inside
   `manufacturing_decide_engineering_sync`. Admin corrections, routing
   initialization, obsoletion, and stop-work alerts run exactly as they do for a
   direct sync. **Deny** commits nothing.

## Skipping changes

Uncheck a robot, a root, a change, or a single field before approving. Unchecking
a robot skips all of its roots.

| Skipped | What the shop keeps |
| --- | --- |
| Root | Everything under it, including its revision marker, so the next run proposes it again |
| New requirement | Not created |
| Removed requirement | Stays active with its current values |
| New revision | The current revision stays active; the new one isn't created |
| Changed field | The current value |
| Part field | The current value |
| Files | The current files |

Part details and files are shared across roots. They apply if any included requirement uses the part. Uncheck the part fields or files themselves to skip them across all roots. In Main-discovery mode you can skip every root and approve membership alone.

Skipped items are re-sent with the values Onshape last delivered, so shop
corrections neither retire nor move. Except for a skipped root, the root's
revision marker still advances, so skipped changes aren't proposed again until
the next Onshape release (or a `force_refresh` run). A skipped change is a
one-time decision; to make a value stick across releases, use **Correct Onshape
data** after approving, which the corrections report tracks for the CAD team.

Requirements whose keys predate revision-stable identity can't be kept, and
their removal can't be skipped.

## Safety

- The review is fingerprinted. If the proposal or relevant shop rows change
  while an admin reviews, approval returns 409 and the page reloads.
- If any other sync commits after a proposal's run started, the proposal is
  marked stale and can't be approved; run the sync again.
- If the commit fails, it rolls back completely, the proposal shows the error,
  and it can be retried or denied.
- Warnings make the commit partial, which deactivates removed requirements but
  doesn't mark them obsolete. The page says so up front.
- A staged run isn't `running`, so shop edits while a proposal waits aren't
  mistaken for sync changes.
- All four RPCs are `security definer` with an empty search path, executable
  only by `service_role`. Deciding requires an approved `admin` profile, checked
  in the app and again in the database.
- Payloads are cleared 30 days after a decision; the reviewed change list and
  result stay.

## Installation

1. Apply `supabase/migrations/20260929120000_engineering_sync_review.sql` after
   the engineering-sync API, routing initialization, obsoletion, admin
   overrides, and notifications migrations. It adds run states, the proposals
   table, and four RPCs; it changes no existing rows.
2. Apply `202611230001_engineering_sync_identity.sql` and
   `202611230002_review_and_shop_names.sql` in order before deploying the app.
   Open reviews refresh on the next decision if their token predates these migrations.
3. Apply `202612220002_robot_sync_settings.sql`. It adds one table and three
   server-only functions, and returns one more field from
   `manufacturing_engineering_sync_state`. Until it is applied, syncs use the
   GitHub variables and the Admin card says a migration is missing.
4. Add the repository secrets and variable below.
5. Merge to `main`: real syncs only run from the default branch, and **Sync now**
   needs `.github/workflows/onshape-sync.yml` there.
6. Set up [the Sync now button](#the-sync-now-button).
7. In `Team-190/.github`, disable or delete `onshape_supabase_poot_horse.yml`,
   which still commits directly. Point any `bom_sync_poot_horse_supabase`
   `repository_dispatch` sender at this repository.

### GitHub Actions secrets

| Secret | Value |
| --- | --- |
| `ONSHAPE_ACCESS_KEY` | Onshape API access key (same as `Team-190/.github`) |
| `ONSHAPE_SECRET_KEY` | Onshape API secret key |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Supabase secret key (`sb_secret_…`) or legacy service-role key |
| `ONSHAPE_DOC_URL_EPSILON` | Main-workspace assembly URL. Needed only for Main discovery (`use_subassembly_list=false`) or dry runs with it |

Optional repository **variable** `MANUFACTURING_APP_URL` (the app origin, for
example `https://manufacturing.example.com`) adds a review link to the job
summary.

## Choosing robots

**Admin > Onshape sync** lists the robots to sync. Each has a name, one or more
part-number prefixes, links to its main assemblies, and an on/off switch.

- One sync covers every robot that is on and stages one review, grouped by robot.
  Skip a robot there to approve the others; the next sync proposes it again.
- **Sync only this** covers one robot. A new review replaces one still waiting,
  so the app asks first.
- Each robot's prefixes apply only to its own assemblies. Include an older
  prefix if a robot reuses parts from an earlier season; other numbers are left
  out.
- An assembly can belong to only one robot.
- After a prefix or link is added, or a prefix is removed, the next sync reads
  all of that robot's assemblies again, even at unchanged revisions. The first
  sync after saving a robot does the same.
- If no part in an assembly matches the prefixes, that assembly is skipped with a
  warning and the shop keeps what it has. Remove assemblies that hold no
  custom parts, because any warning makes the commit partial.
- Turning a robot off or removing it stops its syncs. Its parts stay in the shop;
  hide them in **Admin > Robots**.

The Robots card groups parts by the codes in their documents, not by these
settings, so still give each version's Onshape documents their own code
(`A-27A-…`, `A-27B-…`). See [Showing and hiding robots](robot-visibility.md).

### The Sync now button

The app starts the workflow and checks its latest run with a GitHub token. Create
a fine-grained personal access token limited to this repository, with
**Actions: Read and write** and nothing else, then set these on the app's server:

| Variable | Value |
| --- | --- |
| `GITHUB_SYNC_TOKEN` | The token. Replace it before it expires; the card says when GitHub rejects it |
| `GITHUB_SYNC_REPOSITORY` | Optional `owner/name`, if the repository isn't `coreylu2027/190-Manufacturing` |

Only approved administrators can use the button, only one sync runs at a time,
and a sync still only stages changes for review.

### Without saved robots

While no robot is saved, the workflow uses these repository **variables**. They
also label and filter a manual run that gives `subassembly_urls`.

| Variable | Value | Default |
| --- | --- | --- |
| `ONSHAPE_PARTNUMBER_PREFIXES` | Comma-separated prefixes; parts with any other number are ignored | `P-190B-26` |
| `ONSHAPE_SUBASSEMBLY_URLS` | Manufacturing-root assembly URLs, separated by commas or newlines | The seven 2026 roots |
| `ONSHAPE_SYNC_LABEL` | Name shown on the review page | `Poot Horse` |

## Verification

- `npm run onshape:test` — sync CLI, including staging (mocked APIs).
- `scripts/manufacturing-migration/robot-sync-settings.test.mts` and
  `lib/onshape-sync-runs.test.mts` — sync settings, their permissions, and the
  GitHub calls.
- `npm test` — review and payload-building rules, the review routes, and in
  PGlite the engineering RPC and its contract
  (`scripts/manufacturing-migration/onshape-*.test.mjs`) plus the staged-review
  flow end to end (staging, alerts, review, approval with skips, obsoletion,
  routing initialization, supersession, stale proposals, failed commits,
  denial, and permissions).
