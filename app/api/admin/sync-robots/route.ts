import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, readJson, requireUser } from "@/lib/api-route";
import { deleteSyncRobot, listSyncRobots, saveSyncRobot } from "@/lib/manufacturing";
import { latestSyncRun } from "@/lib/onshape-sync-runs";
import { parseSyncRobot, type SyncRobotsResponse } from "@/lib/sync-robots";

const saveSchema = z.object({
  /** Null adds a robot. */
  id: z.uuid().nullable(),
  name: z.string().max(200),
  prefixes: z.string().max(2_000),
  links: z.string().max(20_000),
  enabled: z.boolean(),
}).strict();
const deleteSchema = z.object({ id: z.uuid() }).strict();

/** The robots the Onshape sync covers, and how its latest run went. */
export async function GET() {
  const { response } = await requireUser({ admin: true });
  if (response) return response;
  try {
    const [robots, latest] = await Promise.all([
      listSyncRobots(),
      // The settings stay usable while GitHub is unreachable or not set up.
      latestSyncRun().then((run) => ({ run, runProblem: null }),
        (error: unknown) => ({ run: null, runProblem: error instanceof Error ? error.message : "Unable to check GitHub" })),
    ]);
    return NextResponse.json({ robots, ...latest } satisfies SyncRobotsResponse, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error, "Unable to load the sync settings");
  }
}

/** Adds a robot or replaces its settings. */
export async function PUT(request: Request) {
  const { user, response } = await requireUser({ admin: true });
  if (response) return response;
  const parsed = await readJson(request, saveSchema);
  if (!parsed.success) return NextResponse.json({ error: "Provide id, name, prefixes, links, and enabled" }, { status: 400 });
  const { id, enabled, ...typed } = parsed.data;
  const result = parseSyncRobot(typed);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
  try {
    return NextResponse.json(await saveSyncRobot(id, { ...result.settings, enabled }, user));
  } catch (error) {
    return errorResponse(error, "Unable to save the robot");
  }
}

/** Stops syncing a robot. Its parts stay in the shop. */
export async function DELETE(request: Request) {
  const { user, response } = await requireUser({ admin: true });
  if (response) return response;
  const parsed = await readJson(request, deleteSchema);
  if (!parsed.success) return NextResponse.json({ error: "Provide the robot's id" }, { status: 400 });
  try {
    return NextResponse.json(await deleteSyncRobot(parsed.data.id, user));
  } catch (error) {
    return errorResponse(error, "Unable to remove the robot");
  }
}
