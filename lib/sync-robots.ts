/** One robot the Onshape sync covers, as manufacturing_sync_robots returns it. */
export interface SyncRobot {
  id: string;
  name: string;
  /** A part syncs only if its number starts with one of these. */
  prefixes: string[];
  /** The robot's manufacturing-root assemblies, each in its Main workspace. */
  links: string[];
  enabled: boolean;
  changedBy: string;
  changedAt: string;
}

/** The latest real sync on GitHub Actions. */
export interface SyncRun {
  id: number;
  state: "active" | "succeeded" | "failed";
  url: string;
  startedAt: string;
}

export interface SyncRobotsResponse {
  robots: SyncRobot[];
  run: SyncRun | null;
  /** Why the app can't start or check a sync, or null when it can. */
  runProblem: string | null;
}

const MAX_NAME = 60, MAX_PREFIXES = 20, MAX_LINKS = 50;
const PREFIX = /^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/;
const ASSEMBLY_PATH = /^\/documents\/([0-9a-f]+)\/([wvm])\/([0-9a-f]+)\/e\/([0-9a-f]+)\/?$/i;

/** One pasted Onshape link, reduced to what identifies the assembly, or why it can't be used. */
function parseLink(value: string): { link: string } | { error: string } {
  const url = URL.parse(value);
  // The sync signs its requests with the Onshape key, so it may only ever be sent to Onshape.
  if (url?.protocol !== "https:" || url.port || url.username || !/(^|\.)onshape\.com$/.test(url.hostname)) {
    return { error: `“${value}” isn’t an Onshape link. Copy the address from the assembly's tab.` };
  }
  const [, document, kind, workspace, element] = url.pathname.match(ASSEMBLY_PATH) ?? [];
  if (!element) return { error: `“${value}” doesn’t point to an assembly tab. Open the assembly in Onshape and copy the full address.` };
  if (kind.toLowerCase() !== "w") return { error: `“${value}” points to a saved version. Open the assembly in its Main workspace and copy that address.` };
  const configuration = url.searchParams.get("configuration");
  const path = `/documents/${document}/w/${workspace}/e/${element}`.toLowerCase();
  return { link: `https://${url.hostname}${path}${configuration && configuration !== "default" ? `?configuration=${encodeURIComponent(configuration)}` : ""}` };
}

/** Checks what an administrator typed. Prefixes and links may be separated by commas, spaces, or lines. */
export function parseSyncRobot(input: { name: string; prefixes: string; links: string }):
  { settings: Pick<SyncRobot, "name" | "prefixes" | "links"> } | { error: string } {
  const list = (value: string) => [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  const name = input.name.trim();
  if (!name || name.length > MAX_NAME || name.includes(",")) return { error: `Give the robot a name of up to ${MAX_NAME} characters, without commas.` };
  const prefixes = list(input.prefixes);
  if (!prefixes.length || prefixes.length > MAX_PREFIXES) return { error: `Add 1 to ${MAX_PREFIXES} part-number prefixes, such as P-190B-27.` };
  const badPrefix = prefixes.find((prefix) => !PREFIX.test(prefix));
  if (badPrefix) return { error: `“${badPrefix}” isn’t a part-number prefix. Use 2 to 40 letters, numbers, and dashes, such as P-190B-27.` };
  const links: string[] = [];
  for (const value of list(input.links)) {
    const parsed = parseLink(value);
    if ("error" in parsed) return parsed;
    links.push(parsed.link);
  }
  if (!links.length || links.length > MAX_LINKS) return { error: `Add 1 to ${MAX_LINKS} links to the robot's main assemblies.` };
  return { settings: { name, prefixes, links: [...new Set(links)] } };
}
