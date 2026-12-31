import type { SyncRobotsResponse } from "../../lib/sync-robots";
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

test("one robot in a shared review can be skipped with one click", async ({ admin }) => {
  const { run } = runState();
  const [first, second] = buildSeason(run).roots;
  const next = [first, second].map((root, index) => ({ ...root, revision: "C",
    parts: [...root.parts, { number: `${root.parts[0].number}R${index}`, name: "Shared review part", material: "6061-T6", quantity: 1, machines: ["Lathe"], finishing: "None" as const }] }));
  const [skipped, kept] = next.map((root) => root.parts.at(-1)!.number);
  const proposal = await stageSync(seasonPayload(next), `Both ${run}`, [{ name: "Old robot", roots: [first.number] }, { name: "New robot", roots: [second.number] }]);
  await admin.goto(`/admin/sync?proposal=${proposal}`);
  await admin.getByRole("button", { name: /Acknowledge|Review now/ }).last().click();
  const old = admin.getByRole("group", { name: "Old robot" });
  await expect(old.getByText(first.number, { exact: true })).toBeVisible();
  await expect(admin.getByRole("group", { name: "New robot" }).getByText(second.number, { exact: true })).toBeVisible();
  await old.getByRole("checkbox").first().uncheck();
  await expect(old.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await admin.getByRole("button", { name: "Approve", exact: true }).click();
  await admin.getByRole("button", { name: "Approve and commit" }).click();
  await expect(toast(admin, /./)).toBeVisible();
  expect(await operationsFor(admin, skipped)).toEqual([]);
  expect((await operationsFor(admin, kept)).length).toBeGreaterThan(0);
});

test("an administrator chooses which robots sync and starts one", async ({ admin, sam }) => {
  const { run } = runState();
  const name = `Robot ${run}`, link = (element: string) => `https://frc190.onshape.com/documents/${Buffer.from(run).toString("hex")}/w/b1/e/${element}`;
  expect((await sam.request.get("/api/admin/sync-robots")).status()).toBe(403);
  // The test app has no GitHub token, so GitHub's part of each answer is made up here.
  let runs: SyncRobotsResponse["run"] = null;
  const started: unknown[] = [];
  await admin.route("**/api/admin/sync-robots", async (route) => {
    const response = await route.fetch();
    await route.fulfill(route.request().method() === "GET" ? { response, json: { ...await response.json(), run: runs, runProblem: null } } : { response });
  });
  await admin.route("**/api/admin/sync-robots/run", async (route) => {
    started.push(route.request().postDataJSON());
    runs = { id: 7, state: "active", url: "https://github.test/run/7", startedAt: new Date().toISOString() };
    await route.fulfill({ status: 202, json: { started: true } });
  });
  await admin.goto("/admin");

  await admin.getByRole("button", { name: "Add robot" }).click();
  await admin.getByRole("textbox", { name: "Name" }).fill(name);
  await admin.getByLabel("Part-number prefixes").fill("P-190B-27, P-190B-26");
  await admin.getByLabel("Assembly links").fill("https://example.com/not-onshape");
  await admin.getByRole("button", { name: "Save robot" }).click();
  await expect(admin.getByRole("dialog").getByRole("alert")).toContainText("isn’t an Onshape link");
  await admin.getByLabel("Assembly links").fill(`${link("c1")}?renderMode=0\n${link("c2")}`);
  await admin.getByRole("button", { name: "Save robot" }).click();
  await expect(toast(admin, `${name} saved`)).toBeVisible();
  const row = admin.getByRole("region", { name: "Onshape sync", exact: true }).getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("P-190B-27, P-190B-26 · 2 assemblies");

  const include = admin.getByRole("switch", { name: `Include ${name} in syncs` });
  const only = admin.getByRole("button", { name: `Sync only ${name}` });
  await include.click();
  await expect(include).not.toBeChecked();
  await expect(only).toBeDisabled();
  await include.click();
  await expect(include).toBeChecked();
  await only.click();
  await expect(toast(admin, `Syncing ${name}`)).toBeVisible();
  await expect(admin.getByText("Sync running.")).toBeVisible();
  await expect(only).toBeDisabled();
  await expect(admin.getByRole("button", { name: "Sync now" })).toBeDisabled();
  const { robots } = await (await admin.request.get("/api/admin/sync-robots")).json() as SyncRobotsResponse;
  expect(started).toEqual([{ robot: robots.find((robot) => robot.name === name)!.id }]);

  await admin.getByRole("button", { name: `Remove ${name} from syncs` }).click();
  await admin.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(row).toHaveCount(0);
  // The card may still be refreshing; an intercepted request that outlives the test would fail it.
  await admin.unrouteAll({ behavior: "ignoreErrors" });
});
