// Starts and checks the Onshape sync, which runs on GitHub Actions
// (.github/workflows/onshape-sync.yml). Server-only: it uses a GitHub token.
import { HttpError } from "./http-error.ts";
import type { SyncRun } from "./sync-robots.ts";

const DEFAULT_REPOSITORY = "coreylu2027/190-Manufacturing";
const WORKFLOW = "onshape-sync.yml";
/** Real syncs run only from the default branch. */
const BRANCH = "main";
const TIMEOUT_MS = 10_000;

interface GitHubRun { id: number; status: string; conclusion: string | null; html_url: string; run_started_at: string; display_title: string }
type Env = Record<string, string | undefined>;

async function github(path: string, init: RequestInit, env: Env, request: typeof fetch) {
  const token = env.GITHUB_SYNC_TOKEN?.trim();
  if (!token) throw new HttpError("Sync now isn't set up yet. Add GITHUB_SYNC_TOKEN to the app's server settings.", 503);
  const repository = env.GITHUB_SYNC_REPOSITORY?.trim() || DEFAULT_REPOSITORY;
  let response: Response;
  try {
    response = await request(`https://api.github.com/repos/${repository}/actions/workflows/${WORKFLOW}/${path}`, {
      ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
    });
  } catch {
    throw new HttpError("GitHub didn't respond. Try again in a minute.", 502);
  }
  if (response.ok) return response;
  if (response.status === 401) throw new HttpError("GitHub rejected the sync token. It may have expired; replace GITHUB_SYNC_TOKEN.", 502);
  if (response.status === 403 || response.status === 404) {
    throw new HttpError(`The sync token can't run ${WORKFLOW} in ${repository}. It needs read and write access to Actions there, and the workflow must be on ${BRANCH}.`, 502);
  }
  if (response.status === 422) throw new HttpError(`GitHub refused to start the sync. Check that the current ${WORKFLOW} is on ${BRANCH} and turned on.`, 502);
  throw new HttpError(`GitHub returned an error (${response.status}). Try again in a minute.`, 502);
}

/** The newest sync that isn't a dry run, or null if there has been none lately. */
export async function latestSyncRun(env: Env = process.env, request: typeof fetch = fetch): Promise<SyncRun | null> {
  const response = await github(`runs?branch=${BRANCH}&per_page=20`, {}, env, request);
  const { workflow_runs: runs } = await response.json() as { workflow_runs: GitHubRun[] };
  const run = runs.find((candidate) => !candidate.display_title.endsWith("(dry run)"));
  if (!run) return null;
  const state = run.status !== "completed" ? "active" : run.conclusion === "success" ? "succeeded" : "failed";
  return { id: run.id, state, url: run.html_url, startedAt: run.run_started_at };
}

/** Starts a sync of every robot that is on, or of the given robot IDs. */
export async function startSyncRun(robots: "all" | string[], env: Env = process.env, request: typeof fetch = fetch) {
  await github("dispatches", {
    method: "POST", body: JSON.stringify({ ref: BRANCH, inputs: { robots: robots === "all" ? "all" : robots.join(",") } }),
  }, env, request);
}
