// A synthetic robot season, shaped like the Onshape sync's payload. All names
// and numbers are invented; this repository is public, so never paste real
// BOM data, names or emails here.
import { randomUUID } from "node:crypto";
import type { SyncPayload, SyncReviewRobot } from "../../lib/engineering-sync-review.ts";
import { psql, stackEnv } from "./stack.mts";

type Finish = "None" | "Red" | "Black";
export interface SeasonPart { number: string; name: string; material: string; quantity: number; machines: string[]; finishing: Finish; revision?: string }
export interface SeasonRoot { number: string; document: string; name: string; revision: string; parts: SeasonPart[] }
export interface Season { run: string; roots: SeasonRoot[] }
export interface Account { id: string; email: string; password: string; name: string }

/** Parts that individual tests own, so tests can run in any order without sharing state. */
const SCENARIO_PARTS = {
  claim: ["Bearing block", "6061-T6", 4, ["Milling Machine"], "None"],
  route: ["Gearbox side plate", "6061-T6", 2, ["Haas CNC", "Threaded Insert"], "Red"],
  reject: ["Roller hub", "7075", 6, ["Lathe"], "None"],
  steal: ["Chain tensioner", "6061-T6", 3, ["Milling Machine"], "None"],
  print: ["Camera shroud", "PLA-CF", 2, ["Bambu 3D Printer"], "None"],
  finish: ["Bumper bracket", "6061-T6", 2, ["Bandsaw"], "Black"],
  force: ["Pit spare gusset", "6061-T6", 2, ["Shop Sabre CNC"], "None"],
  notes: ["Encoder mount", "Onyx", 1, ["Markforged 3D Printer"], "None"],
  files: ["Swerve top plate", "6061-T6", 4, ["Haas CNC"], "Black"],
  bulkA: ["Spacer 0.25", "Delrin", 8, ["Lathe"], "None"],
  bulkB: ["Spacer 0.50", "Delrin", 8, ["Lathe"], "None"],
  bulkC: ["Spacer 0.75", "Delrin", 8, ["Lathe"], "None"],
  phone: ["Hex shaft", "7075", 2, ["Lathe"], "None"],
  live: ["Pulley flange", "Delrin", 2, ["Lathe"], "None"],
  assign: ["Idler shaft", "7075", 5, ["Lathe"], "None"],
  assignA: ["Shim 0.10", "Delrin", 3, ["Lathe"], "None"],
  assignB: ["Shim 0.20", "Delrin", 3, ["Lathe"], "None"],
} as const satisfies Record<string, readonly [string, string, number, readonly string[], Finish]>;
export type Scenario = keyof typeof SCENARIO_PARTS;
const SCENARIOS = Object.keys(SCENARIO_PARTS) as Scenario[];

const SUBSYSTEMS = ["Drivetrain", "Intake", "Indexer", "Shooter", "Elevator", "Climber", "Electronics"];
const ROUTES: readonly (readonly [string[], string, Finish])[] = [
  [["Haas CNC"], "6061-T6", "Black"], [["Shop Sabre CNC"], "6061-T6", "Red"], [["Milling Machine"], "6061-T6", "None"],
  [["Lathe"], "7075", "None"], [["Bambu 3D Printer"], "PLA-CF", "None"], [["Bandsaw", "Drill Press"], "6061-T6", "None"],
  [["Haas CNC", "Tapping"], "7075", "None"], [["Markforged 3D Printer", "Threaded Insert"], "Onyx", "None"],
  [["Shop Sabre CNC", "Countersinking", "Bending"], "5052", "Black"], [["Sander"], "Polycarbonate", "None"],
];
const NOUNS = ["plate", "bracket", "gusset", "hub", "standoff", "mount", "cover", "clamp", "guide", "tube"];

/** The part number a scenario owns in a given run. */
export const partFor = (run: string, scenario: Scenario) => `P-190A-27${run}-${String(100 + SCENARIOS.indexOf(scenario))}`;

export function buildSeason(run: string, partsPerRoot = 18): Season {
  const scenarios = SCENARIOS.map((scenario): SeasonPart => {
    const [name, material, quantity, machines, finishing] = SCENARIO_PARTS[scenario];
    return { number: partFor(run, scenario), name, material, quantity, machines: [...machines], finishing };
  });
  const roots = SUBSYSTEMS.map((name, index): SeasonRoot => ({
    number: `A-190A-27${run}-${index}00`, document: `A-27C-${run}-${index + 1}`, name, revision: "A",
    parts: Array.from({ length: partsPerRoot }, (_, part): SeasonPart => {
      const [machines, material, finishing] = ROUTES[(part + index) % ROUTES.length];
      return { number: `P-190A-27${run}-${index + 2}${String(part).padStart(2, "0")}`, name: `${name} ${NOUNS[part % NOUNS.length]} ${part + 1}`,
        material, quantity: 1 + (part * 7 + index) % 8, machines: [...machines], finishing };
    }),
  }));
  roots[0].parts.unshift(...scenarios);
  return { run, roots };
}

type FileGroup = { part_number: string; kind: "drawing-pdf" | "step"; export_key: string; files: Record<string, unknown>[] };

/** The payload OnshapeToSupabase.py builds: engineering columns only, keyed the same way. */
export function seasonPayload(roots: SeasonRoot[], attachments: FileGroup[] = []): SyncPayload {
  const requirements: Record<string, unknown>[] = [], operations: Record<string, unknown>[] = [], finishing: Record<string, unknown>[] = [];
  const parts = new Map<string, Record<string, unknown>>();
  for (const root of roots) for (const part of root.parts) {
    const revision = part.revision ?? "A";
    const key = `${root.number}|${revision}|${root.number}|${part.number}|default|v2`;
    const [op1 = null, op2 = null, op3 = null, op4 = null] = part.machines;
    requirements.push({ production_key: key, part_number: part.number, assembly_number: root.number, source_root: root.number,
      source_assembly_revision: root.revision, required_part_revision: revision, configuration: "default", required_quantity: part.quantity,
      bom_positions: "1", onshape_url: `https://cad.example.test/${part.number}`, source_document: root.document, finishing: part.finishing,
      machine_op1: op1, machine_op2: op2, machine_op3: op3, machine_op4: op4, active_in_bom: true });
    part.machines.forEach((machine, index) => operations.push({ operation_key: `${key}|OP${index + 1}`, production_key: key,
      operation_number: `OP${index + 1}`, machine, active_in_routing: true, work_type: "Manufacturing" }));
    if (part.finishing !== "None") finishing.push({ production_key: key, color: part.finishing, required_quantity: part.quantity, active: true });
    parts.set(part.number, { part_number: part.number, name: part.name, material: part.material, revision, active: true });
  }
  return {
    assemblies: roots.map((root) => ({ assembly_number: root.number, subsystem_name: root.name, active: true,
      sync_schema_version: "supabase-engineering-v2", latest_released_revision: root.revision, integration_status: "Not Compared",
      discovery_master: "", onshape_url: `https://cad.example.test/${root.number}` })),
    parts: [...parts.values()], requirements, operations, finishing, attachments,
    synced_roots: roots.map((root) => root.number), discovered_roots: roots.map((root) => root.number), discovery_master: "",
    discovery_complete: true, cad_synced: attachments.length > 0, warnings: [], source_rows: requirements.length, file_groups_cached: 0,
  } as unknown as SyncPayload;
}

/** Calls an engineering-sync RPC over PostgREST with the server key, exactly as the Python sync does. */
async function syncRpc<T>(name: string, body: unknown): Promise<T> {
  const { url, secretKey } = stackEnv();
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(body),
    headers: { apikey: secretKey, "Content-Type": "application/json", ...(secretKey.startsWith("sb_") ? {} : { Authorization: `Bearer ${secretKey}` }) } });
  if (!response.ok) throw new Error(`${name} failed (${response.status}): ${await response.text()}`);
  return await response.json().catch(() => null) as T;
}

async function beginRun() {
  const id = randomUUID();
  await syncRpc("manufacturing_begin_engineering_sync", { p_run_id: id, p_run_url: "https://example.test/run" });
  return id;
}

/** Commits a payload directly, the way pre-review syncs did. */
export async function applySync(payload: SyncPayload) {
  const result = await syncRpc<{ status: string; error?: string }>("manufacturing_apply_engineering_sync", { p_run_id: await beginRun(), p_payload: payload });
  if (result.status !== "success") throw new Error(`Season sync ${result.status}: ${result.error ?? JSON.stringify(result)}`);
}

/** Stages a payload for administrator review and returns the proposal's ID. */
export async function stageSync(payload: SyncPayload, label: string, robots: SyncReviewRobot[] = []) {
  const id = await beginRun();
  const result = await syncRpc<{ status: string }>("manufacturing_stage_engineering_sync", { p_run_id: id, p_payload: payload, p_details: { label, robots } });
  if (result.status !== "staged") throw new Error(`Season staging returned ${JSON.stringify(result)}`);
  return id;
}

export async function uploadFile(path: string, content: string, type: string) {
  const { url, secretKey } = stackEnv();
  const response = await fetch(`${url}/storage/v1/object/manufacturing-files/${path}`, { method: "POST", body: content,
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": type, "x-upsert": "true" } });
  if (!response.ok) throw new Error(`Upload failed (${response.status}): ${await response.text()}`);
}

/** Creates a confirmed account; an approved one also gets its shop name and role. */
export async function createAccount(run: string, firstName: string, role: "admin" | "machinist" | null): Promise<Account> {
  const { url, secretKey } = stackEnv();
  const account = { email: `${firstName.toLowerCase()}.${run.toLowerCase()}@frc190.test`, password: `e2e-${randomUUID()}`,
    // Shop names are unique across accounts and take letters only, so spell the run in letters.
    name: `${firstName}${run.toLowerCase().replace(/\d/g, (digit) => "abcdefghij"[Number(digit)])} T.` };
  const response = await fetch(`${url}/auth/v1/admin/users`, { method: "POST",
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email: account.email, password: account.password, email_confirm: true, user_metadata: { full_name: account.name } }) });
  if (!response.ok) throw new Error(`Creating ${firstName} failed (${response.status}): ${await response.text()}`);
  const { id } = await response.json() as { id: string };
  if (role) psql(`update public.profiles set approved = true, role = '${role}', display_name = '${account.name}' where id = '${id}'`);
  return { id, ...account };
}
