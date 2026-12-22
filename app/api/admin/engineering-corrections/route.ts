import { NextResponse } from "next/server";

import { errorResponse, requireUser } from "@/lib/api-route";
import { readEngineeringCorrections } from "@/lib/manufacturing";
import { getCurrentManufacturingSnapshot } from "@/lib/manufacturing/cache";

/** Every active correction to Onshape data, except on hidden robots, for the admin report. */
export async function GET() {
  const { response } = await requireUser({ admin: true });
  if (response) return response;
  try {
    const [all, { snapshot }] = await Promise.all([readEngineeringCorrections(), getCurrentManufacturingSnapshot()]);
    const requirements = new Set(snapshot.hiddenRequirementIds), parts = new Set(snapshot.hiddenPartIds);
    const corrections = all.filter(({ requirement_id, part_id }) => requirement_id === null ? !parts.has(part_id) : !requirements.has(requirement_id));
    return NextResponse.json({ corrections }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error, "Unable to load corrections");
  }
}
