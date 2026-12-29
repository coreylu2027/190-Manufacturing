# Showing and hiding robots

The **Robots** card on the Admin page has one switch per robot. Turning it off
removes that robot from the app for everyone, administrators included: its
operations, finishing jobs, production requirements, off-the-shelf parts, QC
queue and history, files, corrections, and alerts, whether the parts are planned,
claimed, complete, or obsolete. Open pages update without a reload.

Hiding changes no manufacturing record. Turning the switch back on restores every
part with the status, claims, and QC history it had.

## Which robot a part belongs to

The app works this out from the numbers the Onshape sync already stores, using
the root assembly each part was synced from. Purchased parts and imported
subassemblies therefore follow the robot that uses them.

1. **The root's document number** gives the version: `A-26C-0004` is `26C`, shown
   as **2026 V3**. `A-27A-…` and `A-27B-…` become **2027 V1** and **2027 V2**.
2. If the document has no such code, the root assembly, assembly, or part number
   gives the season: `A-190B-261131` is `190B-26`. Versions that share a number
   prefix cannot be told apart this way, so **number each version's Onshape
   documents with its own code**.
3. Anything else is grouped as **Other parts**.

A robot appears in the list, shown, after its first approved sync. Expand
**Assemblies** to check what it contains, and use the pencil to give it a
different name.

## Good to know

- This card doesn't decide what is synced; **Admin > Onshape sync** does.
- A hidden robot can still be synced. The changes appear on the sync review page
  but stay out of the shop until the robot is shown, so show a robot before
  approving work the shop needs to see.
- A part used by both a hidden and a shown robot stays visible for the shown one.

## Installation

Apply `supabase/migrations/202612210001_robot_visibility.sql`. It adds one table
and two server-only functions and changes no existing rows. An app deployed
before the migration shows every robot, and the switches report an error.

## Verification

- `lib/manufacturing/robots.test.mts` — grouping and row removal.
- `scripts/manufacturing-migration/robot-visibility.test.mts` — permissions and
  cache refresh in PGlite.
- `e2e/tests/robots.spec.mts` — hides and restores a robot in the browser.
