import type { Page } from "@playwright/test";
import type { AdminResponse, OperationsResponse } from "../../lib/types";
import { expect, filterTo, openWorkspace, operationsFor, runState, test, toast, work } from "../support/fixtures.mts";
import { applySync, seasonPayload, type SeasonPart, type SeasonRoot } from "../support/season.mts";

test.describe.configure({ mode: "serial" });

/** Last season's robot: one part claimed, one waiting for QC, one untouched, and one the sync has since dropped. */
const prefix = () => `P-190B-26${runState().run}`;
const oldRobot = (): SeasonRoot => ({ number: `A-190B-26${runState().run}`, document: `A-26C-${runState().run}`, name: "Old intake", revision: "A",
  parts: (["claimed", "done", "untouched", "dropped"] as const).map((name, index): SeasonPart => ({
    number: `${prefix()}-${index}`, name: `Old ${name}`, material: "6061-T6", quantity: 2, machines: ["Lathe"], finishing: name === "done" ? "Black" : "None" })) });

/** Every record of the old robot's parts that the app's data routes give this person. */
async function records(page: Page, admin: boolean) {
  const read = async (path: string) => {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    return response.json();
  };
  const ofRobot = <T extends { partNumber: string }>(rows: T[]) => rows.filter((row) => row.partNumber.startsWith(prefix()));
  const { operations, cotsRequirements } = await read("/api/operations") as OperationsResponse;
  const { jobs } = await read("/api/fabrication");
  const qc = admin ? (await read("/api/admin") as AdminResponse).qualityControl.filter((item) => ofRobot(item.operations).length) : [];
  return { operations: ofRobot(operations), cots: ofRobot(cotsRequirements ?? []), jobs: ofRobot(jobs), qc };
}

const robotSwitch = (page: Page) => page.getByRole("switch", { name: "Show 2026 V3" });
const NONE = { operations: [], cots: [], jobs: [], qc: [] };

test("hiding last season's robot clears it from every page for everyone, and showing it restores it all", async ({ admin, sam, part }) => {
  test.slow();
  const root = oldRobot();
  const [claimed, done, , dropped] = root.parts.map(({ number }) => number);
  await applySync(seasonPayload([root]));
  await applySync(seasonPayload([{ ...root, revision: "B", parts: root.parts.slice(0, 3) }]));
  await admin.goto("/admin");
  await expect(robotSwitch(admin)).toBeVisible();
  if (await robotSwitch(admin).getAttribute("aria-checked") === "false") await robotSwitch(admin).click(); // An earlier run stopped partway.
  await expect(robotSwitch(admin)).toBeChecked();

  const [claimedOperation] = await operationsFor(sam, claimed), [doneOperation] = await operationsFor(sam, done);
  await work(sam, claimedOperation, ["claim"]);
  await work(sam, doneOperation);
  const before = { admin: await records(admin, true), sam: await records(sam, false) };
  expect(new Set(before.admin.operations.map((operation) => operation.partNumber)).size).toBe(4);
  expect(before.admin.operations.find((operation) => operation.partNumber === dropped)?.obsolete).toBe(true);
  expect(before.admin.jobs.length).toBeGreaterThan(0);
  expect(before.admin.qc.length).toBeGreaterThan(0);

  // Sam has the part open when the robot is hidden; it leaves the page without a reload.
  await openWorkspace(sam, "/operations", claimed);
  await sam.getByRole("button", { name: "My work" }).click();
  await expect(sam.getByRole("row").filter({ hasText: claimed })).toBeVisible();
  await robotSwitch(admin).click();
  await expect(toast(admin, "2026 V3 is hidden from everyone")).toBeVisible();
  await expect(robotSwitch(admin)).not.toBeChecked();
  await expect(sam.getByText(claimed)).toHaveCount(0);

  expect(await records(admin, true)).toEqual(NONE);
  expect(await records(sam, false)).toEqual(NONE);
  expect((await sam.request.get(`/api/operations/${claimedOperation.id}/files/drawing-pdf`)).status()).toBe(404);
  for (const path of ["/operations", "/finishing", "/production", "/qc"]) {
    await admin.goto(path);
    await expect(admin.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(admin.locator("[data-slot=skeleton]")).toHaveCount(0);
    await admin.getByPlaceholder(/^Search/).first().fill(prefix());
    await expect(admin.getByText(new RegExp(`${prefix()}-\\d`)), path).toHaveCount(0);
  }
  await admin.goto("/production");
  await expect(admin.getByText(`A-26C-${runState().run}`), "document progress and filters").toHaveCount(0);

  // The current robot is untouched.
  await sam.getByRole("button", { name: "All operations" }).click();
  await filterTo(sam, part("force"));
  await expect(sam.getByRole("row").filter({ hasText: part("force") }).first()).toBeVisible();

  await admin.goto("/admin");
  await robotSwitch(admin).click();
  await expect(toast(admin, "2026 V3 is showing again")).toBeVisible();
  expect(await records(admin, true)).toEqual(before.admin);
  expect(await records(sam, false)).toEqual(before.sam);
});

test("only administrators can change a robot", async ({ sam }) => {
  expect((await sam.request.patch("/api/admin/robots", { data: { code: "27C", hidden: true } })).status()).toBe(403);
});

test("a robot can be renamed", async ({ admin }) => {
  await admin.goto("/admin");
  for (const [from, to] of [["2026 V3", "Last season"], ["Last season", "2026 V3"]]) {
    await admin.getByRole("button", { name: `Rename ${from}` }).click();
    await admin.getByLabel("Name for 26C").fill(to);
    await admin.getByRole("button", { name: "Save", exact: true }).click();
    await expect(admin.getByRole("switch", { name: `Show ${to}` })).toBeChecked();
  }
});
