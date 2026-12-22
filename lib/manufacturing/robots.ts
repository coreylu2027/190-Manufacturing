import type { RobotSummary } from "../types.ts";
import type { NormalizedRow } from "./model.ts";
import { syncedFromDocuments } from "./projections.ts";
import { linkedId, operationWorkType, selectValue, textValue } from "./rows.ts";

/** An administrator's saved settings for one robot, as manufacturing_robot_settings returns them. */
export interface RobotSettings { code: string; name: string | null; hidden: boolean; changed_by: string; changed_at: string }

/** Rows whose numbers name no robot. They are grouped so they can be hidden too. */
const OTHER_ROBOT = "other";

/** "A-26C-0004" → "26C": the season and version letter in a document's number. */
function documentCode(document: string) {
  return document.toUpperCase().match(/\b[A-Z]-(\d{2}[A-Z])-/)?.[1] ?? null;
}

/** "P-190B-260001" → "190B-26": the team, robot letter, and season in a part or assembly number. */
function numberCode(number: string) {
  return documentCode(number) ?? number.toUpperCase().match(/^[A-Z]-(\d{3,}[A-Z]?-\d{2})/)?.[1] ?? null;
}

/** "26C" is the third version of the 2026 robot. Any other code is shown as it is until an administrator names it. */
export function defaultRobotName(code: string) {
  if (code === OTHER_ROBOT) return "Other parts";
  const [, year, version] = code.match(/^(\d{2})([A-Z])$/) ?? [];
  return version ? `20${year} V${version.charCodeAt(0) - 64}` : code;
}

type RobotRows = Record<"assemblies" | "parts" | "requirements" | "operations" | "finishing", NormalizedRow[]>;

/**
 * Groups every requirement by robot and removes the rows of hidden robots.
 *
 * A requirement belongs to the robot of the root assembly it was synced from, so
 * purchased parts and imported subassemblies follow the robot that uses them.
 * The root's document says which version it is; part numbers only say which
 * season, so they are the fallback.
 */
export function applyRobotVisibility<Rows extends RobotRows>(rows: Rows, settings: RobotSettings[]) {
  const assemblies = new Map(rows.assemblies.map((row) => [row.id, row]));
  const parts = new Map(rows.parts.map((row) => [row.id, row]));
  const rootDocuments = syncedFromDocuments(rows.requirements, assemblies);
  const saved = new Map(settings.map((setting) => [setting.code, setting]));
  const busy = new Set(rows.operations
    .filter((row) => row.active_in_routing && operationWorkType(row) === "Manufacturing" && selectValue(row.status) === "In Progress")
    .map((row) => linkedId(row.requirement_id)));
  const assemblyNames = new Map(rows.assemblies.map((row) => [textValue(row.assembly_number).trim(), textValue(row.subsystem_name)]));

  const robots = new Map<string, RobotSummary>();
  const hiddenRequirements = new Set<number>(), hiddenParts = new Set<number>(), shownParts = new Set<number>();
  for (const requirement of rows.requirements) {
    const root = textValue(requirement.source_root);
    const assembly = textValue(assemblies.get(linkedId(requirement.assembly_id) ?? -1)?.assembly_number).trim();
    const partId = linkedId(requirement.part_id);
    const document = rootDocuments.get(root) ?? textValue(requirement.source_document);
    const code = documentCode(document) ?? numberCode(root) ?? numberCode(assembly)
      ?? numberCode(textValue(parts.get(partId ?? -1)?.part_number)) ?? OTHER_ROBOT;

    let robot = robots.get(code);
    if (!robot) {
      const setting = saved.get(code);
      robot = { code, name: setting?.name ?? defaultRobotName(code), hidden: setting?.hidden ?? false,
        changedBy: setting?.changed_by ?? null, changedAt: setting?.changed_at ?? null, parts: 0, inProgress: 0, assemblies: [] };
      robots.set(code, robot);
    }
    if (requirement.active_in_bom !== false && requirement.obsolete !== true) {
      robot.parts += 1;
      if (busy.has(requirement.id)) robot.inProgress += 1;
      const number = root || assembly || "No assembly";
      let entry = robot.assemblies.find((candidate) => candidate.number === number);
      if (!entry) robot.assemblies.push(entry = { number, name: assemblyNames.get(number) || null, document: document || null, parts: 0 });
      entry.parts += 1;
    }
    if (robot.hidden) hiddenRequirements.add(requirement.id);
    if (partId !== null) (robot.hidden ? hiddenParts : shownParts).add(partId);
  }
  for (const robot of robots.values()) robot.assemblies.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));

  const linkedToShown = (row: NormalizedRow) => !hiddenRequirements.has(linkedId(row.requirement_id) ?? -1);
  return {
    rows: hiddenRequirements.size ? {
      ...rows,
      requirements: rows.requirements.filter((row) => !hiddenRequirements.has(row.id)),
      operations: rows.operations.filter(linkedToShown),
      finishing: rows.finishing.filter(linkedToShown),
    } : rows,
    // Newest season first.
    robots: [...robots.values()].sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true })),
    hiddenRequirementIds: [...hiddenRequirements],
    // A part that a shown robot also uses stays visible.
    hiddenPartIds: [...hiddenParts].filter((id) => !shownParts.has(id)),
  };
}
