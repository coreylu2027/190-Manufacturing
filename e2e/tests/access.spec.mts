import { expect, runState, test } from "../support/fixtures.mts";

test("signed-out visitors reach only the sign-in page", async ({ page, request }) => {
  for (const path of ["/operations", "/finishing", "/production", "/qc", "/admin", "/admin/sync", "/preferences"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login/);
  }
  expect((await request.get("/api/operations")).status()).toBe(401);
  expect((await request.patch("/api/operations/1", { data: { action: "claim", quantity: 1 } })).status()).toBe(401);
});

test("a wrong password is refused", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(runState().accounts.sam.email);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid login credentials")).toBeVisible();
});

test("a student registers, waits for approval, and then gets into the shop", async ({ page, admin }) => {
  const { run } = runState();
  const email = `robin.${run.toLowerCase()}@frc190.test`, password = `e2e-${run}-register`;
  // Shop names are unique and take letters only, so spell the run in letters.
  const firstName = `robin${run.toLowerCase().replace(/\d/g, (digit) => "abcdefghij"[Number(digit)])}`;
  await page.goto("/register");
  await page.getByLabel("First name").fill(firstName);
  await page.getByLabel("Last initial").fill("q");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Registration received")).toBeVisible();

  await page.goto("/operations");
  await expect(page).toHaveURL(/\/pending$/);
  expect((await page.request.get("/api/operations")).status()).toBe(403);

  await admin.goto("/admin");
  await admin.getByPlaceholder("Search name, email, role, access…").fill(email);
  await admin.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(admin.getByRole("button", { name: "Revoke", exact: true })).toBeVisible();

  await page.goto("/operations");
  await expect(page.getByRole("heading", { name: "Ready operations" })).toBeVisible();
});

test("machinists cannot reach administrator pages or APIs", async ({ sam }) => {
  for (const path of ["/qc", "/admin", "/admin/sync"]) {
    await sam.goto(path);
    await expect(sam, path).toHaveURL(/\/operations$/);
  }
  await expect(sam.getByRole("link", { name: "Admin" })).toHaveCount(0);
  for (const path of ["/api/admin", "/api/admin/engineering-sync"]) expect((await sam.request.get(path)).status(), path).toBe(403);
});

test("every page loads for an administrator with a full season", async ({ admin }) => {
  for (const [path, heading] of [["/operations", "Ready operations"], ["/finishing", "Finishing"], ["/production", "Production requirements"],
    ["/qc", "Quality control"], ["/admin", "Access control"], ["/admin/sync", "Onshape sync review"], ["/preferences", "Preferences"]]) {
    await admin.goto(path);
    await expect(admin.getByRole("heading", { name: heading, level: 1 }), path).toBeVisible();
    await expect(admin.getByText(/Couldn.t load/), path).toHaveCount(0);
  }
});
