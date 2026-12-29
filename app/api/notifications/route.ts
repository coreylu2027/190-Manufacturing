import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-route";
import { getCurrentManufacturingSnapshot } from "@/lib/manufacturing/cache";
import { createAdminClient } from "@/lib/supabase/admin";

/** Alerts about a hidden robot's parts wait, unread, until the robot is shown again. */
async function hiddenRequirements() {
  try {
    return new Set((await getCurrentManufacturingSnapshot()).snapshot.hiddenRequirementIds);
  } catch {
    return new Set<number>(); // An alert is better shown than lost to a failed read.
  }
}

export async function GET() {
  const { user, response } = await requireUser();
  if (response) return response;

  const supabase = createAdminClient();
  if (!supabase) return NextResponse.json({ notifications: [] });
  const { data, error } = await supabase
    .from("notifications")
    .select("id, type, title, message, data, created_at")
    .eq("recipient_id", user.id)
    .is("read_at", null)
    .order("created_at", { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 502 });
  const alerts = data ?? [];
  const hidden = alerts.some((alert) => alert.data?.requirementId) ? await hiddenRequirements() : new Set<number>();
  return NextResponse.json({
    notifications: alerts.filter((alert) => !hidden.has(Number(alert.data?.requirementId))).map((notification) => ({
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      data: notification.data,
      createdAt: notification.created_at,
    })),
  });
}
