import { expect, operationsFor, runState, test, toast, work } from "../support/fixtures.mts";
import { buildSeason, seasonPayload, stageSync } from "../support/season.mts";

test.describe.configure({ mode: "serial" });

/** The Intake subassembly at its next revision: one quantity change, one revised part, one removal, one new part. */
function nextIntake() {
  const { run } = runState();
  const root = buildSeason(run).roots[1];
  const [resized, revised, removed, untouched] = root.parts;
  const added = { number: `${resized.number}N`, name: "Intake flap", material: "Polycarbonate", quantity: 2, machines: ["Shop Sabre CNC"], finishing: "None" as const };
  const parts = [{ ...resized, quantity: resized.quantity + 3 }, { ...revised, revision: "B" }, ...root.parts.slice(3), added];
  return { label: `Intake ${run}`, payload: seasonPayload([{ ...root, revision: "B", parts }]), resized, revised, removed, untouched, added };
}

test("denying a staged sync leaves the shop unchanged", async ({ admin }) => {
  const { label, payload, added, resized } = nextIntake();
  await stageSync(payload, label);
  await admin.goto("/admin");
  await admin.getByRole("button", { name: "Review now" }).click();
  await expect(admin).toHaveURL(/\/admin\/sync\?proposal=/);
  await admin.getByRole("button", { name: "Deny", exact: true }).click();
  await admin.getByRole("button", { name: "Deny sync" }).click();
  await expect(toast(admin, /./)).toBeVisible();
  expect(await operationsFor(admin, added.number)).toEqual([]);
  expect((await operationsFor(admin, resized.number))[0].quantity).toBe(resized.quantity);
});

test("approving a staged sync applies it, skips what the admin unchecks, and stops work on removed parts", async ({ admin, sam }) => {
  test.slow();
  const { label, payload, resized, revised, removed, untouched, added } = nextIntake();
  // Work already under way on the part Onshape drops, and on one it leaves alone.
  const claimable = async (number: string) => (await operationsFor(sam, number)).find((operation) => operation.status === "Ready")!;
  await work(sam, await claimable(removed.number), ["claim"]);
  await work(sam, await claimable(untouched.number), ["claim"]);
  const kept = await operationsFor(sam, untouched.number);
  await sam.goto("/operations");

  const proposal = await stageSync(payload, label);
  await admin.goto(`/admin/sync?proposal=${proposal}`);
  await admin.getByRole("button", { name: /Acknowledge|Review now/ }).last().click();
  for (const part of [resized, revised, removed, added]) await expect(admin.getByText(part.number, { exact: true }).first()).toBeVisible();
  await admin.getByRole("checkbox", { name: new RegExp(`^Apply ${resized.number}\\b`) }).uncheck();
  await admin.getByRole("button", { name: "Approve", exact: true }).click();
  await admin.getByRole("button", { name: "Approve and commit" }).click();
  await expect(toast(admin, /./)).toBeVisible();

  expect((await operationsFor(admin, added.number)).length).toBeGreaterThan(0);
  expect((await operationsFor(admin, resized.number))[0].quantity, "skipped change").toBe(resized.quantity);
  expect((await operationsFor(admin, revised.number)).filter((operation) => !operation.obsolete).map((operation) => operation.requiredPartRevision)).toContain("B");
  expect((await operationsFor(admin, removed.number)).every((operation) => operation.obsolete)).toBe(true);
  // A revised subassembly must not disturb work on parts that did not change.
  expect((await operationsFor(sam, untouched.number)).map(({ id, claimedQuantity }) => ({ id, claimedQuantity })))
    .toEqual(kept.map(({ id, claimedQuantity }) => ({ id, claimedQuantity })));
  await expect(sam.getByRole("dialog")).toContainText(removed.number);
});
