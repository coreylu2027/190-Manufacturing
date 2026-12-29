import { choose, expect, filterTo, openWorkspace, operationsFor, rowButton, runState, test, toast, work } from "../support/fixtures.mts";
import { psql } from "../support/stack.mts";

test("claim part of a batch, release one, and complete the rest", async ({ sam, part }) => {
  const number = part("claim");
  await openWorkspace(sam, "/operations", number);
  await rowButton(sam, number, "Claim").click();
  await sam.getByRole("dialog").getByRole("button", { name: /^Claim/ }).click();
  await sam.getByLabel("Number of parts").fill("3");
  await sam.getByRole("dialog", { name: "Claim parts" }).getByRole("button", { name: "Claim", exact: true }).click();
  await expect(toast(sam, "Parts claimed")).toBeVisible();

  await sam.getByRole("button", { name: "Release claim" }).click();
  await sam.getByLabel("Number of parts").fill("1");
  await sam.getByRole("button", { name: "Release", exact: true }).click();
  await expect(toast(sam, "Claim released")).toBeVisible();

  await sam.getByRole("button", { name: "Mark complete" }).click();
  await expect(sam.getByLabel("Number of parts")).toHaveValue("2");
  await sam.getByRole("dialog", { name: "Mark parts complete" }).getByRole("button", { name: "Complete", exact: true }).click();
  await expect(toast(sam, "Parts marked complete")).toBeVisible();
  const [operation] = await operationsFor(sam, number);
  expect(operation).toMatchObject({ claimedQuantity: 0, completedQuantity: 2, availableQuantity: 2 });
});

test("a part travels CAM, machining, QC, powder coat, inserts, and onto the robot", async ({ sam, admin, part }) => {
  test.slow();
  const number = part("route");
  const [cam, haas, insert] = await operationsFor(sam, number);
  expect([cam, haas, insert].map(({ workType, machine, status }) => [workType, machine, status])).toEqual([
    ["CAM", "Haas CNC", "Ready"], ["Manufacturing", "Haas CNC", "Planned"], ["Manufacturing", "Threaded Insert", "Planned"]]);
  const early = await sam.request.patch(`/api/operations/${haas.id}`, { data: { action: "claim", quantity: 1 } });
  expect(early.status(), "machining waits for CAM").toBe(409);

  await work(sam, cam, ["claim"]);
  await openWorkspace(sam, "/operations", number);
  await sam.getByRole("button", { name: "My work" }).click();
  await rowButton(sam, number, "Open").click();
  await sam.getByRole("button", { name: "Mark complete" }).click();
  await sam.getByLabel(/Shared-drive program path/).fill("\\\\shop\\cam\\gearbox.nc");
  await sam.getByRole("button", { name: "Complete CAM" }).click();
  await expect.poll(async () => (await operationsFor(sam, number))[1]).toMatchObject({ status: "Ready", camDependency: { programPath: "\\\\shop\\cam\\gearbox.nc" } });
  await work(sam, haas);

  await openWorkspace(admin, "/qc", number);
  await rowButton(admin, number, "Review").click();
  await admin.getByRole("dialog").getByRole("button", { name: "Pass QC" }).click();
  await expect(toast(admin, "Quality check passed")).toBeVisible();
  const onRobot = () => sam.request.patch(`/api/requirements/${haas.requirementId}/location`, { data: { location: "On Robot" } });
  expect((await onRobot()).status(), "On Robot waits for finishing").toBe(409);

  await openWorkspace(sam, "/finishing", number);
  await rowButton(sam, number, "Claim").click();
  await sam.getByRole("dialog").getByRole("button", { name: /Claim/ }).click();
  await sam.getByRole("dialog").getByRole("button", { name: /complete/i }).click();
  await expect.poll(async () => (await operationsFor(sam, number))[2].status).toBe("Ready");

  await work(sam, insert);
  await expect.poll(async () => (await operationsFor(sam, number))[0].requirementStatus).toBe("Complete");
  expect((await onRobot()).status()).toBe(200);
  await openWorkspace(admin, "/production", number);
  await rowButton(admin, number, "More details").click();
  await expect(admin.getByRole("dialog").getByText("On Robot", { exact: true }).first()).toBeVisible();
});

test("failing QC returns only the rejected parts to the lathe", async ({ sam, admin, part }) => {
  const number = part("reject");
  await work(sam, (await operationsFor(sam, number))[0]);
  await openWorkspace(admin, "/qc", number);
  await rowButton(admin, number, "Review").click();
  await admin.getByRole("dialog").getByRole("button", { name: "Fail QC" }).click();
  await admin.getByLabel("Rejected parts").fill("2");
  await admin.getByLabel("Failure reason").fill("Bore 0.004 oversize");
  await admin.getByRole("button", { name: "Reject and restart route" }).click();
  await expect(toast(admin, "2 part(s) returned to OP1")).toBeVisible();
  const [reopened] = await operationsFor(sam, number);
  expect(reopened).toMatchObject({ completedQuantity: 4, availableQuantity: 2, lastQualityFailure: { notes: "Bore 0.004 oversize" } });

  await work(sam, { ...reopened, taskQuantity: 2 });
  expect((await operationsFor(sam, number))[0].requirementStatus).toBe("Ready for QC");
});

test("stealing a claim transfers it and alerts the previous machinist", async ({ sam, riley, part }) => {
  const number = part("steal");
  await work(riley, (await operationsFor(riley, number))[0], ["claim"]);
  await riley.goto("/operations");
  await openWorkspace(sam, "/operations", number);
  await sam.getByRole("button", { name: "All operations" }).click();
  await rowButton(sam, number, "Steal").click();
  await sam.getByRole("button", { name: "Steal production requirement" }).click();
  await sam.getByRole("button", { name: "Yes, steal requirement" }).click();
  await expect(toast(sam, "Production requirement stolen: 3 parts")).toBeVisible();
  const alert = riley.getByRole("dialog", { name: "Your production requirement was stolen" });
  await expect(alert).toContainText(number);
  await alert.getByRole("button", { name: "Acknowledge" }).click();
  await expect(alert).toBeHidden();
});

test("an admin assigns part of a batch and the machinist is alerted live", async ({ admin, riley, part }) => {
  const number = part("assign");
  await openWorkspace(riley, "/operations", number);
  await openWorkspace(admin, "/operations", number);
  await rowButton(admin, number, "Claim").click();
  await admin.getByRole("button", { name: "Assign to someone" }).click();
  const dialog = admin.getByRole("dialog", { name: `Assign ${number}` });
  await choose(admin, dialog.getByRole("combobox"), runState().accounts.riley.name);
  await dialog.getByLabel("Number of parts").fill("3");
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(toast(admin, `Assigned ${number} to ${runState().accounts.riley.name}`)).toBeVisible();

  const alert = riley.getByRole("dialog", { name: "You were assigned a part" });
  await expect(alert).toContainText(`3 parts of ${number}`);
  await alert.getByRole("button", { name: "Acknowledge" }).click();
  await expect(alert).toBeHidden();
  await riley.getByRole("button", { name: "My work" }).click();
  await expect(riley.getByRole("row").filter({ hasText: number })).toBeVisible();
  const [operation] = await operationsFor(riley, number);
  expect(operation).toMatchObject({ claimedQuantity: 3, availableQuantity: 2, allocations: [{ userId: runState().accounts.riley.id, claimed: 3 }] });
});

test("a bulk assignment claims every part, sends one alert, and is refused to machinists", async ({ admin, sam, part }) => {
  const numbers = [part("assignA"), part("assignB")];
  const operations = (await Promise.all(numbers.map((number) => operationsFor(admin, number)))).flat();
  const assigneeId = runState().accounts.sam.id;
  const data = { work: "operations", assigneeId, items: operations.map(({ id, taskQuantity }) => ({ id, quantity: taskQuantity })) };
  expect((await sam.request.post("/api/admin/assignments", { data })).status()).toBe(403);

  await sam.goto("/operations");
  await openWorkspace(admin, "/operations", numbers[0]);
  for (const number of numbers) {
    await filterTo(admin, number);
    await admin.getByRole("row").filter({ hasText: number }).getByRole("checkbox").check();
  }
  await admin.getByRole("button", { name: "More bulk actions" }).click();
  await admin.getByRole("menuitem", { name: "Bulk assign (2)" }).click();
  const dialog = admin.getByRole("dialog", { name: "Assign 2 jobs" });
  await choose(admin, dialog.getByRole("combobox"), runState().accounts.sam.name);
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(toast(admin, "Assigned 2 jobs to")).toBeVisible();
  const alert = sam.getByRole("dialog", { name: "You were assigned 2 jobs" });
  for (const number of numbers) await expect(alert).toContainText(number);
  await alert.getByRole("button", { name: "Acknowledge" }).click();
  await expect(alert).toBeHidden();
  for (const number of numbers) expect((await operationsFor(sam, number))[0]).toMatchObject({ claimedQuantity: 3, availableQuantity: 0 });
});

test("claiming a print records which printer has it", async ({ sam, part }) => {
  const number = part("print");
  await openWorkspace(sam, "/operations", number);
  await rowButton(sam, number, "Claim").click();
  await sam.getByRole("dialog").getByRole("button", { name: /^Claim/ }).click();
  const dialog = sam.getByRole("dialog", { name: "Claim parts" });
  await choose(sam, dialog.getByRole("combobox"), "Bambu H2D");
  await dialog.getByRole("button", { name: "Claim", exact: true }).click();
  await expect(toast(sam, "Parts claimed")).toBeVisible();
  expect((await operationsFor(sam, number))[0]).toMatchObject({ storageLocation: "Bambu H2D", claimedQuantity: 2 });
});

test("undoing a QC pass after finishing resets the finishing job", async ({ sam, admin, part }) => {
  const number = part("finish");
  const [saw] = await operationsFor(sam, number);
  await work(sam, saw);
  expect((await admin.request.patch(`/api/admin/qc/${saw.requirementId}`, { data: { result: "passed", notes: "" } })).status()).toBe(200);
  const job = async () => ((await (await sam.request.get("/api/fabrication")).json()).jobs as { id: number; partNumber: string; status: string }[])
    .find((candidate) => candidate.partNumber === number)!;
  const { id } = await job();
  for (const action of ["claim", "complete"]) expect((await sam.request.patch(`/api/fabrication/${id}`, { data: { action } })).status(), action).toBe(200);
  expect((await job()).status).toBe("Complete");

  await openWorkspace(admin, "/qc", number);
  await choose(admin, admin.getByRole("combobox").first(), "QC passed");
  await rowButton(admin, number, "Open").click();
  await admin.getByRole("dialog").getByRole("button", { name: "Undo QC pass" }).click();
  await admin.getByRole("dialog", { name: "Undo QC pass and reset finishing?" }).getByRole("button", { name: "Undo QC pass" }).click();
  await expect(toast(admin, "QC pass undone")).toBeVisible();
  expect((await job()).status).toBe("Planned");
});

test("an administrator can force an unfinished part through QC", async ({ admin, part }) => {
  const number = part("force");
  await admin.goto("/qc");
  await admin.getByRole("button", { name: "Force QC unfinished part" }).click();
  await admin.getByPlaceholder("Part number, name, assembly, or production key").fill(number);
  await admin.getByRole("dialog", { name: "Force QC for unfinished parts" }).getByRole("button", { name: "Force QC" }).click();
  await admin.getByRole("button", { name: "Force complete & pass QC" }).click();
  await expect(toast(admin, "QC passed")).toBeVisible();
  expect((await operationsFor(admin, number)).map((operation) => operation.status)).toEqual(["Complete", "Complete"]);
});

test("production notes are shared and kept in the part's history", async ({ sam, riley, part }) => {
  const number = part("notes");
  const [{ requirementId }] = await operationsFor(sam, number);
  expect((await sam.request.put(`/api/requirements/${requirementId}/notes`, { data: { notes: "Print flat side down" } })).status()).toBe(200);
  await openWorkspace(riley, "/production", number);
  await rowButton(riley, number, "More details").click();
  await expect(riley.getByRole("dialog").getByText("Print flat side down").first()).toBeVisible();
  const history = await riley.request.get(`/api/requirements/${requirementId}/history`);
  expect(await history.text()).toContain("Print flat side down");
});

test("drawings and STEP files download under their Onshape names", async ({ sam, part }) => {
  const number = part("files");
  const [operation] = await operationsFor(sam, number);
  for (const [kind, type, extension] of [["drawing-pdf", "application/pdf", "pdf"], ["step", "application/step", "step"]]) {
    const response = await sam.request.get(`/api/operations/${operation.id}/files/${kind}`);
    expect(response.status(), kind).toBe(200);
    expect(response.headers()["content-type"]).toContain(type);
    expect(response.headers()["content-disposition"]).toContain(`${number}_RevA.${extension}`);
  }
  await openWorkspace(sam, "/production", number);
  await rowButton(sam, number, "More details").click();
  await expect(sam.getByRole("dialog").getByText("A 3D preview is not available for this part yet.")).toBeVisible();
});

test("bulk claim a run of spacers", async ({ sam, part }) => {
  const numbers = (["bulkA", "bulkB", "bulkC"] as const).map(part);
  await openWorkspace(sam, "/operations", numbers[0]);
  for (const number of numbers) {
    await filterTo(sam, number);
    await sam.getByRole("row").filter({ hasText: number }).getByRole("checkbox").check();
  }
  await sam.getByRole("button", { name: "Bulk claim (3)" }).click();
  await sam.getByRole("dialog", { name: "Claim 3 operations?" }).getByRole("button", { name: /Claim/ }).click();
  await expect(toast(sam, "across 3 operations")).toBeVisible();
  for (const number of numbers) expect((await operationsFor(sam, number))[0]).toMatchObject({ claimedQuantity: 8 });
});

test("a ticked row stays ticked when the list changes at the same moment", async ({ riley, part }) => {
  await openWorkspace(riley, "/operations", part("notes"));
  // Tick and search in one task: the grid reports the tick only after the rows are replaced.
  await riley.getByRole("row").filter({ hasText: part("notes") }).getByRole("checkbox").evaluate((box: HTMLElement, search) => {
    box.click();
    const input = document.querySelector<HTMLInputElement>('input[placeholder^="Search part"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, search);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, part("files"));
  await expect(rowButton(riley, part("files"), "Claim")).toBeVisible();
  await expect(riley.getByRole("button", { name: "Bulk claim (1)" })).toBeVisible();
});

test("another person's claim appears without refreshing", async ({ sam, riley, part }) => {
  const number = part("live");
  await openWorkspace(sam, "/operations", number);
  await expect(rowButton(sam, number, "Claim")).toBeVisible();
  await work(riley, (await operationsFor(riley, number))[0], ["claim"]);
  await expect(rowButton(sam, number, "Steal")).toBeVisible();
});

test("an alert sent while the page is still loading is not lost", async ({ riley }) => {
  const { accounts, run } = runState();
  const connected = new Promise<void>((resolve) => riley.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => {
    if (String(payload).includes("Subscribed to PostgreSQL")) resolve();
  })));
  // The first read misses the alert, then arrives only after live updates have connected.
  await riley.route("**/api/notifications", async (route) => {
    const response = await route.fetch();
    psql(`insert into public.notifications(recipient_id, type, title, message) values ('${accounts.riley.id}', 'e2e', 'Late alert ${run}', 'Sent during loading')`);
    await connected;
    await route.fulfill({ response });
  }, { times: 1 });
  await riley.goto("/production");
  const alert = riley.getByRole("dialog", { name: `Late alert ${run}` });
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Acknowledge" }).click();
  await expect(alert).toBeHidden();
});
