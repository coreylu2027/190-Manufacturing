import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, readJson, requireUser } from "@/lib/api-route";
import { setRobot } from "@/lib/manufacturing";

const schema = z.object({
  code: z.string().regex(/^[A-Za-z0-9-]{1,20}$/),
  name: z.string().trim().min(1).max(60).optional(),
  hidden: z.boolean().optional(),
}).strict().refine(({ name, hidden }) => name !== undefined || hidden !== undefined);

/** Renames a robot, or shows or hides everything that belongs to it. */
export async function PATCH(request: Request) {
  const { user, response } = await requireUser({ admin: true });
  if (response) return response;
  const parsed = await readJson(request, schema);
  if (!parsed.success) return NextResponse.json({ error: "Provide a robot code and a name (up to 60 characters) or hidden" }, { status: 400 });
  const { code, ...changes } = parsed.data;
  try {
    return NextResponse.json(await setRobot(code, changes, user));
  } catch (error) {
    return errorResponse(error, "Unable to update the robot");
  }
}
