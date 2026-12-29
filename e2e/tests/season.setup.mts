import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, runState, statePath, type RunState } from "../support/fixtures.mts";
import { test as setup } from "@playwright/test";
import { applySync, buildSeason, createAccount, partFor, seasonPayload, uploadFile } from "../support/season.mts";

const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
const STEP = "ISO-10303-21;\nHEADER;\nFILE_NAME('sample');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;";

async function attach(part: string, kind: "drawing-pdf" | "step", content: string) {
  const [extension, type] = kind === "step" ? ["step", "application/step"] : ["pdf", "application/pdf"];
  const text = `${content}\n% ${part}\n`;
  const sha256 = createHash("sha256").update(text).digest("hex");
  const path = `sha256/${sha256.slice(0, 2)}/${sha256}.${extension}`;
  await uploadFile(path, text, type);
  return { part_number: part, kind, export_key: sha256, files: [{ sha256, storage_bucket: "manufacturing-files", storage_path: path,
    source_url: `https://cad.example.test/${part}/${kind}`, source_metadata: {}, original_name: `${part}_RevA.${extension}`,
    content_type: type, byte_size: Buffer.byteLength(text), verified_at: new Date().toISOString() }] };
}

setup.describe.configure({ mode: "serial" });

setup("sync a new season and create the shop's accounts", async () => {
  // Four base-36 characters of the clock: unique per run, and short enough to read in a part number.
  const run = Math.floor(Date.now() / 1000).toString(36).slice(-4).toUpperCase();
  const files = partFor(run, "files");
  await applySync(seasonPayload(buildSeason(run).roots, [await attach(files, "drawing-pdf", PDF), await attach(files, "step", STEP)]));
  const admin = await createAccount(run, "Avery", "admin");
  const sam = await createAccount(run, "Sam", "machinist");
  const riley = await createAccount(run, "Riley", "machinist");
  mkdirSync("e2e/.output", { recursive: true });
  writeFileSync(statePath("run"), JSON.stringify({ run, accounts: { admin, sam, riley } } satisfies RunState, null, 2));
});

for (const role of ["admin", "sam", "riley"] as const) {
  setup(`sign in as ${role}`, async ({ page }) => {
    const account = runState().accounts[role];
    await page.goto("/login");
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/operations$/);
    await page.context().storageState({ path: statePath(role) });
  });
}
