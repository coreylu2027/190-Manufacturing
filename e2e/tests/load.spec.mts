import type { Page } from "@playwright/test";
import type { OperationsResponse } from "../../lib/types";
import { expect, runState, test } from "../support/fixtures.mts";

// Every write reads the whole shop, so a local database holding many test seasons is slower than a real one.
const claim = (page: Page, id: number, quantity: number) =>
  page.request.patch(`/api/operations/${id}`, { data: { action: "claim", quantity }, timeout: 40_000 });

async function unclaimedWork(page: Page) {
  const { operations } = await (await page.request.get("/api/operations")).json() as OperationsResponse;
  // The Shooter, Elevator and Climber parts, which no other test touches.
  return operations.filter((operation) => new RegExp(`^P-190A-27${runState().run}-[567]\\d\\d$`).test(operation.partNumber)
    && operation.status === "Ready" && operation.availableQuantity === operation.taskQuantity);
}

test("a meeting's worth of simultaneous claims on different parts all succeed", async ({ admin, sam, riley }) => {
  const people = [admin, sam, riley];
  const targets = (await unclaimedWork(admin)).slice(0, 15);
  expect(targets).toHaveLength(15);
  const responses = await Promise.all(targets.map((operation, index) => claim(people[index % 3], operation.id, operation.taskQuantity)));
  expect(responses.map((response) => response.status())).toEqual(targets.map(() => 200));
});

test("simultaneous claims on one part never hand out more than exist", async ({ admin, sam, riley }) => {
  const target = (await unclaimedWork(admin)).at(-1)!;
  const responses = await Promise.all([admin, sam, riley].map((page) => claim(page, target.id, target.taskQuantity)));
  expect(responses.map((response) => response.status()).sort()).toEqual([200, 409, 409]);
  const refused = await responses.find((response) => response.status() === 409)!.json() as { error: string };
  expect(refused.error).not.toContain("Refresh and try again");
});
