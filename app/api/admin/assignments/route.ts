import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, readJson, requireUser } from "@/lib/api-route";
import { assignmentNotification, type AssignedWork } from "@/lib/assignments";
import { BULK_REQUEST_SIZE, toBulkOutcomes } from "@/lib/bulk-selection";
import { assignFabricationJobs, assignOperations } from "@/lib/manufacturing";
import { createNotification } from "@/lib/notifications";
import { isShopName } from "@/lib/profile-name";
import { scheduleFinishingEvent, scheduleOperationQuantityEvent } from "@/lib/slack-notifications";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Assignee } from "@/lib/types";

const id = z.number().int().positive();
const assignmentSchema = z.discriminatedUnion("work", [
  z.object({
    work: z.literal("operations"),
    assigneeId: z.uuid(),
    items: z.array(z.object({ id, quantity: z.number().int().positive() }).strict()).min(1).max(BULK_REQUEST_SIZE),
  }).strict(),
  z.object({
    work: z.literal("finishing"),
    assigneeId: z.uuid(),
    items: z.array(z.object({ id }).strict()).min(1).max(BULK_REQUEST_SIZE),
  }).strict(),
]).refine((value) => new Set(value.items.map((item) => item.id)).size === value.items.length, "Each job can only be included once");

const UNCONFIGURED = "Supabase administration is not configured (SUPABASE_SECRET_KEY is missing)";

/** The approved people whose shop name lets them own work. */
export async function GET() {
  const { response } = await requireUser({ admin: true });
  if (response) return response;
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: UNCONFIGURED }, { status: 503 });

  const { data, error } = await admin.from("profiles").select("id, display_name").eq("approved", true).order("display_name");
  if (error) return NextResponse.json({ error: error.message }, { status: 502 });
  const assignees: Assignee[] = data.flatMap((profile) => isShopName(profile.display_name)
    ? [{ id: profile.id, name: profile.display_name.trim() }] : []);
  return NextResponse.json({ assignees });
}

/** Claims work for someone else and alerts them; returns one outcome per item, in order. */
export async function POST(request: Request) {
  const { user, response } = await requireUser({ admin: true });
  if (response) return response;
  const parsed = await readJson(request, assignmentSchema);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: UNCONFIGURED }, { status: 503 });

  const { data: profile, error } = await admin.from("profiles").select("id, display_name, approved").eq("id", parsed.data.assigneeId).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 502 });
  if (!profile?.approved || !isShopName(profile.display_name)) {
    return NextResponse.json({ error: "Work can only be assigned to an approved person who has set their shop name" }, { status: 409 });
  }
  const assignee = { id: profile.id, name: profile.display_name.trim() };
  const actor = { id: user.id, name: user.name };

  try {
    const assigned: AssignedWork[] = [];
    let results;
    if (parsed.data.work === "operations") {
      const { items } = parsed.data;
      results = toBulkOutcomes(await assignOperations(items, assignee, actor), "Unable to assign this operation", ({ notificationContext: context }, index) => {
        const { quantity } = items[index];
        const work = context.workType === "CAM" ? `CAM for ${context.operationNumber}` : `${context.operationNumber} · ${context.machine}`;
        assigned.push({ requirementId: context.requirementId, partNumber: context.partNumber, partName: context.partName, quantity, work });
        scheduleOperationQuantityEvent("claim", user.name, quantity, context, assignee.name);
        return {};
      });
    } else {
      const ids = parsed.data.items.map((item) => item.id);
      results = toBulkOutcomes(await assignFabricationJobs(ids, assignee, actor), "Unable to assign this finishing job", ({ notificationContext: context }) => {
        assigned.push({ requirementId: context.requirementId, partNumber: context.partNumber, partName: context.partName, quantity: context.quantity, work: `${context.color} finishing` });
        scheduleFinishingEvent("claim", user.name, context, assignee.name);
        return {};
      });
    }

    // The assignment is committed; an alert problem is reported in the response, never as a failure.
    let notified = true;
    if (assigned.length > 0 && assignee.id !== user.id) {
      try {
        const delivery = await createNotification({ recipientId: assignee.id, ...assignmentNotification(assigned, actor) });
        notified = delivery.stored;
        if (!delivery.stored) console.error("Unable to notify an assignee", delivery.error);
      } catch (reason) {
        notified = false;
        console.error("Unable to notify an assignee", reason);
      }
    }
    return NextResponse.json({ results: results.map((result) => result.ok ? { ok: true, value: { notified } } : result) });
  } catch (error) {
    return errorResponse(error, "Unable to assign work");
  }
}
