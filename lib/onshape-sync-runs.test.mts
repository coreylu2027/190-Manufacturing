import assert from "node:assert/strict";
import test from "node:test";

import { groupSyncRoots } from "./engineering-sync-review.ts";
import { latestSyncRun, startSyncRun } from "./onshape-sync-runs.ts";
import { parseSyncRobot } from "./sync-robots.ts";

const TOKEN = "fixture-token", env = { GITHUB_SYNC_TOKEN: TOKEN, GITHUB_SYNC_REPOSITORY: "team/app" };
const ACTIONS = "https://api.github.com/repos/team/app/actions/workflows/onshape-sync.yml";

function github(status: number, body: unknown = null) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, request };
}

test("starting a sync runs the workflow on main for every robot or the ones chosen", async () => {
  for (const [robots, input] of [["all", "all"], [["one", "two"], "one,two"]] as const) {
    const { calls, request } = github(204);
    await startSyncRun(robots as "all" | string[], env, request);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${ACTIONS}/dispatches`);
    assert.equal(calls[0].init.method, "POST");
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { ref: "main", inputs: { robots: input } });
  }
});

test("the latest run skips dry runs and reports how it went", async () => {
  const run = (overrides: object) => ({ id: 1, status: "completed", conclusion: "success", html_url: "https://github.test/1", run_started_at: "2026-12-22T17:00:00Z", display_title: "Onshape sync", ...overrides });
  const latest = (...runs: object[]) => latestSyncRun(env, github(200, { workflow_runs: runs }).request);
  assert.equal(await latest(), null);
  assert.equal(await latest(run({ display_title: "Onshape sync (dry run)" })), null);
  assert.deepEqual(await latest(run({ id: 2, status: "in_progress", conclusion: null, display_title: "Onshape sync (dry run)" }), run({})),
    { id: 1, state: "succeeded", url: "https://github.test/1", startedAt: "2026-12-22T17:00:00Z" });
  for (const status of ["queued", "pending", "waiting", "in_progress"]) assert.equal((await latest(run({ status, conclusion: null })))?.state, "active");
  for (const conclusion of ["failure", "cancelled", "timed_out"]) assert.equal((await latest(run({ conclusion })))?.state, "failed");
});

test("setup problems say what to fix and never include the token", async () => {
  await assert.rejects(startSyncRun("all", {}, github(204).request), { status: 503, message: /Add GITHUB_SYNC_TOKEN/ });
  for (const [status, message] of [[401, /expired/], [403, /read and write access to Actions/], [404, /team\/app/], [422, /turned on/], [500, /500/]] as const) {
    await assert.rejects(startSyncRun("all", env, github(status, { message: TOKEN }).request), (error: Error & { status: number }) =>
      error.status === 502 && message.test(error.message) && !error.message.includes(TOKEN));
  }
  await assert.rejects(latestSyncRun(env, (async () => { throw new Error(TOKEN); }) as typeof fetch), { status: 502, message: /didn't respond/ });
});

const LINK = "https://frc190.onshape.com/documents/a1/w/b1/e/c1";
const parse = (input: Partial<Record<"name" | "prefixes" | "links", string>>) => parseSyncRobot({ name: "2027 V1", prefixes: "P-190B-27", links: LINK, ...input });

test("typed robot settings are split, tidied, and deduplicated", () => {
  assert.deepEqual(parse({ name: " 2027 V1 ", prefixes: "P-190B-27, P-190B-26\nP-190B-27",
    links: `${LINK}?renderMode=0&uiState=abc\n\n${LINK},https://cad.onshape.com/documents/A2/w/b2/e/c2/?configuration=Size%3DBig` }),
  { settings: { name: "2027 V1", prefixes: ["P-190B-27", "P-190B-26"], links: [LINK, "https://cad.onshape.com/documents/a2/w/b2/e/c2?configuration=Size%3DBig"] } });
});

test("settings the sync could not use are refused with a reason", () => {
  for (const [input, reason] of [
    [{ name: " " }, /name/], [{ name: "A, B" }, /commas/], [{ prefixes: " ," }, /prefixes/], [{ prefixes: "P_190" }, /P_190/], [{ links: "" }, /links/],
    [{ links: "https://example.com/documents/a1/w/b1/e/c1" }, /isn’t an Onshape link/], [{ links: "https://evil-onshape.com/documents/a1/w/b1/e/c1" }, /isn’t an Onshape link/],
    [{ links: "https://cad.onshape.com@example.com/documents/a1/w/b1/e/c1" }, /isn’t an Onshape link/], [{ links: "http://cad.onshape.com/documents/a1/w/b1/e/c1" }, /isn’t an Onshape link/],
    [{ links: "frc190.onshape.com" }, /isn’t an Onshape link/], [{ links: "https://cad.onshape.com/documents/a1" }, /assembly tab/], [{ links: LINK.replace("/w/", "/v/") }, /saved version/],
  ] as const) {
    const result = parse(input);
    assert.ok("error" in result && reason.test(result.error), JSON.stringify([input, result]));
  }
});

test("reviewed roots are grouped by robot, with the rest unnamed", () => {
  const root = (number: string) => ({ root: number, name: "", before: null, after: "A", changes: 1 });
  const names = (groups: ReturnType<typeof groupSyncRoots>) => groups.map(({ name, roots }) => [name, roots.map(({ root }) => root)]);
  const roots = [root("A-1"), root("A-2"), root("A-3")];
  assert.deepEqual(names(groupSyncRoots(roots, [{ name: "Old", roots: ["A-1"] }, { name: "Failed", roots: ["A-9"] }, { name: "New", roots: ["A-3"] }])),
    [["Old", ["A-1"]], ["New", ["A-3"]], [null, ["A-2"]]]);
  assert.deepEqual(names(groupSyncRoots(roots)), [[null, ["A-1", "A-2", "A-3"]]]);
});
