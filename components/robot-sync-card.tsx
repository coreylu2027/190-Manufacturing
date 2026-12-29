"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, LoaderCircle, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useSyncProposals } from "@/components/engineering-sync-review";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { formatShortDateTime } from "@/lib/date-format";
import { requestJson } from "@/lib/request-json";
import type { SyncRobot, SyncRobotsResponse } from "@/lib/sync-robots";
import { cn } from "@/lib/utils";

const QUERY_KEY = ["sync-robots"];
const POLL_MS = 10_000;
/** How long to wait for a started run to appear on GitHub. It usually takes a few seconds. */
const START_WAIT_MS = 90_000;
const TEXTAREA_CLASS = "mt-1.5 min-h-32 w-full rounded-md border bg-background p-3 font-mono text-xs font-normal";

interface Draft { id: string | null; name: string; prefixes: string; links: string; enabled: boolean }
const NEW_ROBOT: Draft = { id: null, name: "", prefixes: "", links: "", enabled: true };
const toDraft = (robot: SyncRobot): Draft => ({ ...robot, prefixes: robot.prefixes.join(", "), links: robot.links.join("\n") });

const saveRobot = ({ id, name, prefixes, links, enabled }: Draft) => requestJson("/api/admin/sync-robots", {
  method: "PUT", body: JSON.stringify({ id, name, prefixes, links, enabled }),
}, "Unable to save the robot");
const removeRobot = ({ id }: SyncRobot) => requestJson("/api/admin/sync-robots", { method: "DELETE", body: JSON.stringify({ id }) }, "Unable to remove the robot");
const startSync = (robot: SyncRobot | null) => requestJson("/api/admin/sync-robots/run", {
  method: "POST", body: JSON.stringify({ robot: robot?.id ?? "all" }),
}, "Unable to start the sync");

function RunStatus({ data, starting }: { data: SyncRobotsResponse; starting: boolean }) {
  if (data.runProblem) return <p className="text-amber-800 dark:text-amber-300">{data.runProblem}</p>;
  const { run } = data;
  if (starting) return <p className="flex items-center gap-1.5"><LoaderCircle className="size-3.5 animate-spin" />Starting the sync…</p>;
  if (!run) return <p>No sync has run recently.</p>;
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5", run.state === "failed" && "text-destructive")}>
      {run.state === "active" && <LoaderCircle className="size-3.5 animate-spin" />}
      {run.state === "active" ? "Sync running. You’ll get an alert when its changes are ready to review."
        : run.state === "failed" ? `The sync started ${formatShortDateTime(run.startedAt, "")} didn’t finish. Nothing changed in the shop.`
          : `Last sync finished; it started ${formatShortDateTime(run.startedAt, "")}. If there’s nothing to review, Onshape had no new releases.`}
      <a href={run.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">Details<ExternalLink className="size-3" /></a>
    </p>
  );
}

function RobotDialog({ initial, onClose }: { initial: Draft; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(initial);
  const mutation = useMutation({
    mutationFn: saveRobot,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      toast.success(`${draft.name.trim()} saved. The next sync uses these settings.`);
      onClose();
    },
  });
  const busy = mutation.isPending;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate(draft); }}>
          <DialogHeader>
            <DialogTitle>{draft.id ? `Edit ${initial.name}` : "Add a robot"}</DialogTitle>
            <DialogDescription>The sync reads the latest release of each assembly you list and keeps the parts that match these prefixes.</DialogDescription>
          </DialogHeader>
          <label className="text-sm font-semibold">Name
            <Input autoFocus required maxLength={60} disabled={busy} value={draft.name} placeholder="2027 V1" className="mt-1.5 font-normal" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </label>
          <label className="text-sm font-semibold">Part-number prefixes
            <Input required disabled={busy} value={draft.prefixes} placeholder="P-190B-27" className="mt-1.5 font-mono font-normal" onChange={(event) => setDraft({ ...draft, prefixes: event.target.value })} />
            <span className="mt-1 block text-xs font-normal text-muted-foreground">Separate several with commas. Parts with any other number are left out, so include an older prefix if this robot reuses those parts.</span>
          </label>
          <label className="text-sm font-semibold">Assembly links
            <textarea required disabled={busy} value={draft.links} spellCheck={false} placeholder="https://frc190.onshape.com/documents/…/w/…/e/…" className={TEXTAREA_CLASS} onChange={(event) => setDraft({ ...draft, links: event.target.value })} />
            <span className="mt-1 block text-xs font-normal text-muted-foreground">One per line. Open each main assembly in its Main workspace and copy the address. Each needs a part number and a release.</span>
          </label>
          {mutation.isError && <p role="alert" className="break-words text-sm text-destructive">{mutation.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <LoaderCircle className="animate-spin" />}Save robot</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmDialog({ title, description, action, destructive = false, busy, onConfirm, onClose }: {
  title: string; description: string; action: string; destructive?: boolean; busy: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={busy} onClick={onConfirm}>{busy && <LoaderCircle className="animate-spin" />}{action}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Which robots the Onshape sync covers, and a button to run it. A run only stages changes for review. */
export function RobotSyncCard() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<SyncRobot | null>(null);
  /** The sync waiting for confirmation because it would replace an open review. */
  const [replacing, setReplacing] = useState<{ robot: SyncRobot | null } | null>(null);
  /** The newest run when a sync was started; GitHub lists the new one a few seconds later. */
  const [startedAfter, setStartedAfter] = useState<{ run: number | null } | null>(null);
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => requestJson<SyncRobotsResponse>("/api/admin/sync-robots", { cache: "no-store" }, "Unable to load the sync settings"),
    refetchInterval: ({ state }) => startedAfter || state.data?.run?.state === "active" ? POLL_MS : false,
  });
  const reviewWaiting = useSyncProposals().data?.some((proposal) => proposal.status === "pending" || proposal.status === "failed") ?? false;
  const run = query.data?.run ?? null;
  const starting = startedAfter !== null && startedAfter.run === (run?.id ?? null);
  const active = starting || run?.state === "active";

  useEffect(() => {
    if (!startedAfter) return;
    const timer = setTimeout(() => setStartedAfter(null), START_WAIT_MS);
    return () => clearTimeout(timer);
  }, [startedAfter]);
  // A finished run may have staged a review.
  const runState = run?.state;
  useEffect(() => {
    if (runState) void queryClient.invalidateQueries({ queryKey: ["engineering-sync"] });
  }, [queryClient, runState]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const sync = useMutation({
    mutationFn: startSync,
    onSuccess: async (_data, robot) => {
      setStartedAfter({ run: run?.id ?? null });
      toast.success(`Syncing ${robot?.name ?? "every robot that’s on"}. This takes a few minutes.`);
      await refresh();
    },
    onError: async (error) => { toast.error(error.message); await refresh(); },
    onSettled: () => setReplacing(null),
  });
  const toggle = useMutation({
    mutationFn: (robot: SyncRobot) => saveRobot({ ...toDraft(robot), enabled: !robot.enabled }),
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: removeRobot,
    onSuccess: async (_data, robot) => { await refresh(); toast.success(`${robot.name} will no longer sync`); },
    onError: (error) => toast.error(error.message),
    onSettled: () => setRemoving(null),
  });
  const requestSync = (robot: SyncRobot | null) => reviewWaiting ? setReplacing({ robot }) : sync.mutate(robot);

  const robots = query.data?.robots ?? [];
  const syncDisabled = active || sync.isPending || !query.data || Boolean(query.data.runProblem);
  return (
    <section aria-labelledby="robot-sync-heading" className="mb-6 overflow-hidden rounded-2xl border bg-card shadow-[0_14px_42px_rgba(15,23,42,.055)]">
      <div className="flex flex-col gap-3 border-b bg-muted/25 p-4 sm:flex-row sm:items-center">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"><RefreshCw className="size-5" /></div>
        <div className="min-w-0 flex-1">
          <h2 id="robot-sync-heading" className="font-semibold">Onshape sync</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Choose the robots to sync. Each sync covers every robot that’s on in one review, and nothing reaches the shop until you approve it.</p>
        </div>
        {query.data && (
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" onClick={() => setEditing(NEW_ROBOT)}><Plus />Add robot</Button>
            {robots.length > 0 && <Button disabled={syncDisabled || !robots.some((robot) => robot.enabled)} onClick={() => requestSync(null)}><RefreshCw />Sync now</Button>}
          </div>
        )}
      </div>
      {query.isPending ? <div className="p-4"><Skeleton className="h-12 w-full" /></div>
        : !query.data ? <p className="p-4 text-sm text-destructive">{query.error?.message}</p>
          : <>
            {robots.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No robots yet. Add one to sync it from here. Until then, syncs started on GitHub use the settings saved there.</p>
            ) : (
              <ul className="divide-y">{robots.map((robot) => (
                <li key={robot.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                  <div className={cn("min-w-48 flex-1", !robot.enabled && "opacity-70")}>
                    <h3 className="truncate font-semibold">{robot.name}</h3>
                    <p className="mt-0.5 break-words text-xs text-muted-foreground"><span className="font-mono">{robot.prefixes.join(", ")}</span> · {robot.links.length} {robot.links.length === 1 ? "assembly" : "assemblies"}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" aria-label={`Sync only ${robot.name}`} disabled={syncDisabled || !robot.enabled} onClick={() => requestSync(robot)}>Sync only this</Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit sync settings for ${robot.name}`} onClick={() => setEditing(toDraft(robot))}><Pencil className="size-3.5" /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${robot.name} from syncs`} onClick={() => setRemoving(robot)}><Trash2 className="size-3.5" /></Button>
                  </div>
                  <span className={cn("w-7 text-right text-xs font-medium", !robot.enabled && "text-muted-foreground")}>{robot.enabled ? "On" : "Off"}</span>
                  <Switch checked={robot.enabled} aria-label={`Include ${robot.name} in syncs`} disabled={toggle.isPending} onClick={() => toggle.mutate(robot)} />
                </li>
              ))}</ul>
            )}
            {(robots.length > 0 || query.data.runProblem) && <div className="border-t px-4 py-3 text-xs text-muted-foreground"><RunStatus data={query.data} starting={starting} /></div>}
          </>}
      {editing && <RobotDialog initial={editing} onClose={() => setEditing(null)} />}
      {removing && <ConfirmDialog title={`Stop syncing ${removing.name}?`} action="Remove" destructive busy={remove.isPending}
        description="This deletes its prefixes and links. Its parts stay in the shop as they are. To pause syncing, turn it off instead."
        onConfirm={() => remove.mutate(removing)} onClose={() => setRemoving(null)} />}
      {replacing && <ConfirmDialog title="Replace the sync waiting for review?" action="Sync anyway" busy={sync.isPending}
        description={replacing.robot ? `If ${replacing.robot.name} has changes, they replace that review. Changes for other robots leave it until you sync those robots again.`
          : "If this sync finds changes, they replace that review. Changes for robots that are off leave it until you sync those robots again."}
        onConfirm={() => sync.mutate(replacing.robot)} onClose={() => setReplacing(null)} />}
    </section>
  );
}
