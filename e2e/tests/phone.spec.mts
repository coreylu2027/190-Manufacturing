import { expect, operationsFor, test, toast } from "../support/fixtures.mts";

test("claim and complete a part from a phone", async ({ sam, part }) => {
  const number = part("phone");
  await sam.goto("/operations");
  await sam.getByPlaceholder(/^Search part/).fill(number);
  await sam.getByRole("article").filter({ hasText: number }).getByText("Hex shaft").click();
  await sam.getByRole("dialog").getByRole("button", { name: /^Claim/ }).click();
  await sam.getByRole("dialog", { name: "Claim parts" }).getByRole("button", { name: "Claim", exact: true }).click();
  await expect(toast(sam, "Parts claimed")).toBeVisible();
  await sam.getByRole("button", { name: "Mark complete" }).click();
  await sam.getByRole("dialog", { name: "Mark parts complete" }).getByRole("button", { name: "Complete", exact: true }).click();
  await expect(toast(sam, "Parts marked complete")).toBeVisible();
  expect((await operationsFor(sam, number))[0]).toMatchObject({ status: "Complete" });
});

test("no page scrolls sideways on a phone", async ({ admin }) => {
  for (const path of ["/operations", "/finishing", "/production", "/qc", "/admin", "/admin/sync", "/preferences"]) {
    await admin.goto(path);
    await expect(admin.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(admin.locator("[data-slot=skeleton]")).toHaveCount(0);
    expect(await admin.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(1);
  }
});
