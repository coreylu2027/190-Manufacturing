"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { postBulk } from "@/lib/bulk-selection";
import { invalidateManufacturingQueries } from "@/lib/query-keys";
import { requestJson } from "@/lib/request-json";
import type { Assignee } from "@/lib/types";

export interface AssignTarget {
  id: number;
  partNumber: string;
  /** The operation, CAM task, or finish. */
  label: string;
  /** Everything still available to claim. */
  quantity: number;
}

interface AssignWorkProps {
  work: "operations" | "finishing";
  /** Captured when the dialog opens, because assigning work makes it unavailable in the live data. */
  targets: AssignTarget[];
  onAssigned: (ids: number[]) => void;
}

const parts = (quantity: number) => `${quantity} ${quantity === 1 ? "part" : "parts"}`;

function AssignWorkForm({ work, targets, onAssigned, onClose, onBusyChange }: AssignWorkProps & { onClose: () => void; onBusyChange: (busy: boolean) => void }) {
  const queryClient = useQueryClient();
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [quantityDraft, setQuantityDraft] = useState(String(targets[0]?.quantity ?? 1));
  // A finishing job is always claimed whole; a bulk assignment takes everything available.
  const choosesQuantity = work === "operations" && targets.length === 1 && targets[0].quantity > 1;
  const people = useQuery({
    queryKey: ["assignees"],
    queryFn: () => requestJson<{ assignees: Assignee[] }>("/api/admin/assignments", { cache: "no-store" }, "Unable to load people"),
  });
  const assignees = people.data?.assignees ?? [];
  const assignee = assignees.find((person) => person.id === assigneeId);

  const mutation = useMutation({
    mutationFn: async ({ person, items }: { person: Assignee; items: AssignTarget[] }) => {
      const results = await postBulk<AssignTarget, { notified: boolean }>("/api/admin/assignments", items, {
        body: (chunk) => ({
          work, assigneeId: person.id,
          items: chunk.map(({ id, quantity }) => work === "operations" ? { id, quantity } : { id }),
        }),
        fallbackError: "Unable to assign work",
      });
      return {
        person,
        succeeded: results.flatMap((result, index) => result.status === "fulfilled" ? [items[index]] : []),
        errors: results.flatMap((result, index) => result.status === "rejected"
          ? [`${items[index].partNumber}: ${result.reason instanceof Error ? result.reason.message : "Unable to assign work"}`] : []),
        notified: results.every((result) => result.status === "rejected" || result.value.notified),
      };
    },
    onMutate: () => onBusyChange(true),
    onSuccess: ({ person, succeeded, errors, notified }) => {
      if (succeeded.length === 0) {
        toast.error("Nothing was assigned", { description: errors.join("; ") });
        return;
      }
      const label = succeeded.length === 1 ? succeeded[0].partNumber : `${succeeded.length} jobs`;
      if (errors.length > 0) toast.warning(`Assigned ${label} to ${person.name}; ${errors.length} failed.`, { description: errors.join("; ") });
      else toast.success(`Assigned ${label} to ${person.name}`);
      if (!notified) toast.warning(`The work was assigned, but ${person.name} could not be alerted. Let them know directly.`);
      onAssigned(succeeded.map((item) => item.id));
      onClose();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to assign work"),
    onSettled: () => {
      onBusyChange(false);
      void invalidateManufacturingQueries(queryClient);
    },
  });

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!assignee || mutation.isPending) return;
      if (!choosesQuantity) return mutation.mutate({ person: assignee, items: targets });
      const quantity = Number(quantityDraft);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > targets[0].quantity) {
        toast.error(`Enter a whole number from 1 to ${targets[0].quantity}`);
        return;
      }
      mutation.mutate({ person: assignee, items: [{ ...targets[0], quantity }] });
    }}>
      <DialogHeader>
        <DialogTitle>{targets.length === 1 ? `Assign ${targets[0].partNumber}` : `Assign ${targets.length} jobs`}</DialogTitle>
        <DialogDescription>This claims the work for the person you choose and sends them an alert.</DialogDescription>
      </DialogHeader>
      <div className="my-5 space-y-4">
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-3 text-sm">
          {targets.map((target) => (
            <li key={target.id} className="flex justify-between gap-3">
              <span className="truncate"><span className="font-mono font-semibold">{target.partNumber}</span> · {target.label}</span>
              <span className="shrink-0 text-muted-foreground">{parts(target.quantity)}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-1.5">
          <p className="text-xs font-semibold">Assign to</p>
          <Select value={assigneeId} onValueChange={setAssigneeId} disabled={mutation.isPending || !people.data}>
            <SelectTrigger aria-label="Assign to" className="h-9 w-full bg-background">
              <SelectValue>{assignee?.name ?? (people.isPending ? "Loading people…" : "Choose a person")}</SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              {assignees.map((person) => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {people.isError
            ? <p role="alert" className="text-xs text-destructive">{people.error.message}</p>
            : <p className="text-xs text-muted-foreground">Lists approved people who have set their shop name.</p>}
        </div>
        {choosesQuantity && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold" htmlFor="assign-quantity">Number of parts</label>
            <Input id="assign-quantity" type="number" inputMode="numeric" min={1} max={targets[0].quantity} step={1} value={quantityDraft} disabled={mutation.isPending} onChange={(event) => setQuantityDraft(event.target.value)} />
          </div>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!assignee || mutation.isPending}>{mutation.isPending ? <LoaderCircle className="animate-spin" /> : <UserPlus />} Assign</Button>
      </DialogFooter>
    </form>
  );
}

/** Lets an administrator claim available work for someone else. The form resets each time it opens. */
export function AssignWorkDialog({ open, onOpenChange, ...props }: AssignWorkProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent>
        <AssignWorkForm {...props} onClose={() => onOpenChange(false)} onBusyChange={setBusy} />
      </DialogContent>
    </Dialog>
  );
}
