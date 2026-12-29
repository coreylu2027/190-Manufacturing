export interface AssignedWork {
  requirementId: number;
  partNumber: string;
  partName: string;
  quantity: number;
  /** The operation, CAM task, or finish, such as "OP1 · Mill", "CAM for OP1", or "Black finishing". */
  work: string;
}

const LISTED_PARTS = 5;

/** The alert for everything one request assigned to a person, so a bulk assignment shows a single dialog. */
export function assignmentNotification(items: readonly AssignedWork[], assignedBy: { id: string; name: string }) {
  const [first] = items;
  const single = items.length === 1;
  const more = items.length - LISTED_PARTS;
  const summary = single
    ? `${first.quantity} ${first.quantity === 1 ? "part" : "parts"} of ${first.partNumber} — ${first.partName} (${first.work})`
    : `${items.length} jobs: ${items.slice(0, LISTED_PARTS).map((item) => `${item.partNumber} (${item.work})`).join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
  return {
    type: "production_requirement_assigned",
    title: single ? "You were assigned a part" : `You were assigned ${items.length} jobs`,
    message: `${assignedBy.name} assigned you ${summary}. The work is claimed for you and listed under My work.`,
    emailSubject: single ? `Assigned to you: ${first.partNumber} ${first.work}` : `Assigned to you: ${items.length} jobs`,
    data: {
      // Alerts that name one requirement wait while its robot is hidden.
      ...(single ? { requirementId: first.requirementId } : {}),
      assignedByUserId: assignedBy.id,
      assignedByName: assignedBy.name,
      items: items.map(({ requirementId, partNumber, work, quantity }) => ({ requirementId, partNumber, work, quantity })),
    },
  };
}
