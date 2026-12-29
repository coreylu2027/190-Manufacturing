// The local Supabase stack behind the Playwright suite. Everything here runs
// against Docker containers on this machine; nothing reads .env.local, a linked
// project, or Onshape. Nothing here deletes data either: each run adds its own
// uniquely numbered season, and e2e/README.md gives the command that resets the stack.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SCHEMA_ORDER } from "../../scripts/manufacturing-migration/pglite-fixture.mts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const APP_PORT = 3190;
const APP_URL = `http://localhost:${APP_PORT}`;
const DB_CONTAINER = "supabase_db_frc190-e2e";
const RESET_COMMAND = "npx supabase stop --no-backup --workdir e2e/stack";

function supabase(command: string) {
  // npx is a .cmd shim on Windows, which only runs through a shell. Commands are constants.
  return execFileSync(`npx supabase ${command} --workdir e2e/stack`, { cwd: ROOT, encoding: "utf8", shell: true, stdio: ["ignore", "pipe", "pipe"] });
}

/** Runs SQL inside the e2e database container and returns unaligned, tab-separated rows. */
export function psql(sql: string) {
  const result = spawnSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
    "-v", "ON_ERROR_STOP=1", "-qAt", "-F", "\t"], { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}

/** A dollar-quoted JSON literal, so payloads travel over stdin without escaping. */
export function jsonLiteral(value: unknown) {
  const text = JSON.stringify(value);
  if (text.includes("$e2e$")) throw new Error("Payload contains the quoting tag");
  return `$e2e$${text}$e2e$::jsonb`;
}

export interface StackEnv { url: string; publishableKey: string; secretKey: string }

let cachedEnv: StackEnv | null = null;
export function stackEnv(): StackEnv {
  if (cachedEnv) return cachedEnv;
  const values = Object.fromEntries(supabase("status -o env").split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^([A-Z0-9_]+)="?(.*?)"?$/);
    return match ? [[match[1], match[2]]] : [];
  }));
  const url = values.API_URL;
  if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error(`Refusing a non-local Supabase URL: ${url}`);
  cachedEnv = { url, publishableKey: values.PUBLISHABLE_KEY ?? values.ANON_KEY, secretKey: values.SECRET_KEY ?? values.SERVICE_ROLE_KEY };
  return cachedEnv;
}

function installedFingerprint() {
  try {
    return psql(`select case when to_regnamespace('manufacturing') is null then 'none'
      else coalesce(obj_description(to_regnamespace('manufacturing')::oid, 'pg_namespace'), 'unknown') end`);
  } catch {
    return null; // The container is not running.
  }
}

/** Starts the stack if needed and installs whatever part of the schema it lacks, in the order the production runbook gives. */
export function ensureStack() {
  const files = ["staging/20260905_baserow_snapshot", ...SCHEMA_ORDER].map((file) => ({
    // Git may check files out with either line ending; the fingerprint must not depend on it.
    file, sql: readFileSync(new URL(`../../supabase/${file}.sql`, import.meta.url), "utf8").replaceAll("\r\n", "\n"),
  }));
  const fingerprint = (length: number) =>
    `e2e:${createHash("sha256").update(files.slice(0, length).map(({ file, sql }) => `${file}\n${sql}`).join("\n")).digest("hex")}`;
  let installed = installedFingerprint();
  if (installed === null) {
    supabase("start");
    installed = installedFingerprint();
  }
  if (installed === fingerprint(files.length)) return;
  // New migrations at the end of the order apply on top; anything else needs a fresh database.
  const applied = installed === "none" ? 0 : files.findLastIndex((_, index) => installed === fingerprint(index + 1)) + 1;
  if (installed !== "none" && !applied) {
    throw new Error(`The local e2e database has a different schema than supabase/. Reset it with \`${RESET_COMMAND}\`, then run the tests again.`);
  }
  for (const { file, sql } of files.slice(applied)) {
    try {
      psql(sql);
    } catch (error) {
      throw new Error(`supabase/${file}.sql: ${(error as Error).message}`);
    }
  }
  psql(`insert into storage.buckets(id, name, public) values('manufacturing-files', 'manufacturing-files', false) on conflict do nothing;
    update manufacturing.write_control set enabled = true;
    comment on schema manufacturing is '${fingerprint(files.length)}';
    notify pgrst, 'reload schema';`);
}

/**
 * The app's environment under test. Next.js never overrides variables that are
 * already set, so the blanks keep a developer's .env.local from sending test
 * activity to the team's Slack or email, or starting a real Onshape sync.
 */
export function appEnv(): Record<string, string> {
  const { url, publishableKey, secretKey } = stackEnv();
  return {
    NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey, NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    SUPABASE_SECRET_KEY: secretKey, SUPABASE_SERVICE_ROLE_KEY: "", NEXT_PUBLIC_APP_URL: APP_URL, INITIAL_ADMIN_EMAILS: "",
    SLACK_WEBHOOK_URL: "", RESEND_API_KEY: "", NOTIFICATION_EMAIL_FROM: "", NOTIFICATION_WEBHOOK_SECRET: "",
    GITHUB_SYNC_TOKEN: "",
  };
}
