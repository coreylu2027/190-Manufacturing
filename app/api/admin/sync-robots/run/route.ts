import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, readJson, requireUser } from "@/lib/api-route";
import { HttpError } from "@/lib/http-error";
import { listSyncRobots } from "@/lib/manufacturing";
import { latestSyncRun, startSyncRun } from "@/lib/onshape-sync-runs";

const schema = z.object({ robot: z.union([z.literal("all"), z.uuid()]) }).strict();

/** Starts an Onshape sync of one robot, or of every robot that is on. It only stages changes for review. */
export async function POST(request: Request) {
  const { response } = await requireUser({ admin: true });
  if (response) return response;
  const parsed = await readJson(request, schema);
  if (!parsed.success) return NextResponse.json({ error: "Provide a robot's id, or all" }, { status: 400 });
  const { robot } = parsed.data;
  try {
    const robots = (await listSyncRobots()).filter((candidate) => candidate.enabled && (robot === "all" || candidate.id === robot));
    if (!robots.length) throw new HttpError(robot === "all" ? "Add a robot or turn one on before syncing." : "This robot was removed or turned off. Refresh and try again.", 409);
    // GitHub keeps only one waiting run, so a third would silently replace the second.
    if ((await latestSyncRun())?.state === "active") throw new HttpError("A sync is already running. Wait for it to finish.", 409);
    await startSyncRun(robot === "all" ? "all" : [robot]);
    return NextResponse.json({ started: true }, { status: 202 });
  } catch (error) {
    return errorResponse(error, "Unable to start the sync");
  }
}
