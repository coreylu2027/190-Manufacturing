"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, ChevronDown, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatShortDateTime } from "@/lib/date-format";
import { invalidateManufacturingQueries } from "@/lib/query-keys";
import { requestJson } from "@/lib/request-json";
import type { RobotSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

interface RobotChange { robot: RobotSummary; name?: string; hidden?: boolean }

const count = (value: number, noun: string, plural = `${noun}s`) => `${value.toLocaleString()} ${value === 1 ? noun : plural}`;

function saveRobot({ robot, name, hidden }: RobotChange) {
  return requestJson("/api/admin/robots", {
    method: "PATCH", body: JSON.stringify({ code: robot.code, name, hidden }),
  }, "Unable to update the robot");
}

function RobotRow({ robot, pending, onChange }: { robot: RobotSummary; pending: boolean; onChange: (change: RobotChange, onSaved?: () => void) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = !robot.hidden;
  return (
    <li className="p-4">
      <div className="flex items-center gap-4">
        <div className={cn("min-w-0 flex-1", robot.hidden && "opacity-70")}>
          {draft === null ? (
            <div className="flex items-center gap-1.5">
              <h3 className="truncate font-semibold">{robot.name}</h3>
              {robot.name !== robot.code && <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{robot.code}</span>}
              <Button variant="ghost" size="icon-sm" aria-label={`Rename ${robot.name}`} onClick={() => setDraft(robot.name)}><Pencil className="size-3.5" /></Button>
            </div>
          ) : (
            <form className="flex max-w-md items-center gap-2" onSubmit={(event) => {
              event.preventDefault();
              const name = draft.trim();
              if (!name || name === robot.name) setDraft(null);
              else onChange({ robot, name }, () => setDraft(null));
            }}>
              <Input autoFocus value={draft} maxLength={60} aria-label={`Name for ${robot.code}`} className="h-8" onChange={(event) => setDraft(event.target.value)} />
              <Button type="submit" size="sm" disabled={pending}>Save</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            </form>
          )}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {count(robot.parts, "part")} in {count(robot.assemblies.length, "assembly", "assemblies")}
            {robot.inProgress > 0 && ` · ${robot.inProgress} in progress`}
            {robot.hidden && robot.changedBy && ` · Hidden by ${robot.changedBy}, ${formatShortDateTime(robot.changedAt, "")}`}
          </p>
        </div>
        <span className={cn("text-xs font-medium", robot.hidden && "text-muted-foreground")}>{shown ? "Shown" : "Hidden"}</span>
        <button
          type="button"
          role="switch"
          aria-checked={shown}
          aria-label={`Show ${robot.name}`}
          disabled={pending}
          onClick={() => onChange({ robot, hidden: shown })}
          className={cn("inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60", shown ? "bg-primary" : "bg-muted-foreground/35")}
        >
          <span aria-hidden="true" className={cn("size-5 rounded-full bg-white shadow-sm transition-transform", shown ? "translate-x-5" : "translate-x-0")} />
        </button>
      </div>
      {robot.assemblies.length > 0 && (
        <details className="group mt-1.5 text-xs text-muted-foreground">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 hover:text-foreground [&::-webkit-details-marker]:hidden"><ChevronDown className="size-3.5 -rotate-90 transition-transform group-open:rotate-0" />Assemblies</summary>
          <ul className="mt-1.5 grid gap-x-6 gap-y-1 pl-4.5 sm:grid-cols-2 xl:grid-cols-3">
            {robot.assemblies.map((assembly) => (
              <li key={assembly.number} className="truncate">
                <span className="font-mono">{assembly.number}</span>{assembly.name && ` ${assembly.name}`} · {[assembly.document, count(assembly.parts, "part")].filter(Boolean).join(" · ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

/** Shows or hides everything that belongs to a robot, for everyone. Nothing is deleted or marked obsolete. */
export function RobotVisibilityCard({ robots }: { robots: RobotSummary[] | undefined }) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: saveRobot,
    onSuccess: async (_data, { robot, name, hidden }) => {
      // The switch settles on the saved state before it can be used again.
      await invalidateManufacturingQueries(queryClient, { extraKeys: ["engineering-corrections", "notifications"] });
      toast.success(name ? `Renamed to ${name}` : hidden ? `${robot.name} is hidden from everyone` : `${robot.name} is showing again`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to update the robot"),
  });
  return (
    <section aria-labelledby="robots-heading" className="mb-6 overflow-hidden rounded-2xl border bg-card shadow-[0_14px_42px_rgba(15,23,42,.055)]">
      <div className="flex items-center gap-3 border-b bg-muted/25 p-4">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"><Bot className="size-5" /></div>
        <div className="min-w-0">
          <h2 id="robots-heading" className="font-semibold">Robots</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Hiding a robot removes its parts, work, finishing, and QC from the app for everyone, admins included. Nothing is changed or deleted, so you can show it again anytime.</p>
        </div>
      </div>
      {!robots ? <div className="p-4"><Skeleton className="h-12 w-full" /></div>
        : robots.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Robots appear here after their first Onshape sync.</p>
          : <ul className="divide-y">{robots.map((robot) => (
            <RobotRow key={robot.code} robot={robot} pending={mutation.isPending}
              onChange={(change, onSaved) => mutation.mutate(change, { onSuccess: onSaved })} />
          ))}</ul>}
    </section>
  );
}
