import { readFileSync } from "node:fs";
import { expect, test as base, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import type { ManufacturingOperation, OperationsResponse } from "../../lib/types";
import { partFor, type Account, type Scenario } from "./season.mts";

export type Role = "admin" | "sam" | "riley";
export interface RunState { run: string; accounts: Record<Role, Account> }

export const statePath = (name: string) => `e2e/.output/${name}.json`;
export const runState = (): RunState => JSON.parse(readFileSync(statePath("run"), "utf8"));

/** Failed responses that tests provoke on purpose, and Vercel's scripts, which exist only on Vercel. */
const EXPECTED_ERRORS = /Failed to load resource|\/_vercel\//;

interface Fixtures {
  /** Options every signed-in page shares with the project, such as the phone viewport. */
  device: BrowserContextOptions;
  browserErrors: string[];
  part: (scenario: Scenario) => string;
  admin: Page; sam: Page; riley: Page;
}

async function signedInPage(role: Role, browser: Browser, device: BrowserContextOptions, errors: string[], provide: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ ...device, storageState: statePath(role) });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${role}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !EXPECTED_ERRORS.test(message.text() + message.location().url)) errors.push(`${role}: ${message.text()}`);
  });
  await provide(page);
  await context.close();
}

/** Adds a signed-in page per person. Any uncaught or logged browser error fails the test that caused it. */
export const test = base.extend<Fixtures>({
  device: async ({ baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor }, provide) => {
    await provide({ baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });
  },
  browserErrors: async ({}, provide) => {
    const errors: string[] = [];
    await provide(errors);
    expect(errors, "browser errors").toEqual([]);
  },
  part: async ({}, provide) => { const { run } = runState(); await provide((scenario) => partFor(run, scenario)); },
  admin: ({ browser, device, browserErrors }, provide) => signedInPage("admin", browser, device, browserErrors, provide),
  sam: ({ browser, device, browserErrors }, provide) => signedInPage("sam", browser, device, browserErrors, provide),
  riley: ({ browser, device, browserErrors }, provide) => signedInPage("riley", browser, device, browserErrors, provide),
});
export { expect };

/** The API's current view of one part's operations, in route order with CAM first. */
export async function operationsFor(page: Page, partNumber: string): Promise<ManufacturingOperation[]> {
  const response = await page.request.get("/api/operations");
  expect(response.status()).toBe(200);
  const { operations } = await response.json() as OperationsResponse;
  return operations.filter((operation) => operation.partNumber === partNumber)
    .sort((a, b) => a.operationNumber.localeCompare(b.operationNumber) || Number(b.workType === "CAM") - Number(a.workType === "CAM"));
}

/** Claims, and unless told otherwise completes, an operation through the API to set a test's starting point. */
export async function work(page: Page, operation: ManufacturingOperation, actions: readonly ("claim" | "complete")[] = ["claim", "complete"]) {
  for (const action of actions) {
    const response = await page.request.patch(`/api/operations/${operation.id}`, { data: { action, quantity: operation.taskQuantity } });
    expect(response.status(), await response.text()).toBe(200);
  }
}

/** Opens a workspace filtered to one part, once live updates are connected. */
export async function openWorkspace(page: Page, path: string, search: string) {
  await page.goto(path);
  await expect(page.getByText("Live updates")).toBeVisible();
  await filterTo(page, search);
}

/** Filters the open workspace's grid to one part and waits for its rows, if the current view has any. */
export async function filterTo(page: Page, search: string) {
  await page.getByPlaceholder(/^Search part/).fill(search);
  await expect(page.getByText(/\b[0-3] shown/)).toBeVisible();
}

/** The action button in a part's grid row. Filtered-out rows linger while they animate away, so name the part. */
export const rowButton = (page: Page, partNumber: string, name: string) =>
  page.getByRole("row").filter({ hasText: partNumber }).getByRole("button", { name, exact: true });

export const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first();

/** Chooses an option in a Base UI select. */
export async function choose(page: Page, trigger: ReturnType<Page["locator"]>, option: string) {
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
