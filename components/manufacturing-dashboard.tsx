"use client";
import { onRobotAllowed, robotPlacementAllowed, workAllowed } from "@/lib/obsoletion";
import { operationsQuery } from "@/lib/operations-query";
import { HiddenBadge, ObsoleteBadge, ObsoleteWarning, RequirementObsoletion, RequirementVisibility } from "@/components/requirement-obsoletion";
import { CopyPartNumber } from "@/components/copy-part-number";
import { BulkForceQcDialog, ForceQcButton, forceQcBlocker } from "@/components/force-qc";

import type { ColDef } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  ClipboardCheck,
  ClipboardCopy,
  Clock3,
  Cloud,
  Code2,
  Download,
  Factory,
  FileText,
  Layers,
  LayoutList,
  ListChecks,
  LoaderCircle,
  MapPin,
  MoreHorizontal,
  PackageCheck,
  Paintbrush,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  UserPlus,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { AdminDashboard } from "@/components/admin-dashboard";
import { AssignWorkDialog, type AssignTarget } from "@/components/assign-work";
import { EngineeringSyncReview } from "@/components/engineering-sync-review";
import { DocumentProgressPanel } from "@/components/document-progress";
import { ExpandableText } from "@/components/expandable-text";
import { FabricationDashboard } from "@/components/fabrication-dashboard";
import { FilesAndSource } from "@/components/manufacturing-file-link";
import { EngineeringOverrides } from "@/components/engineering-override-editor";
import { NotificationInbox } from "@/components/notification-inbox";
import { ProductionRequirementNotes } from "@/components/production-requirement-notes";
import { QualityControlDashboard } from "@/components/quality-control-dashboard";
import { RequirementHistory } from "@/components/requirement-history";
import { StorageLocationEditor, StorageLocationSelect } from "@/components/storage-location-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { BASE_ROW_SELECTION, DEFAULT_COL_DEF, isUserSelectionSource, partNumberColumn, rowsSelectedAtEvent, SELECTION_COLUMN_DEF, syncGridSelection, workspaceGridTheme } from "@/components/workspace-grid";
import { EmptyState, PartModelPreview, QualityFailureCallout, StatTiles, StatusBadge, StatusCell } from "@/components/workspace-ui";
import { documentProgress, syncedFrom } from "@/lib/document-progress";
import { mergeVisibleSelection, partitionSettled, postBulk, settleConcurrently } from "@/lib/bulk-selection";
import { formatShortDateTime } from "@/lib/date-format";
import { safeManufacturingFileName } from "@/lib/manufacturing/file-names";
import { requirementStatus, type ProductionStatus } from "@/lib/production-status";
import { nextWorkflowAction } from "@/lib/manufacturing-workflow";
import { isShopName } from "@/lib/profile-name";
import { invalidateManufacturingQueries, MANUFACTURING_QUERY_KEYS } from "@/lib/query-keys";
import { requestJson } from "@/lib/request-json";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { joinAuthorizedChannel } from "@/lib/supabase/realtime";
import { isPrintingOperation, PRINTER_LOCATIONS, STORAGE_LOCATIONS, type StorageLocation } from "@/lib/storage-locations";
import { cn } from "@/lib/utils";
import { PreferencesPage } from "@/components/preferences-page";
import { WORKSPACE_ROUTES, type WorkspaceView } from "@/lib/workspace-routes";
import {
  type CamHandoffPatch,
  type CotsRequirement,
  type ManufacturingOperation,
  type OperationActionPatch,
  type OperationQuantityAction,
  type OperationStatus,
  type OperationWorkType,
  type OperationsResponse,
} from "@/lib/types";

type QueueView = "available" | "mine" | "all";
type WorkTypeFilter = "all" | OperationWorkType;
type ManufacturingRealtimeStatus = "connecting" | "subscribed" | "disconnected";

const UNSYNCED = "__unsynced";
/**
 * Only the external Onshape sync marks parts as COTS, behind its SYNC_COTS_PARTS flag; apply the
 * 20260926000000_cots_parts migration before enabling that flag. Flip this to offer the "Show COTS" toggle.
 */
const COTS_TOGGLE_ENABLED = false;
const REALTIME_REFRESH_DEBOUNCE_MS = 300;
const REALTIME_REFRESH_JITTER_MS = 1_200;

const NAV_ITEMS: { id: Exclude<WorkspaceView, "preferences">; label: string; icon: LucideIcon; adminOnly?: boolean }[] = [
  { id: "operations", label: "Operations", icon: LayoutList },
  { id: "fabrication", label: "Finishing", icon: Paintbrush },
  { id: "production", label: "Production", icon: PackageCheck },
  { id: "qc", label: "QC", icon: ClipboardCheck, adminOnly: true },
  { id: "admin", label: "Admin", icon: ShieldCheck, adminOnly: true },
];

function activeManufacturingQueryKey(workspaceView: WorkspaceView) {
  if (workspaceView === "production") return "operations";
  // Shop changes alter what a staged sync would do; keep its review current.
  if (workspaceView === "sync") return "engineering-sync";
  return workspaceView;
}

interface ProductionRequirement extends Omit<CotsRequirement, "requirementId"> {
  key: string;
  requirementId: number | null;
  finishing: string | null;
  finishingComplete: boolean;
  qualityNotes: string;
  qualityReviewedBy: string | null;
  qualityReviewedAt: string | null;
  completedOperations: number;
  totalOperations: number;
  completedCamTasks: number;
  totalCamTasks: number;
  completedManufacturingOperations: number;
  totalManufacturingOperations: number;
  routingProgress: number;
  status: ProductionStatus;
  /** A purchased part with no routing; hidden unless "Show COTS" is on. */
  cots: boolean;
  operations: ManufacturingOperation[];
}

function cotsProductionRequirement(requirement: CotsRequirement): ProductionRequirement {
  return {
    ...requirement,
    key: `requirement:${requirement.requirementId}`,
    finishing: null,
    finishingComplete: true,
    qualityNotes: "",
    qualityReviewedBy: null,
    qualityReviewedAt: null,
    completedOperations: 0,
    totalOperations: 0,
    completedCamTasks: 0,
    totalCamTasks: 0,
    completedManufacturingOperations: 0,
    totalManufacturingOperations: 0,
    routingProgress: 0,
    status: "Off the Shelf",
    cots: true,
    operations: [],
  };
}

const gridTheme = workspaceGridTheme(52);

function ActionCell({ data, onOpen, user }: { data?: ManufacturingOperation; onOpen: (operation: ManufacturingOperation) => void; user: OperationsResponse["user"] }) {
  if (!data) return null;
  const claimable = workAllowed(data) && ["Ready", "In Progress"].includes(data.status) && data.availableQuantity > 0;
  const printable = workAllowed(data) && isPrintingOperation(data) && data.claimedQuantity > 0;
  const stealable = isOperationStealable(data, user);
  return (
    <div className="flex h-full items-center justify-end">
      <Button size="sm" variant={claimable || printable ? "default" : stealable ? "destructive" : "ghost"} onClick={() => onOpen(data)}>
        {claimable ? "Claim" : printable ? "Open" : stealable ? "Steal" : "Open"}<ChevronRight />
      </Button>
    </div>
  );
}

/**
 * Why a part can't be placed On Robot; empty when it can. The bulk location dialog and the detail
 * sheet share it so they agree, and it blocks exactly what onRobotAllowed rejects.
 */
function robotPlacementBlockers(part: ProductionRequirement) {
  return [
    part.obsolete ? "obsolete" : robotPlacementAllowed(part) ? "" : "inactive in the BOM",
    part.effectiveQcResult === "passed" ? "" : "QC required",
    part.finishingComplete ? "" : "finishing required",
  ].filter(Boolean);
}

function ProductionProgressCell({ data }: { data?: ProductionRequirement }) {
  if (!data) return null;
  if (data.cots) return <div className="flex h-full items-center text-xs text-muted-foreground">COTS · no routing</div>;
  return (
    <div className="flex h-full min-w-0 flex-col justify-center">
      <div className="mb-1.5 flex justify-between gap-3 text-xs">
        <span className="truncate">Mfg {data.completedManufacturingOperations}/{data.totalManufacturingOperations}{data.totalCamTasks > 0 ? ` · CAM ${data.completedCamTasks}/${data.totalCamTasks}` : ""}</span>
        <span className="font-semibold">{data.routingProgress}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${data.routingProgress}%` }} /></div>
    </div>
  );
}

function ProductionActionCell({ data, onOpen }: { data?: ProductionRequirement; onOpen: (requirement: ProductionRequirement) => void }) {
  if (!data) return null;
  return <div className="flex h-full items-center justify-end"><Button size="sm" variant="outline" onClick={() => onOpen(data)}>More details<ChevronRight /></Button></div>;
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function operationLabel(operation: Pick<ManufacturingOperation, "operationNumber" | "workType">) {
  return operation.workType === "CAM" ? `CAM for ${operation.operationNumber}` : operation.operationNumber;
}

function allocationForUser(operation: ManufacturingOperation, user: OperationsResponse["user"]) {
  if (!user) return { claimed: 0, completed: 0 };
  return operation.allocations.find((allocation) => allocation.userId === user.id)
    ?? operation.allocations.find((allocation) => allocation.name.toLocaleLowerCase() === user.name.toLocaleLowerCase())
    ?? { claimed: 0, completed: 0 };
}

function allocationBelongsToUser(allocation: ManufacturingOperation["allocations"][number], user: OperationsResponse["user"]) {
  if (!user) return false;
  return allocation.userId === user.id || allocation.name.toLocaleLowerCase() === user.name.toLocaleLowerCase();
}

function otherClaimants(operation: ManufacturingOperation, user: OperationsResponse["user"]) {
  return operation.allocations.filter((allocation) => allocation.claimed > 0 && !allocationBelongsToUser(allocation, user));
}

function isOperationStealable(operation: ManufacturingOperation, user: OperationsResponse["user"]) {
  return workAllowed(operation) && ["Ready", "In Progress"].includes(operation.status)
    && operation.availableQuantity === 0
    && otherClaimants(operation, user).length > 0;
}

function isOperationClaimable(operation: ManufacturingOperation) {
  return workAllowed(operation) && ["Ready", "In Progress"].includes(operation.status) && operation.availableQuantity > 0;
}

type BulkFileKind = "drawing-pdf" | "step";
const BULK_FILE_LABELS: Record<BulkFileKind, string> = { "drawing-pdf": "drawing", step: "STEP file" };
// Downloads are independent reads, so a few can run at once.
const BULK_DOWNLOAD_CONCURRENCY = 4;

/** Keeps every file in a bulk download distinct, since parts can share a file name. */
function uniqueFileName(operation: ManufacturingOperation, kind: BulkFileKind, used: Set<string>) {
  const name = kind === "step"
    ? safeManufacturingFileName(operation.stepName ?? "", `${operation.partNumber}.step`)
    : safeManufacturingFileName(operation.drawingPdfName ?? "", `${operation.partNumber}.pdf`);
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${stem} (${suffix})${extension}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

function saveBlobAs(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noreferrer";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately cancels the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

type BulkAction = Extract<OperationQuantityAction, "claim" | "complete">;

/** The parts of a PATCH /api/operations/:id response the dashboard reads. */
interface OperationActionResponse {
  updated?: Partial<ManufacturingOperation>;
  displaced?: { quantity: number }[];
  notificationDelivery?: { emailsFailed: number; emailsSkipped: number; unmappedRecipients: number };
}

/** Merges write responses into the cached operations; `patchFor` returns undefined for operations a write did not touch. */
function mergeOperationUpdates(queryClient: QueryClient, patchFor: (operation: ManufacturingOperation) => Partial<ManufacturingOperation> | undefined) {
  queryClient.setQueryData<OperationsResponse>(["operations"], (current) => current ? {
    ...current,
    operations: current.operations.map((operation) => {
      const patch = patchFor(operation);
      return patch ? { ...operation, ...patch } : operation;
    }),
  } : current);
}

function bulkActionPlan(operation: ManufacturingOperation, user: OperationsResponse["user"], view: QueueView) {
  if (!workAllowed(operation)) return null;
  const claimedQuantity = allocationForUser(operation, user).claimed;
  const claimable = isOperationClaimable(operation);
  if (view === "available") return claimable ? { action: "claim" as const, quantity: operation.availableQuantity } : null;
  if (view === "mine") return claimedQuantity > 0 ? { action: "complete" as const, quantity: claimedQuantity } : null;
  if (isPrintingOperation(operation) && operation.claimedQuantity > 0) return { action: "complete" as const, quantity: operation.claimedQuantity };
  if (operation.status === "Ready" && claimable) return { action: "claim" as const, quantity: operation.availableQuantity };
  if (claimedQuantity > 0) return { action: "complete" as const, quantity: claimedQuantity };
  return claimable ? { action: "claim" as const, quantity: operation.availableQuantity } : null;
}

const quantityActionCopy: Record<OperationQuantityAction, { title: string; button: string; success: string }> = {
  claim: { title: "Claim parts", button: "Claim", success: "Parts claimed" },
  release: { title: "Release claimed parts", button: "Release", success: "Claim released" },
  complete: { title: "Mark parts complete", button: "Complete", success: "Parts marked complete" },
  undo_complete: { title: "Undo completed parts", button: "Undo completion", success: "Completion undone" },
};

const inverseQuantityAction: Record<OperationQuantityAction, OperationQuantityAction> = {
  claim: "release",
  release: "claim",
  complete: "undo_complete",
  undo_complete: "complete",
};


function ProductionOverview({
  canForceQc,
  operations,
  cotsRequirements,
  isLoading,
  isError,
  errorMessage,
  onRetry,
}: {
  canForceQc: boolean;
  operations: ManufacturingOperation[];
  cotsRequirements: CotsRequirement[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "Obsolete" | ProductionStatus>("all");
  const [showHidden, setShowHidden] = useState(false);
  const [showCots, setShowCots] = useState(false);
  const [sourceDocument, setSourceDocument] = useState("all");
  const [location, setLocation] = useState("all");
  /** A synced-from document, "" for unsynced requirements, or null for all. */
  const [origin, setOrigin] = useState<string | null>(null);
  const [selectedRequirementKey, setSelectedRequirementKey] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const [locationIds, setLocationIds] = useState<number[]>([]);
  const requirementsGridRef = useRef<AgGridReact<ProductionRequirement>>(null);
  const [locationDialogOpen, setLocationDialogOpen] = useState(false);
  const [forceQcDialogOpen, setForceQcDialogOpen] = useState(false);
  const [moveLocation, setMoveLocation] = useState<StorageLocation | null>(null);
  const requirements = useMemo<ProductionRequirement[]>(() => {
    const grouped = new Map<string, ManufacturingOperation[]>();

    for (const operation of operations) {
      const key = operation.requirementId !== null
        ? `requirement:${operation.requirementId}`
        : `${operation.assemblyNumber}|${operation.partNumber}|${operation.revision ?? ""}`;
      grouped.set(key, [...(grouped.get(key) ?? []), operation]);
    }

    const routed = [...grouped.entries()].map(([key, routedOperations]): ProductionRequirement => {
      const complete = (operation: ManufacturingOperation) => operation.status === "Complete";
      const camTasks = routedOperations.filter((operation) => operation.workType === "CAM");
      const manufacturingOperations = routedOperations.filter((operation) => operation.workType === "Manufacturing");
      const completedOperations = routedOperations.filter(complete).length;
      return {
        // Requirement-level fields repeat on every operation, so take them from the first.
        ...routedOperations[0],
        key,
        cots: false,
        vendor: null,
        completedOperations,
        totalOperations: routedOperations.length,
        completedCamTasks: camTasks.filter(complete).length,
        totalCamTasks: camTasks.length,
        completedManufacturingOperations: manufacturingOperations.filter(complete).length,
        totalManufacturingOperations: manufacturingOperations.length,
        routingProgress: Math.round((completedOperations / routedOperations.length) * 100),
        status: requirementStatus(routedOperations),
        operations: [...routedOperations].sort((a, b) => a.operationNumber.localeCompare(b.operationNumber)
          || Number(a.workType === "Manufacturing") - Number(b.workType === "Manufacturing")
          || a.id - b.id),
      };
    });
    return [...routed, ...cotsRequirements.map(cotsProductionRequirement)];
  }, [operations, cotsRequirements]);

  const isListed = useCallback((requirement: ProductionRequirement) =>
    (!requirement.hidden || canForceQc && showHidden) && (!requirement.cots || showCots), [canForceQc, showHidden, showCots]);
  const cotsCount = useMemo(() => requirements.filter((requirement) => requirement.cots && (!requirement.hidden || canForceQc && showHidden)).length,
    [requirements, canForceQc, showHidden]);

  const visibleRequirements = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    const filtered = requirements.filter((requirement) => {
      if (!isListed(requirement)) return false;
      if (status === "Obsolete" ? !requirement.obsolete : status !== "all" && requirement.status !== status) return false;
      if (sourceDocument === "missing" && requirement.documentName) return false;
      if (sourceDocument !== "all" && sourceDocument !== "missing" && requirement.documentName !== sourceDocument) return false;
      if (location === "unassigned" && requirement.storageLocation) return false;
      if (location !== "all" && location !== "unassigned" && requirement.storageLocation !== location) return false;
      if (origin !== null && syncedFrom(requirement) !== origin) return false;
      if (term && ![
        requirement.obsolete ? "obsolete" : "",
        requirement.partNumber,
        requirement.revision,
        requirement.partName,
        requirement.cots ? "cots" : "",
        requirement.vendor,
        requirement.assemblyNumber,
        requirement.documentName,
        requirement.syncedFromDocument,
        requirement.storageLocation,
        requirement.productionNotes,
        requirement.qualityNotes,
        requirement.lastQualityFailure?.notes,
      ].join(" ").toLocaleLowerCase().includes(term)) return false;
      return true;
    });

    return [...filtered].sort((a, b) => (a.documentName ?? "").localeCompare(b.documentName ?? "") || a.partNumber.localeCompare(b.partNumber));
  }, [origin, isListed, location, requirements, search, sourceDocument, status]);

  const sourceDocuments = useMemo(() => [...new Set(requirements.flatMap((requirement) => requirement.documentName ? [requirement.documentName] : []))].sort(), [requirements]);
  const locations = useMemo(() => [...new Set(requirements.flatMap((requirement) => requirement.storageLocation ? [requirement.storageLocation] : []))].sort(), [requirements]);

  const origins = useMemo(() => documentProgress(requirements.filter(isListed)), [requirements, isListed]);

  const summary = useMemo(() => {
    const listed = requirements.filter(isListed);
    return {
      total: listed.length,
      complete: listed.filter((requirement) => requirement.status === "Complete").length,
      active: listed.filter((requirement) => requirement.status === "In Progress").length,
      attention: listed.filter((requirement) => requirement.obsolete || requirement.status === "Blocked").length,
    };
  }, [requirements, isListed]);
  const selectedRequirement = requirements.find((requirement) => requirement.key === selectedRequirementKey) ?? null;
  const openRequirement = (requirement: ProductionRequirement) => setSelectedRequirementKey(requirement.key);
  const selectedParts = requirements.filter((part) => isListed(part) && part.requirementId !== null && locationIds.includes(part.requirementId));
  const blockedParts = selectedParts.filter((part) => robotPlacementBlockers(part).length > 0);
  const forceQcParts = selectedParts.flatMap((part) => part.requirementId === null ? [] : [{ ...part, requirementId: part.requirementId }]);
  const forceQcEligibleCount = forceQcParts.filter((part) => !forceQcBlocker(part)).length;
  const visibleIds = visibleRequirements.flatMap((part) => part.requirementId === null ? [] : [part.requirementId]);
  const togglePart = useCallback((id: number, checked: boolean) => {
    setLocationIds((ids) => checked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id));
  }, []);
  const syncRequirementSelection = useCallback(() => {
    const selectedIds = new Set(locationIds);
    syncGridSelection(requirementsGridRef.current?.api, (part) => part.requirementId !== null && selectedIds.has(part.requirementId));
  }, [locationIds]);
  useEffect(() => { syncRequirementSelection(); }, [syncRequirementSelection, visibleRequirements]);
  const locationMutation = useMutation({
    mutationFn: async () => {
      if (!moveLocation || !selectedParts.length) throw new Error("Select parts and a location");
      if (moveLocation === "On Robot" && blockedParts.length) throw new Error("Selected parts still require QC or finishing");
      const results = await postBulk("/api/requirements/bulk/location", selectedParts, {
        body: (parts) => ({ requirementIds: parts.map((part) => part.requirementId), location: moveLocation }),
        fallbackError: "Unable to update location",
      });
      return {
        succeeded: results.flatMap((result, index) => result.status === "fulfilled" ? [selectedParts[index].requirementId!] : []),
        errors: results.flatMap((result, index) => result.status === "rejected"
          ? [`${selectedParts[index].partNumber}: ${result.reason instanceof Error ? result.reason.message : "Unable to update location"}`] : []),
      };
    },
    onSuccess: ({ succeeded, errors }) => {
      setLocationIds((ids) => ids.filter((id) => !succeeded.includes(id)));
      if (errors.length) toast.warning(`Updated ${succeeded.length} part locations; ${errors.length} failed and remain selected.`, { description: errors.join("; ") });
      else { toast.success(`Location updated for ${succeeded.length} part requirements`); setLocationDialogOpen(false); }
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => { void invalidateManufacturingQueries(queryClient); },
  });
  const columnDefs = useMemo<ColDef<ProductionRequirement>[]>(() => [
    partNumberColumn,
    { field: "revision", headerName: "REVISION", width: 104, valueFormatter: ({ value }) => value || "—" },
    { field: "partName", headerName: "DESCRIPTION", minWidth: 230, flex: 1 },
    { field: "documentName", headerName: "SOURCE DOCUMENT", minWidth: 175, cellClass: "font-mono", valueFormatter: ({ value, data }) => value || (data?.cots ? "—" : "Not synced") },
    { colId: "syncedFrom", headerName: "SYNCED FROM", minWidth: 150, cellClass: "font-mono", valueGetter: ({ data }) => data ? syncedFrom(data) : "", valueFormatter: ({ value }) => value || "Not synced" },
    { field: "storageLocation", headerName: "LOCATION", minWidth: 150, valueFormatter: ({ value }) => value || "Not recorded" },
    { field: "quantity", headerName: "QTY", width: 90, filter: "agNumberColumnFilter" },
    { field: "routingProgress", headerName: "ROUTING PROGRESS", minWidth: 230, cellRenderer: ProductionProgressCell },
    { field: "status", headerName: "STATUS", minWidth: 145, cellRenderer: StatusCell },
    { headerName: "", width: 142, pinned: "right", sortable: false, filter: false, resizable: false, cellRenderer: ProductionActionCell, cellRendererParams: { onOpen: openRequirement } },
  ], []);
  const requirementRowSelection = useMemo(() => ({
    ...BASE_ROW_SELECTION,
    selectAll: "all" as const,
    isRowSelectable: ({ data }: { data?: ProductionRequirement }) => data?.requirementId != null,
  }), []);

  return (
    <section className="mx-auto max-w-[1800px] px-4 py-5 md:px-7 md:py-7">
      <div className="mb-5 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary"><span className="size-2 rounded-full bg-blue-500 shadow-[0_0_0_4px_rgba(59,130,246,.12)]" /> Production overview</div>
          <h1 className="text-3xl font-bold tracking-[-.035em] md:text-[2.55rem]">Production requirements</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">Track each part through its routed operations and see what is complete, active, or needs attention.</p>
        </div>
        <StatTiles className="grid grid-cols-2 gap-2 sm:grid-cols-4" items={[
          { label: "Requirements", value: summary.total, icon: PackageCheck, tone: "text-slate-700 bg-slate-100 dark:text-slate-200 dark:bg-slate-400/15" },
          { label: "In progress", value: summary.active, icon: Clock3, tone: "text-blue-700 bg-blue-50 dark:text-blue-300 dark:bg-blue-400/15" },
          { label: "Attention", value: summary.attention, icon: TriangleAlert, tone: "text-amber-800 bg-amber-50 dark:text-amber-300 dark:bg-amber-400/15" },
          { label: "Complete", value: summary.complete, icon: Check, tone: "text-violet-700 bg-violet-50 dark:text-violet-300 dark:bg-violet-400/15" },
        ]} />
      </div>

      {!isLoading && !isError && <DocumentProgressPanel documents={origins} selected={origin} onSelect={setOrigin} />}

      <div className="overflow-hidden rounded-2xl border bg-card shadow-[0_14px_42px_rgba(15,23,42,.055)]">
        <div className="border-b bg-muted/25 p-3 md:p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="order-1 min-w-52">
              <h2 className="font-semibold">Routed parts</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Grouped by source document and part number.</p>
            </div>
            <div className="order-2 grid w-full basis-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[minmax(15rem,1fr)_12rem_14rem_13rem_13rem]">
            <div className="relative min-w-0">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 bg-card pl-9" placeholder="Search part, revision, assembly, document…" />
            </div>
            <Select items={{ all: "All statuses" }} value={status} onValueChange={(value) => setStatus((value ?? "all") as "all" | "Obsolete" | ProductionStatus)}>
              <SelectTrigger className="h-9 w-full bg-card xl:w-48"><SlidersHorizontal className="text-muted-foreground" /><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="Obsolete">Obsolete</SelectItem>{(["Planned", "Ready", "In Progress", "Blocked", "QC Pending", "Finishing Pending", "Complete", "Off the Shelf"] as ProductionStatus[]).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
            </Select>
            <Select items={{ all: "All source documents", missing: "Not synced" }} value={sourceDocument} onValueChange={(value) => setSourceDocument(value ?? "all")}>
              <SelectTrigger className="h-9 w-full bg-card xl:w-56"><FileText className="text-muted-foreground" /><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All source documents</SelectItem>{sourceDocuments.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}<SelectItem value="missing">Not synced</SelectItem></SelectContent>
            </Select>
            <Select items={{ all: "All locations", unassigned: "Not recorded" }} value={location} onValueChange={(value) => setLocation(value ?? "all")}>
              <SelectTrigger className="h-9 w-full bg-card xl:w-52"><MapPin className="text-muted-foreground" /><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All locations</SelectItem>{locations.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}<SelectItem value="unassigned">Not recorded</SelectItem></SelectContent>
            </Select>
            <Select value={origin === null ? "all" : origin === "" ? UNSYNCED : origin} onValueChange={(value) => setOrigin(!value || value === "all" ? null : value === UNSYNCED ? "" : value)}>
              <SelectTrigger className="h-9 w-full bg-card xl:w-52" aria-label="Synced from"><Layers className="text-muted-foreground" /><SelectValue placeholder="Synced from any document">{origin === null ? "Synced from any document" : `Synced from ${origin || "nothing"}`}</SelectValue></SelectTrigger>
              <SelectContent><SelectItem value="all">Synced from any document</SelectItem>{origins.map((item) => <SelectItem key={item.document || UNSYNCED} value={item.document || UNSYNCED}>{item.document || "Not synced"}</SelectItem>)}</SelectContent>
            </Select>
            </div>
            <div className="order-1 flex w-full flex-wrap items-center justify-between gap-3 sm:ml-auto sm:w-auto">
              <div className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground"><SlidersHorizontal className="size-3.5" /> {visibleRequirements.length} shown{selectedParts.length > 0 ? ` · ${selectedParts.length} selected` : ""}</div>
              {COTS_TOGGLE_ENABLED && <label className="flex items-center gap-2 text-sm" title="Purchased parts with no routing"><Checkbox checked={showCots} onCheckedChange={(checked) => setShowCots(Boolean(checked))} />Show COTS{cotsCount > 0 ? ` (${cotsCount})` : ""}</label>}
              {canForceQc && <label className="flex items-center gap-2 text-sm"><Checkbox checked={showHidden} onCheckedChange={(checked) => setShowHidden(Boolean(checked))} />Show hidden</label>}
              <Button size="sm" disabled={!selectedParts.length || locationMutation.isPending} onClick={() => { setMoveLocation(null); setLocationDialogOpen(true); }}><MapPin /> Bulk set location{selectedParts.length > 0 ? ` (${selectedParts.length})` : ""}</Button>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button size="sm" variant="outline" className="w-8 px-0" aria-label="More bulk actions" disabled={locationMutation.isPending} />}>
                  <ChevronDown className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {canForceQc && <DropdownMenuItem disabled={!forceQcEligibleCount} onClick={() => setForceQcDialogOpen(true)}><ShieldCheck /> Force QC{forceQcEligibleCount > 0 ? ` (${forceQcEligibleCount})` : ""}</DropdownMenuItem>}
                  {canForceQc && <DropdownMenuSeparator />}
                  <DropdownMenuItem disabled={!locationIds.length} onClick={() => setLocationIds([])}>Clear selection</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-3 p-5">{Array.from({ length: 7 }).map((_, index) => <Skeleton key={index} className="h-11 w-full" />)}</div>
        ) : isError ? (
          <EmptyState icon={XCircle} iconClassName="size-9 text-destructive" title="Couldn’t load production requirements" message={errorMessage} messageClassName="max-w-md"><Button className="mt-4" onClick={onRetry}>Try again</Button></EmptyState>
        ) : requirements.length === 0 ? (
          <EmptyState icon={PackageCheck} iconClassName="size-10 text-muted-foreground/60" title="No routed parts" message="Production requirements will appear after operations are added to an active routing." />
        ) : visibleRequirements.length === 0 ? (
          <EmptyState icon={Search} iconClassName="size-10 text-muted-foreground/60" title="No requirements match" message="Try another status, source document, or location, or clear the search."><Button variant="outline" className="mt-4" onClick={() => { setSearch(""); setStatus("all"); setSourceDocument("all"); setLocation("all"); setOrigin(null); }}>Clear filters</Button></EmptyState>
        ) : (
          <>
            <div className="hidden h-[min(59vh,680px)] min-h-[430px] md:block">
              <AgGridReact<ProductionRequirement>
                ref={requirementsGridRef}
                theme={gridTheme}
                rowData={visibleRequirements}
                columnDefs={columnDefs}
                rowSelection={requirementRowSelection}
                selectionColumnDef={SELECTION_COLUMN_DEF}
                onGridReady={syncRequirementSelection}
                onRowDataUpdated={syncRequirementSelection}
                onSelectionChanged={(event) => {
                  if (!isUserSelectionSource(event.source)) return;
                  const selectedVisibleIds = rowsSelectedAtEvent(event).flatMap((part) => part.requirementId === null ? [] : [part.requirementId]);
                  setLocationIds((current) => mergeVisibleSelection(current, visibleIds, selectedVisibleIds));
                }}
                defaultColDef={DEFAULT_COL_DEF}
                // Without partialColumnState the grid drops the column definitions' pinning.
                initialState={{ partialColumnState: true, sort: { sortModel: [{ colId: "documentName", sort: "asc" }] } }}
                getRowId={({ data }) => data.key}
                onRowDoubleClicked={({ data }) => data && openRequirement(data)}
                pagination
                paginationPageSize={25}
                paginationPageSizeSelector={[10, 25, 50]}
                animateRows
              />
            </div>
            <div className="divide-y md:hidden">
              {visibleRequirements.map((requirement) => (
                <article key={requirement.key} className="flex items-start gap-3 p-4 transition hover:bg-muted/40">
                  <Checkbox className="mt-1" aria-label={`Select ${requirement.partNumber}`} checked={requirement.requirementId !== null && locationIds.includes(requirement.requirementId)} disabled={requirement.requirementId === null || locationMutation.isPending} onCheckedChange={(checked) => requirement.requirementId !== null && togglePart(requirement.requirementId, Boolean(checked))} />
                  <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3"><div><p className="font-mono text-xs font-bold text-primary"><CopyPartNumber partNumber={requirement.partNumber} /> <ObsoleteBadge obsolete={requirement.obsolete} /> <HiddenBadge hidden={requirement.hidden} /></p><h3 className="mt-1 font-semibold">{requirement.partName}</h3><p className="mt-1 font-mono text-[11px] text-muted-foreground">Rev {requirement.revision ?? "—"} · {requirement.documentName ?? (requirement.cots ? "COTS" : "Document not synced")}{requirement.syncedFromDocument && requirement.syncedFromDocument !== requirement.documentName ? ` via ${requirement.syncedFromDocument}` : ""} · Qty {requirement.quantity}</p><p className="mt-1 text-xs text-muted-foreground">Location: {requirement.storageLocation ?? "Not recorded"}</p></div><StatusBadge status={requirement.status} /></div>
                   {requirement.cots ? <p className="mt-3 text-xs text-muted-foreground">COTS · no routing</p> : <div className="mt-3"><div className="mb-1.5 flex justify-between text-xs text-muted-foreground"><span>Mfg {requirement.completedManufacturingOperations}/{requirement.totalManufacturingOperations}{requirement.totalCamTasks > 0 ? ` · CAM ${requirement.completedCamTasks}/${requirement.totalCamTasks}` : ""}</span><span className="font-semibold text-foreground">{requirement.routingProgress}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${requirement.routingProgress}%` }} /></div></div>}
                   <Button className="mt-3 w-full" variant="outline" onClick={() => setSelectedRequirementKey(requirement.key)}>More details<ChevronRight /></Button>
                  </div>
                 </article>
              ))}
            </div>
          </>
        )}
      </div>

      <Dialog open={locationDialogOpen} onOpenChange={(open) => { if (!locationMutation.isPending) setLocationDialogOpen(open); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Change part locations</DialogTitle><DialogDescription>Set one location for {selectedParts.length} selected part requirements. This applies to all quantities and operations of each requirement.</DialogDescription></DialogHeader>
          <StorageLocationSelect showUnavailableOnRobot value={moveLocation} onChange={setMoveLocation} emptyLabel="Choose a location" disabled={locationMutation.isPending} allowOnRobot={selectedParts.length > 0 && blockedParts.length === 0} />
          {blockedParts.length > 0 && <p className="max-h-40 overflow-y-auto text-sm text-muted-foreground">On Robot requires passed QC and completed finishing: {blockedParts.map((part) => `${part.partNumber} (${robotPlacementBlockers(part).join(", ")})`).join("; ")}.</p>}
          {selectedParts.some((part) => !visibleIds.includes(part.requirementId!)) && <p className="text-sm text-amber-700 dark:text-amber-300">Includes selected parts hidden by the current filters.</p>}
          <DialogFooter><Button variant="outline" disabled={locationMutation.isPending} onClick={() => setLocationDialogOpen(false)}>Cancel</Button><Button disabled={!moveLocation || !selectedParts.length || locationMutation.isPending || (moveLocation === "On Robot" && blockedParts.length > 0)} onClick={() => locationMutation.mutate()}>{locationMutation.isPending && <LoaderCircle className="animate-spin" />}Set location</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {canForceQc && <BulkForceQcDialog
        open={forceQcDialogOpen}
        onOpenChange={setForceQcDialogOpen}
        requirements={forceQcParts}
        onFinished={(succeeded) => setLocationIds((ids) => ids.filter((id) => !succeeded.includes(id)))}
      />}
      <Sheet open={Boolean(selectedRequirement)} onOpenChange={(open) => !open && setSelectedRequirementKey(null)}>
        <SheetContent detailView className="w-full overflow-y-auto sm:max-w-2xl">
          {selectedRequirement && (
            <>
              <SheetHeader className="border-b p-6 pr-14">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <StatusBadge status={selectedRequirement.status} /><ObsoleteBadge obsolete={selectedRequirement.obsolete} /><HiddenBadge hidden={selectedRequirement.hidden} />
                  {selectedRequirement.cots ? <Badge variant="outline">COTS</Badge> : <><Badge variant="outline">{selectedRequirement.requirementStatus}</Badge>
                  <Badge variant="outline" className={cn(
                    selectedRequirement.effectiveQcResult === "passed" && "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200",
                    selectedRequirement.effectiveQcResult === "failed" && "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-200",
                  )}>
                    {selectedRequirement.effectiveQcResult === "passed" ? "QC passed" : selectedRequirement.effectiveQcResult === "failed" ? "QC failed" : "QC pending"}
                  </Badge></>}
                </div>
                <SheetTitle className="text-2xl font-bold tracking-tight">{selectedRequirement.partName}</SheetTitle>
                <SheetDescription className="font-mono text-xs font-semibold text-primary"><CopyPartNumber partNumber={selectedRequirement.partNumber} />{selectedRequirement.revision ? ` · Rev ${selectedRequirement.revision}` : ""}</SheetDescription>
              </SheetHeader>

              <div className="detail-sections p-6"><div className="detail-columns space-y-6">
                <ObsoleteWarning obsolete={selectedRequirement.obsolete} onRobot={selectedRequirement.storageLocation === "On Robot"} />
                {selectedRequirement.requirementId !== null && <RequirementObsoletion key={`obsoletion:${selectedRequirement.requirementId}`} requirementId={selectedRequirement.requirementId} state={selectedRequirement} />}
                {canForceQc && selectedRequirement.requirementId !== null && <RequirementVisibility key={`visibility:${selectedRequirement.requirementId}`} requirementId={selectedRequirement.requirementId} state={selectedRequirement} />}
                {selectedRequirement.operations[0] && (
                  <section>
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">3D part preview</h3>
                    <PartModelPreview
                      src={`/api/operations/${selectedRequirement.operations[0].id}/preview`}
                      partName={`${selectedRequirement.partNumber} ${selectedRequirement.partName}`}
                    />
                  </section>
                )}

                <section>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">Requirement details</h3>
                  <div className="grid grid-cols-2 overflow-hidden rounded-xl border">
                    {(selectedRequirement.cots ? [
                      ["Production key", selectedRequirement.requirementKey || "Not synced"],
                      ["Synced from", selectedRequirement.sourceRoot
                        ? `${syncedFrom(selectedRequirement) || "Unknown document"} · root ${selectedRequirement.sourceRoot}` : "Not synced"],
                      ["Assembly", selectedRequirement.assemblyNumber],
                      ["Configuration", selectedRequirement.configuration || "Default"],
                      ["Required part revision", selectedRequirement.requiredPartRevision || selectedRequirement.revision || "—"],
                      ["Required quantity", String(selectedRequirement.quantity)],
                      ["Vendor", selectedRequirement.vendor || "Not specified"],
                      ["BOM positions", selectedRequirement.bomPositions || "Not specified"],
                      ["Active in BOM", selectedRequirement.activeInBom ? "Yes" : "No"],
                      ["Engineering changed", selectedRequirement.engineeringChanged ? "Yes" : "No"],
                    ] : [
                      ["Production key", selectedRequirement.requirementKey || "Not synced"],
                      ["Source document", selectedRequirement.documentName || "Not synced"],
                      ["Synced from", selectedRequirement.sourceRoot
                        ? `${syncedFrom(selectedRequirement) || "Unknown document"} · root ${selectedRequirement.sourceRoot}` : "Not synced"],
                      ["Assembly", selectedRequirement.assemblyNumber],
                      ["Source assembly revision", selectedRequirement.sourceAssemblyRevision || "—"],
                      ["Configuration", selectedRequirement.configuration || "Default"],
                      ["Required part revision", selectedRequirement.requiredPartRevision || selectedRequirement.revision || "—"],
                      ["Required quantity", String(selectedRequirement.quantity)],
                      ["Material", selectedRequirement.material || "Not specified"],
                      ["Finish", selectedRequirement.finishing || "None"],
                      ["BOM positions", selectedRequirement.bomPositions || "Not specified"],
                      ["Requirement assignment", selectedRequirement.requirementMachinist || "Unassigned"],
                      ["Disposition", selectedRequirement.disposition || "Not recorded"],
                      ["Active in BOM", selectedRequirement.activeInBom ? "Yes" : "No"],
                      ["Engineering changed", selectedRequirement.engineeringChanged ? "Yes" : "No"],
                      ["Relevant operations", String(selectedRequirement.totalOperations)],
                    ]).map(([label, value], index, details) => (
                      <div key={label} className={cn("p-3", index % 2 === 0 && "border-r", index < details.length - 2 && "border-b")}>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
                        <p className="mt-1 break-words text-sm font-semibold">
                          {label === "Configuration" || label === "Production key"
                            ? <ExpandableText text={value} maxLength={100} />
                            : value}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                {canForceQc && selectedRequirement.requirementId !== null && (
                  <EngineeringOverrides
                    key={`engineering:${selectedRequirement.requirementId}`}
                    requirementId={selectedRequirement.requirementId}
                    partNumber={selectedRequirement.partNumber}
                    obsolete={selectedRequirement.obsolete}
                    activeInBom={selectedRequirement.activeInBom}
                  />
                )}

                <QualityFailureCallout failure={selectedRequirement.lastQualityFailure} />

                {selectedRequirement.requirementId !== null && (
                  <ProductionRequirementNotes
                    key={`notes:${selectedRequirement.requirementId}`}
                    requirementId={selectedRequirement.requirementId}
                    notes={selectedRequirement.productionNotes}
                  />
                )}

                {selectedRequirement.requirementId !== null && (
                  <section>
                    <StorageLocationEditor
                      requirementId={selectedRequirement.requirementId}
                      value={selectedRequirement.storageLocation}
                      updatedBy={selectedRequirement.locationUpdatedBy}
                      updatedAt={selectedRequirement.locationUpdatedAt}
                      allowOnRobot={robotPlacementBlockers(selectedRequirement).length === 0}
                    />
                    {!selectedRequirement.cots && !(selectedRequirement.effectiveQcResult === "passed" && selectedRequirement.finishingComplete) && (
                      <p className="mt-2 text-xs text-muted-foreground">“On Robot” becomes available after QC passes and any required finishing is complete.</p>
                    )}
                  </section>
                )}

                {!selectedRequirement.cots && <section>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">Quality review</h3>
                    {canForceQc && selectedRequirement.requirementId !== null && !forceQcBlocker({ ...selectedRequirement, requirementId: selectedRequirement.requirementId }) && (
                      <ForceQcButton
                        key={`force-qc:${selectedRequirement.requirementId}`}
                        requirementId={selectedRequirement.requirementId}
                        label={selectedRequirement.partNumber}
                        storageLocation={selectedRequirement.storageLocation}
                        locationUpdatedBy={selectedRequirement.locationUpdatedBy}
                        locationUpdatedAt={selectedRequirement.locationUpdatedAt}
                      />
                    )}
                  </div>
                  <div className="rounded-xl border bg-muted/20 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold">{selectedRequirement.effectiveQcResult === "passed" ? "Passed" : selectedRequirement.effectiveQcResult === "failed" ? "Failed" : "Not yet inspected"}</p>
                      {selectedRequirement.qualityReviewedAt && <p className="text-xs text-muted-foreground">{formatShortDateTime(selectedRequirement.qualityReviewedAt)}{selectedRequirement.qualityReviewedBy ? ` · ${selectedRequirement.qualityReviewedBy}` : ""}</p>}
                    </div>
                    <p className={cn("mt-2 whitespace-pre-wrap text-sm", selectedRequirement.qualityNotes ? "text-foreground" : "text-muted-foreground")}>{selectedRequirement.qualityNotes || "No inspection notes recorded."}</p>
                  </div>
                </section>}

                <FilesAndSource basePath="/api/operations" part={selectedRequirement.operations[0]} onshapeUrl={selectedRequirement.onshapeUrl} />

                {selectedRequirement.cots ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">COTS parts are purchased, so they have no operations. Record where they are stored above.</p> : <section>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h3 className="text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">Relevant operations</h3>
                    <span className="text-xs text-muted-foreground">{selectedRequirement.completedOperations}/{selectedRequirement.totalOperations} complete</span>
                  </div>
                  <div className="space-y-2">
                    {selectedRequirement.operations.map((operation) => (
                      <article key={operation.id} className="rounded-xl border p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{operationLabel(operation)}</Badge><Badge variant="outline">{operation.workType}</Badge></div>
                            <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold"><Wrench className="size-4 text-muted-foreground" />{operation.machine}</p>
                          </div>
                          <StatusBadge status={operation.status} />
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
                          <div><span className="text-muted-foreground">Task qty</span><p className="mt-0.5 font-semibold">{operation.taskQuantity}</p></div>
                          <div><span className="text-muted-foreground">Claimed</span><p className="mt-0.5 font-semibold">{operation.claimedQuantity}</p></div>
                          <div><span className="text-muted-foreground">Completed</span><p className="mt-0.5 font-semibold">{operation.completedQuantity}</p></div>
                          <div><span className="text-muted-foreground">Machinist</span><p className="mt-0.5 font-semibold">{operation.machinist || "Unclaimed"}</p></div>
                        </div>
                        {(operation.startedAt || operation.completedAt) && <p className="mt-3 text-xs text-muted-foreground">Started {formatShortDateTime(operation.startedAt)} · Finished {formatShortDateTime(operation.completedAt)}</p>}
                        {operation.workType === "CAM" && (operation.camProgramPath || operation.camNotes) && (
                          <div className="mt-3 rounded-lg bg-muted/50 p-3 text-xs"><p className="font-semibold">CAM handoff</p>{operation.camProgramPath && <p className="mt-1 break-all font-mono text-muted-foreground">{operation.camProgramPath}</p>}{operation.camNotes && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{operation.camNotes}</p>}</div>
                        )}
                      </article>
                    ))}
                  </div>
                </section>}

                {selectedRequirement.requirementId !== null && <RequirementHistory key={`history:${selectedRequirement.requirementId}`} requirementId={selectedRequirement.requirementId} />}
              </div></div>

              <SheetFooter className="sticky bottom-0 border-t bg-card/95 p-4 backdrop-blur"><Button variant="outline" onClick={() => setSelectedRequirementKey(null)}>Close</Button></SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

export function ManufacturingDashboard({ workspaceView }: { workspaceView: WorkspaceView }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const operationsGridRef = useRef<AgGridReact<ManufacturingOperation>>(null);
  const [view, setView] = useState<QueueView>("available");
  const [showCompletedWork, setShowCompletedWork] = useState(false);
  const [workType, setWorkType] = useState<WorkTypeFilter>("all");
  const [machine, setMachine] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [sourceDocument, setSourceDocument] = useState("all");
  const [search, setSearch] = useState("");
  const [bulkSelectedIds, setBulkSelectedIds] = useState<number[]>([]);
  const [bulkActionDialogOpen, setBulkActionDialogOpen] = useState(false);
  const [bulkCamProgramPath, setBulkCamProgramPath] = useState("");
  const [bulkCamNotes, setBulkCamNotes] = useState("");
  const [bulkLocation, setBulkLocation] = useState<StorageLocation | null>(null);
  const [bulkLocationDialogOpen, setBulkLocationDialogOpen] = useState(false);
  const [bulkMoveLocation, setBulkMoveLocation] = useState<StorageLocation | null>(null);
  const [bulkReleaseDialogOpen, setBulkReleaseDialogOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [quantityDialog, setQuantityDialog] = useState<{ action: OperationQuantityAction; max: number; completeAllClaims?: boolean } | null>(null);
  const [quantityLocation, setQuantityLocation] = useState<StorageLocation | null>(null);
  const [quantityDraft, setQuantityDraft] = useState("1");
  const [camCompletionOpen, setCamCompletionOpen] = useState(false);
  const [camHandoffEditOpen, setCamHandoffEditOpen] = useState(false);
  const [camCompletedBy, setCamCompletedBy] = useState("");
  const [camProgramPath, setCamProgramPath] = useState("");
  const [camNotes, setCamNotes] = useState("");
  const [stealDialogOpen, setStealDialogOpen] = useState(false);
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [assignTargets, setAssignTargets] = useState<AssignTarget[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastInitial, setLastInitial] = useState("");
  const [realtimeStatus, setRealtimeStatus] = useState<ManufacturingRealtimeStatus>(() => isSupabaseConfigured() ? "connecting" : "disconnected");

  const query = useQuery(operationsQuery);
  // The operations route answers only approved users, so loaded data always carries an approved user.
  const user = query.data?.user ?? null;
  const isAdmin = user?.role === "admin";
  const userName = user?.name ?? "Machinist";
  const navItems = NAV_ITEMS.filter((item) => isAdmin || !item.adminOnly);
  // The Onshape sync review lives under Admin.
  const isCurrentNav = (id: WorkspaceView) => workspaceView === id || id === "admin" && workspaceView === "sync";

  const refreshManufacturingData = useCallback(() => {
    const activeKey = activeManufacturingQueryKey(workspaceView);
    void queryClient.invalidateQueries(
      { queryKey: [activeKey] },
      // Realtime may arrive while the mutation's own refresh is running. Keep
      // that request instead of cancelling it and starting another cold read.
      { cancelRefetch: false },
    );

    // Other workspaces can refresh when opened; marking them stale does not
    // fan out more HTTP requests while they are not visible.
    for (const key of MANUFACTURING_QUERY_KEYS) {
      if (key !== activeKey) void queryClient.invalidateQueries({ queryKey: [key], refetchType: "none" });
    }
  }, [queryClient, workspaceView]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;

    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (!cancelled) refreshManufacturingData();
      }, REALTIME_REFRESH_DEBOUNCE_MS + Math.random() * REALTIME_REFRESH_JITTER_MS);
    };

    const leave = joinAuthorizedChannel("Manufacturing", (supabase) => supabase
      .channel("manufacturing:changes", { config: { private: true } })
      .on("broadcast", { event: "changed" }, scheduleRefresh), {
      onSubscribed: () => {
        setRealtimeStatus("subscribed");
        // Close the gap between the initial HTTP read and channel join.
        scheduleRefresh();
      },
      onDisconnected: () => setRealtimeStatus("disconnected"),
    });

    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      leave();
    };
  }, [userId, refreshManufacturingData]);

  useEffect(() => {
    if (query.error instanceof Error && query.error.message === "AUTH_REQUIRED") router.replace("/login");
    if (query.error instanceof Error && query.error.message === "APPROVAL_REQUIRED") router.replace("/pending");
  }, [query.error, router]);

  const mutation = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: OperationActionPatch; suppressUndo?: boolean; workType?: OperationWorkType }) =>
      requestJson<OperationActionResponse>(`/api/operations/${id}`, { method: "PATCH", body: JSON.stringify(patch) }, "Update failed"),
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to update operation"),
    onSuccess: (data, variables) => {
      toast.dismiss(`next-action-${variables.id}`);
      if (data.updated?.status) mergeOperationUpdates(queryClient, (operation) => operation.id === variables.id ? data.updated : undefined);
      if (variables.patch.action === "steal") {
        const stolenQuantity = data.displaced?.reduce((sum, claimant) => sum + claimant.quantity, 0) ?? 0;
        toast.success(`Production requirement stolen${stolenQuantity ? `: ${stolenQuantity} ${stolenQuantity === 1 ? "part" : "parts"}` : ""}`);
        const delivery = data.notificationDelivery;
        if (delivery && (delivery.emailsFailed > 0 || delivery.emailsSkipped > 0 || delivery.unmappedRecipients > 0)) {
          toast.warning("The claim changed, but one or more email alerts could not be delivered. The website alert was kept when possible.");
        }
        setStealDialogOpen(false);
      } else {
        const quantityPatch = variables.patch;
        const copy = quantityActionCopy[quantityPatch.action];
        const unitLabel = variables.workType === "CAM" ? "CAM task" : `${quantityPatch.quantity} ${quantityPatch.quantity === 1 ? "part" : "parts"}`;
        toast.success(`${copy.success}: ${unitLabel}`, variables.suppressUndo || variables.workType === "CAM" || quantityPatch.completeAllClaims ? undefined : {
          action: {
            label: "Undo",
            onClick: () => mutation.mutate({
              id: variables.id,
              patch: { action: inverseQuantityAction[quantityPatch.action], quantity: quantityPatch.quantity },
              suppressUndo: true,
              workType: variables.workType,
            }),
          },
        });
      }
      setQuantityDialog(null);
      setCamCompletionOpen(false);
      if (variables.patch.action === "complete") {
        const current = queryClient.getQueryData<OperationsResponse>(["operations"]);
        const completed = current?.operations.find((operation) => operation.id === variables.id);
        if (completed && (completed.requirementId !== null || completed.requirementKey)) {
          const route = current!.operations.filter((operation) => completed.requirementId !== null
            ? operation.requirementId === completed.requirementId
            : operation.requirementKey === completed.requirementKey);
          const next = nextWorkflowAction(route.map((operation) => ({ ...operation, active: operation.activeInRouting && operation.activeInBom })), {
            qcPassed: completed.effectiveQcResult === "passed",
            finishingRequired: completed.finishingRequired,
            finishingComplete: completed.finishingComplete,
            qcAfterOperation: completed.qcAfterOperation,
          });
          toast.info(next.operationId === variables.id ? `Remaining work: ${next.label}` : `Next: ${next.label}`, {
            id: `next-action-${variables.id}`,
            description: completed.partNumber,
            duration: 10000,
            action: next.operationId === undefined ? undefined : {
              label: "Open",
              onClick: () => setSelectedId(next.operationId!),
            },
          });
        }
      }
    },
    onSettled: refreshManufacturingData,
  });

  const bulkActionMutation = useMutation({
    mutationFn: async ({
      action,
      items,
      programPath,
      notes,
      location,
    }: {
      action: BulkAction;
      items: { id: number; quantity: number; workType: OperationWorkType; printing: boolean; completeAllClaims: boolean }[];
      hiddenCount: number;
      programPath: string;
      notes: string;
      location: StorageLocation | null;
    }) => {
      const results = await postBulk<(typeof items)[number], Partial<ManufacturingOperation>>("/api/operations/bulk", items, {
        body: (chunk) => ({
          action,
          items: chunk.map((item) => ({
            id: item.id,
            quantity: item.quantity,
            ...(item.completeAllClaims ? { completeAllClaims: true } : {}),
            ...(location && item.workType === "Manufacturing" && (action === "complete" || item.printing) ? { location } : {}),
            ...(action === "complete" && item.workType === "CAM" ? {
              ...(programPath ? { programPath } : {}),
              notes,
            } : {}),
          })),
        }),
        fallbackError: action === "claim" ? "Claim failed" : "Completion failed",
      });
      const succeeded = results.flatMap((result, index) => result.status === "fulfilled" ? [{ item: items[index], updated: result.value }] : []);
      const failed = results.length - succeeded.length;
      if (succeeded.length === 0) {
        const firstFailure = results.find((result) => result.status === "rejected");
        throw new Error(firstFailure?.status === "rejected" && firstFailure.reason instanceof Error
          ? firstFailure.reason.message
          : `Unable to ${action} selected operations`);
      }
      return { action, succeeded, failed };
    },
    onSuccess: ({ action, succeeded, failed }) => {
      const updates = new Map(succeeded.map(({ item, updated }) => [item.id, updated]));
      mergeOperationUpdates(queryClient, (operation) => updates.get(operation.id));
      const workUnits = succeeded.reduce((total, result) => total + result.item.quantity, 0);
      const actionLabel = action === "claim" ? "Claimed" : "Completed";
      if (failed > 0) toast.warning(`${actionLabel} ${workUnits} ${workUnits === 1 ? "work unit" : "work units"} across ${succeeded.length} operations; ${failed} failed.`);
      else toast.success(`${actionLabel} ${workUnits} ${workUnits === 1 ? "work unit" : "work units"} across ${succeeded.length} operations.`);
      setBulkActionDialogOpen(false);
      setBulkSelectedIds((ids) => ids.filter((id) => !updates.has(id)));
    },
    onError: (error, variables) => toast.error(error instanceof Error ? error.message : `Unable to ${variables.action} selected operations`),
    onSettled: refreshManufacturingData,
  });

  const bulkLocationMutation = useMutation({
    mutationFn: async ({ selectedOperations, location }: { selectedOperations: ManufacturingOperation[]; location: StorageLocation }) => {
      const requirementIds = [...new Set(selectedOperations.flatMap((operation) => operation.requirementId === null ? [] : [operation.requirementId]))];
      const results = await postBulk<number, Pick<ManufacturingOperation, "storageLocation" | "locationUpdatedBy" | "locationUpdatedAt">>("/api/requirements/bulk/location", requirementIds, {
        body: (ids) => ({ requirementIds: ids, location }),
        fallbackError: "Unable to set part location",
      });
      const succeeded = results.flatMap((result, index) => result.status === "fulfilled" ? [{ requirementId: requirementIds[index], updated: result.value }] : []);
      const failures = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
      if (succeeded.length === 0) throw new Error(failures[0] instanceof Error ? failures[0].message : "No part locations were updated");
      return { succeeded, failed: failures.length, selectedOperations };
    },
    onSuccess: ({ succeeded, failed, selectedOperations }) => {
      const updates = new Map(succeeded.map(({ requirementId, updated }) => [requirementId, updated]));
      mergeOperationUpdates(queryClient, (operation) => operation.requirementId === null ? undefined : updates.get(operation.requirementId));
      const completedIds = new Set(selectedOperations.filter((operation) => operation.requirementId !== null && updates.has(operation.requirementId)).map((operation) => operation.id));
      setBulkSelectedIds((ids) => ids.filter((id) => !completedIds.has(id)));
      if (failed) toast.warning(`Updated ${succeeded.length} part locations; ${failed} failed and remain selected.`);
      else toast.success(`Location updated for ${succeeded.length} ${succeeded.length === 1 ? "part requirement" : "part requirements"}`);
      setBulkLocationDialogOpen(false);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to set part locations"),
    onSettled: refreshManufacturingData,
  });

  const bulkReleaseMutation = useMutation({
    mutationFn: async ({ items }: { items: { operation: ManufacturingOperation; quantity: number }[]; includesHidden: boolean }) => {
      const results = await postBulk<(typeof items)[number], Partial<ManufacturingOperation>>("/api/operations/bulk", items, {
        body: (chunk) => ({ action: "release", items: chunk.map(({ operation, quantity }) => ({ id: operation.id, quantity })) }),
        fallbackError: "Unable to release the selected claims",
      });
      const succeeded = results.flatMap((result, index) => result.status === "fulfilled"
        ? [{ id: items[index].operation.id, quantity: items[index].quantity, updated: result.value }] : []);
      const failures = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
      if (succeeded.length === 0) throw new Error(failures[0] instanceof Error ? failures[0].message : "No claims were released");
      return { succeeded, failed: failures.length };
    },
    onSuccess: ({ succeeded, failed }) => {
      const updates = new Map(succeeded.map(({ id, updated }) => [id, updated]));
      mergeOperationUpdates(queryClient, (operation) => updates.get(operation.id));
      const workUnits = succeeded.reduce((total, result) => total + result.quantity, 0);
      if (failed) toast.warning(`Released ${workUnits} ${workUnits === 1 ? "work unit" : "work units"} across ${succeeded.length} operations; ${failed} failed and remain selected.`);
      else toast.success(`Released ${workUnits} ${workUnits === 1 ? "work unit" : "work units"} across ${succeeded.length} ${succeeded.length === 1 ? "operation" : "operations"}.`);
      setBulkSelectedIds((ids) => ids.filter((id) => !updates.has(id)));
      setBulkReleaseDialogOpen(false);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to release the selected claims"),
    onSettled: refreshManufacturingData,
  });

  const bulkFileDownloadMutation = useMutation({
    mutationFn: async ({ kind, operations: fileOperations }: { kind: BulkFileKind; operations: ManufacturingOperation[] }) => {
      const label = BULK_FILE_LABELS[kind];
      if (fileOperations.length === 0) throw new Error(`None of the selected operations have a ${label}`);
      const usedNames = new Set<string>();
      const results = await settleConcurrently(fileOperations, BULK_DOWNLOAD_CONCURRENCY, async (operation) => {
        const response = await fetch(`/api/operations/${operation.id}/files/${kind}`, {
          credentials: "same-origin",
          redirect: "follow",
        });
        if (!response.ok) throw new Error(`Unable to download the ${label} for ${operation.partNumber}`);
        saveBlobAs(await response.blob(), uniqueFileName(operation, kind, usedNames));
        return operation.id;
      });
      const { succeeded, failures } = partitionSettled(results);
      if (succeeded.length === 0) throw new Error(failures[0] instanceof Error ? failures[0].message : `No ${label}s were downloaded`);
      return { kind, succeeded: succeeded.length, failed: failures.length };
    },
    onSuccess: ({ kind, succeeded, failed }) => {
      const files = `${BULK_FILE_LABELS[kind]}${succeeded === 1 ? "" : "s"}`;
      if (failed) toast.warning(`Downloaded ${succeeded} ${files}; ${failed} failed.`);
      else toast.success(`Downloaded ${succeeded} ${files}`);
    },
    onError: (error, { kind }) => toast.error(error instanceof Error ? error.message : `Unable to download the ${BULK_FILE_LABELS[kind]}s`),
  });

  const camHandoffMutation = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: CamHandoffPatch }) =>
      requestJson(`/api/operations/${id}`, { method: "PATCH", body: JSON.stringify(patch) }, "Unable to update the CAM handoff"),
    onSuccess: () => {
      toast.success("CAM handoff updated");
      setCamHandoffEditOpen(false);
      queryClient.invalidateQueries({ queryKey: ["operations"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to update the CAM handoff"),
  });

  const profileMutation = useMutation({
    mutationFn: () => requestJson<{ user: NonNullable<OperationsResponse["user"]> }>("/api/account", {
      method: "PATCH", body: JSON.stringify({ firstName, lastInitial }),
    }, "Unable to update profile"),
    onSuccess: (body) => {
      queryClient.setQueryData<OperationsResponse>(["operations"], (current) => current ? { ...current, user: body.user } : current);
      // The rename rewrites claims and finishing jobs recorded under the old name, so every workspace
      // that compares names to decide ownership needs fresh data.
      void invalidateManufacturingQueries(queryClient);
      setProfileOpen(false);
      toast.success(`Shop name updated to ${body.user.name}`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to update profile"),
  });

  // Off-the-shelf parts appear only in Production; they have no work to claim.
  const operations = useMemo(() => (query.data?.operations ?? []).filter((operation) => !operation.hidden && !operation.offTheShelf), [query.data?.operations]);
  const selected = selectedId === null ? null : operations.find((operation) => operation.id === selectedId) ?? null;
  const selectedCamHandoff = selected?.workType === "CAM" ? {
    operationId: selected.id,
    status: selected.status,
    completedBy: selected.machinist,
    programPath: selected.camProgramPath,
    notes: selected.camNotes,
  } : selected?.camDependency ?? null;
  const selectedAllocation = selected ? allocationForUser(selected, user) : { claimed: 0, completed: 0 };
  const selectedOtherClaimants = selected ? otherClaimants(selected, user) : [];
  const machines = useMemo(() => [...new Set(operations.map((operation) => operation.machine))].sort(), [operations]);
  const sourceDocuments = useMemo(() => [...new Set(operations.flatMap((operation) => operation.documentName ? [operation.documentName] : []))].sort(), [operations]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return operations.filter((operation) => {
      if (workType !== "all" && operation.workType !== workType) return false;
      if (machine !== "all" && operation.machine !== machine) return false;
      if (locationFilter === "missing" && operation.storageLocation !== null) return false;
      if (locationFilter !== "all" && locationFilter !== "missing" && operation.storageLocation !== locationFilter) return false;
      if (sourceDocument === "missing" && operation.documentName) return false;
      if (sourceDocument !== "all" && sourceDocument !== "missing" && operation.documentName !== sourceDocument) return false;
      const allocation = allocationForUser(operation, user);
      const claimable = isOperationClaimable(operation);
      if (view === "available" && !claimable && !isOperationStealable(operation, user)) return false;
      if (view === "mine" && allocation.claimed === 0 && !(showCompletedWork && allocation.completed > 0)) return false;
      if (term && ![operation.partNumber, operation.revision, operation.partName, operation.assemblyNumber, operation.documentName, operation.material, operation.machine, operation.operationNumber, operation.workType, operation.camProgramPath, operation.storageLocation, operation.qualityNotes, operation.lastQualityFailure?.notes].join(" ").toLowerCase().includes(term)) return false;
      return true;
    });
  }, [machine, locationFilter, operations, user, search, sourceDocument, view, workType, showCompletedWork]);

  const bulkItems = useMemo(() => operations.flatMap((operation) => {
    if (!bulkSelectedIds.includes(operation.id)) return [];
    const plan = bulkActionPlan(operation, user, view);
    return plan ? [{ operation, ...plan }] : [];
  }), [bulkSelectedIds, operations, user, view]);
  const selectedBulkOperations = operations.filter((operation) => bulkSelectedIds.includes(operation.id));
  const selectedLocationOperations = selectedBulkOperations.filter((operation) => operation.requirementId !== null);
  const selectedLocationRequirementCount = new Set(selectedLocationOperations.map((operation) => operation.requirementId)).size;
  const selectedReleaseItems = selectedBulkOperations.flatMap((operation) => {
    if (!workAllowed(operation)) return [];
    const { claimed } = allocationForUser(operation, user);
    return claimed > 0 ? [{ operation, quantity: claimed }] : [];
  });
  const selectedAssignable = isAdmin ? selectedBulkOperations.filter(isOperationClaimable) : [];
  // One file per production requirement, since its operations share the part's files.
  const selectedFileOperations = (hasFile: (operation: ManufacturingOperation) => boolean) => {
    const seen = new Set<number>();
    return selectedBulkOperations.flatMap((operation) => {
      if (!hasFile(operation) || operation.requirementId === null || seen.has(operation.requirementId)) return [];
      seen.add(operation.requirementId);
      return [operation];
    });
  };
  const selectedStepOperations = selectedFileOperations((operation) => operation.hasStepFile);
  const selectedDrawingOperations = selectedFileOperations((operation) => operation.hasDrawingPdf);
  const hasLocationOnlySelection = selectedBulkOperations.length !== bulkItems.length;
  const selectedBulkActions = new Set(bulkItems.map((item) => item.action));
  const bulkAction = selectedBulkActions.size === 1 ? [...selectedBulkActions][0] : null;
  const hasMixedBulkActions = selectedBulkActions.size > 1;
  const visibleOperationIds = new Set(filtered.map((operation) => operation.id));
  // Each claim, completion or release changes the operations it touched, so while a batch runs the
  // live selection would shrink or switch action (and drop out of the filters); the bulk dialogs
  // keep showing the batch they started with, read back from the mutation's variables.
  const bulkBatch = bulkActionMutation.isPending ? bulkActionMutation.variables : {
    action: bulkAction,
    items: bulkItems.map(({ operation, quantity }) => ({
      id: operation.id,
      quantity,
      workType: operation.workType,
      printing: isPrintingOperation(operation),
      completeAllClaims: bulkAction === "complete" && view === "all" && isPrintingOperation(operation),
    })),
    hiddenCount: bulkItems.filter(({ operation }) => !visibleOperationIds.has(operation.id)).length,
  };
  const bulkWorkUnits = bulkBatch.items.reduce((total, item) => total + item.quantity, 0);
  const bulkCamCount = bulkBatch.action === "complete"
    ? bulkBatch.items.filter((item) => item.workType === "CAM").length
    : 0;
  const bulkLocationCount = bulkBatch.items.filter((item) => bulkBatch.action === "complete"
    ? item.workType === "Manufacturing" : item.printing).length;
  const bulkSharedPrintCount = bulkBatch.items.filter((item) => item.completeAllClaims).length;
  const releaseBatch = bulkReleaseMutation.isPending ? bulkReleaseMutation.variables : {
    items: selectedReleaseItems,
    includesHidden: selectedReleaseItems.some(({ operation }) => !visibleOperationIds.has(operation.id)),
  };
  const releaseQuantity = releaseBatch.items.reduce((total, item) => total + item.quantity, 0);
  const bulkButtonLabel = hasMixedBulkActions
    ? "Mixed selection"
    : bulkAction === "claim" || (!bulkAction && view === "available")
      ? "Bulk claim"
      : bulkAction === "complete" || (!bulkAction && view === "mine")
        ? "Mark complete"
        : "Bulk action";

  const syncOperationSelection = useCallback(() => {
    const selectedIds = new Set(bulkSelectedIds);
    syncGridSelection(operationsGridRef.current?.api, (operation) => selectedIds.has(operation.id));
  }, [bulkSelectedIds]);
  useEffect(() => { syncOperationSelection(); }, [syncOperationSelection, filtered]);

  const stats = useMemo(() => ({
    ready: operations.filter(isOperationClaimable).length,
    planned: operations.filter((operation) => operation.status === "Planned").length,
    active: operations.filter((operation) => operation.status === "In Progress").length,
    attention: operations.filter((operation) => operation.status === "Blocked").length,
    complete: operations.filter((operation) => operation.status === "Complete").length,
  }), [operations]);

  const openOperation = (operation: ManufacturingOperation) => setSelectedId(operation.id);
  const runQuantityAction = (action: OperationQuantityAction, quantity: number, location?: StorageLocation, completeAllClaims?: boolean) => {
    if (!selected) return;
    mutation.mutate({ id: selected.id, patch: { action, quantity, location, completeAllClaims }, workType: selected.workType });
  };
  const openProfile = () => {
    const match = userName.match(/^(.+?)\s+([\p{L}])\.$/u);
    setFirstName(match?.[1] ?? userName.split(/\s+/)[0] ?? "");
    setLastInitial(match?.[2] ?? "");
    setProfileOpen(true);
  };
  /** Work is recorded under the shop name, so ask for one before any claim or completion. */
  const ensureShopName = () => {
    if (isShopName(userName)) return true;
    openProfile();
    toast.info("Set your first name and last initial before recording work");
    return false;
  };
  const requestQuantityAction = (action: OperationQuantityAction, max: number, completeAllClaims = false) => {
    if (!ensureShopName()) return;
    if (selected?.workType === "CAM" && action === "complete") {
      setCamProgramPath(selected.camProgramPath ?? "");
      setCamNotes(selected.camNotes);
      setCamCompletionOpen(true);
      return;
    }
    setQuantityLocation(null);
    const canSetLocation = selected?.workType === "Manufacturing" && (action === "complete" || action === "claim" && isPrintingOperation(selected));
    if (max <= 1 && !canSetLocation) return runQuantityAction(action, 1);
    setQuantityDraft(String(max));
    setQuantityDialog({ action, max, completeAllClaims });
  };
  const completeCam = () => {
    if (!selected || selected.workType !== "CAM") return;
    mutation.mutate({
      id: selected.id,
      patch: {
        action: "complete",
        quantity: 1,
        ...(camProgramPath.trim() ? { programPath: camProgramPath.trim() } : {}),
        notes: camNotes.trim(),
      },
      workType: "CAM",
    });
  };
  const openCamHandoffEditor = () => {
    if (!selectedCamHandoff || selectedCamHandoff.status !== "Complete") return;
    setCamCompletedBy(selectedCamHandoff.completedBy);
    setCamProgramPath(selectedCamHandoff.programPath ?? "");
    setCamNotes(selectedCamHandoff.notes);
    setCamHandoffEditOpen(true);
  };
  const saveCamHandoff = () => {
    if (!selectedCamHandoff) return;
    camHandoffMutation.mutate({
      id: selectedCamHandoff.operationId,
      patch: {
        action: "edit_cam_handoff",
        completedBy: camCompletedBy.trim(),
        programPath: camProgramPath.trim(),
        notes: camNotes.trim(),
      },
    });
  };
  const copyProgramPath = async (programPath: string) => {
    try {
      await navigator.clipboard.writeText(programPath);
      toast.success("Program path copied");
    } catch {
      toast.error("Unable to copy the program path");
    }
  };
  const requestSteal = () => {
    if (!ensureShopName()) return;
    setStealDialogOpen(true);
  };
  const openAssign = (work: ManufacturingOperation[]) => {
    setAssignTargets(work.map((operation) => ({
      id: operation.id,
      partNumber: operation.partNumber,
      label: operation.workType === "CAM" ? operationLabel(operation) : `${operation.operationNumber} · ${operation.machine}`,
      quantity: operation.availableQuantity,
    })));
    setAssignDialogOpen(true);
  };
  const requestBulkAction = () => {
    if (bulkItems.length === 0 || !bulkAction) return;
    if (!ensureShopName()) return;
    setBulkCamProgramPath("");
    setBulkCamNotes("");
    setBulkLocation(null);
    setBulkActionDialogOpen(true);
  };

  const columnDefs = useMemo<ColDef<ManufacturingOperation>[]>(() => [
    partNumberColumn,
    { field: "revision", headerName: "REVISION", width: 104, valueFormatter: ({ value }) => value || "—" },
    { field: "partName", headerName: "DESCRIPTION", minWidth: 230, flex: 1 },
    { field: "material", headerName: "MATERIAL", minWidth: 165, valueFormatter: ({ value }) => value || "Unspecified" },
    { field: "documentName", headerName: "SOURCE DOCUMENT", minWidth: 175, valueFormatter: ({ value }) => value || "Not synced" },
    { field: "taskQuantity", headerName: "REQUIRED", width: 98, filter: "agNumberColumnFilter" },
    { field: "availableQuantity", headerName: "AVAILABLE", width: 98, filter: "agNumberColumnFilter" },
    { field: "completedQuantity", headerName: "DONE", width: 82, filter: "agNumberColumnFilter" },
    { field: "operationNumber", headerName: "OP", width: 125, filter: true, valueFormatter: ({ data, value }) => data ? operationLabel(data) : value },
    { field: "workType", headerName: "TYPE", width: 128, filter: true },
    { field: "machine", headerName: "MACHINE", minWidth: 175, filter: true },
    { field: "storageLocation", headerName: "LOCATION", minWidth: 150, valueFormatter: ({ value }) => value || "Not recorded" },
    { field: "status", headerName: "STATUS", minWidth: 145, cellRenderer: StatusCell },
    { field: "machinist", headerName: "MACHINIST", minWidth: 180, valueFormatter: ({ value }) => value || "—" },
    { headerName: "", width: 102, pinned: "right", sortable: false, filter: false, resizable: false, cellRenderer: ActionCell, cellRendererParams: { onOpen: openOperation, user } },
  ], [user]);

  const rowSelection = useMemo(() => ({
    ...BASE_ROW_SELECTION,
    selectAll: "all" as const,
    isRowSelectable: ({ data }: { data?: ManufacturingOperation }) => Boolean(
      data && (data.requirementId !== null || bulkActionPlan(data, user, view)),
    ),
  }), [user, view]);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <NotificationInbox userId={userId ?? null} />
      <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1800px] items-center gap-5 px-4 md:px-7">
          <div className="flex items-center gap-3 md:min-w-56">
            <div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm"><Factory className="size-5" /></div>
            <div><p className="text-sm font-bold leading-none">FRC 190</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-[.17em] text-muted-foreground">Manufacturing OS</p></div>
          </div>
          <nav className="hidden h-full items-center gap-1 md:flex">
            {navItems.map(({ id, label, icon: Icon }) => (
              <Button
                key={id}
                variant="ghost"
                className={cn("h-10", isCurrentNav(id) ? "bg-accent/70 text-primary" : "text-muted-foreground")}
                aria-current={isCurrentNav(id) ? "page" : undefined}
                // The label is hidden below lg, leaving an icon-only link.
                aria-label={label}
                nativeButton={false}
                render={<Link href={WORKSPACE_ROUTES[id]} />}
              >
                <Icon /><span className="hidden lg:inline">{label}</span>
              </Button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <div
              className={cn(
                "hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium sm:flex",
                realtimeStatus === "subscribed"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200"
                  : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-200",
              )}
              title={realtimeStatus === "subscribed" ? "Changes refresh automatically" : "Realtime unavailable; use the refresh button"}
            >
              <Cloud className="size-3.5" />
              {realtimeStatus === "subscribed" ? "Live updates" : realtimeStatus === "connecting" ? "Connecting" : "Manual refresh"}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh data"
              onClick={() => workspaceView === "fabrication"
                ? queryClient.invalidateQueries({ queryKey: ["fabrication"] })
                : workspaceView === "qc" || workspaceView === "admin" || workspaceView === "sync"
                  ? queryClient.invalidateQueries({ queryKey: [activeManufacturingQueryKey(workspaceView)] })
                  : query.refetch()}
              disabled={["operations", "production"].includes(workspaceView) && query.isFetching}
            ><RefreshCw className={cn(["operations", "production"].includes(workspaceView) && query.isFetching && "animate-spin")} /></Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" className="h-10 gap-2 px-2 pr-3" />}>
                <Avatar size="sm"><AvatarFallback className="bg-primary/10 font-bold text-primary">{initials(userName)}</AvatarFallback></Avatar>
                <span className="hidden sm:inline">{userName}</span>
                <MoreHorizontal className="text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Signed in as<br /><span className="font-normal text-foreground">{user?.email ?? userName}</span></DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href={WORKSPACE_ROUTES.preferences} />}>Preferences</DropdownMenuItem>
                <DropdownMenuItem onClick={openProfile}>Edit shop name</DropdownMenuItem>
                <DropdownMenuItem render={<a href="/login" />}>Switch account</DropdownMenuItem>
                <DropdownMenuItem render={<a href="/auth/signout" />}>Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <nav className={cn("grid gap-1 border-t px-3 py-1.5 md:hidden", isAdmin ? "grid-cols-5" : "grid-cols-3")}>
          {navItems.map(({ id, label, icon: Icon }) => (
            <Button key={id} size="sm" variant="ghost" className={cn("min-w-0 gap-1 px-1 text-[11px]", isCurrentNav(id) ? "bg-accent/70 text-primary" : "text-muted-foreground")} aria-current={isCurrentNav(id) ? "page" : undefined} nativeButton={false} render={<Link href={WORKSPACE_ROUTES[id]} />}><Icon />{label}</Button>
          ))}
        </nav>
      </header>

      {workspaceView === "preferences" ? <PreferencesPage /> : workspaceView === "admin" ? <AdminDashboard /> : workspaceView === "sync" ? <EngineeringSyncReview /> : workspaceView === "qc" ? <QualityControlDashboard /> : workspaceView === "operations" ? <section className="mx-auto max-w-[1800px] px-4 py-5 md:px-7 md:py-7">
        <div className="mb-5 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary"><span className="size-2 rounded-full bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,.12)]" /> Shop queue</div>
            <h1 className="text-3xl font-bold tracking-[-.035em] md:text-[2.55rem]">Ready operations</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">Filter to a machine, claim the next operation, and record who performed the work.</p>
          </div>
          <StatTiles className="grid grid-cols-2 gap-2 sm:grid-cols-5" items={[
            { label: "Ready", value: stats.ready, icon: CircleDot, tone: "text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-400/15" },
            { label: "Planned", value: stats.planned, icon: ListChecks, tone: "text-slate-700 bg-slate-100 dark:text-slate-200 dark:bg-slate-400/15" },
            { label: "In progress", value: stats.active, icon: Clock3, tone: "text-blue-700 bg-blue-50 dark:text-blue-300 dark:bg-blue-400/15" },
            { label: "Attention", value: stats.attention, icon: TriangleAlert, tone: "text-amber-800 bg-amber-50 dark:text-amber-300 dark:bg-amber-400/15" },
            { label: "Complete", value: stats.complete, icon: Check, tone: "text-violet-700 bg-violet-50 dark:text-violet-300 dark:bg-violet-400/15" },
          ]} />
        </div>

        <div className="overflow-hidden rounded-2xl border bg-card shadow-[0_14px_42px_rgba(15,23,42,.055)]">
          <div className="border-b bg-muted/25 p-3 md:p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex w-full overflow-x-auto rounded-lg bg-muted p-1 sm:w-auto">
                {([{ id: "available", label: "Available" }, { id: "mine", label: "My work" }, { id: "all", label: "All operations" }] as const).map((item) => (
                  <Button key={item.id} size="sm" variant="ghost" onClick={() => setView(item.id)} className={cn("min-w-fit", view === item.id && "bg-card text-foreground shadow-sm hover:bg-card")}>
                    {item.label}{item.id === "available" && <span className="ml-1 rounded bg-emerald-100 px-1.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200">{stats.ready}</span>}
                  </Button>
                ))}
              </div>
              {view === "mine" && (
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium" htmlFor="show-completed-work">
                  <button
                    id="show-completed-work"
                    type="button"
                    role="switch"
                    aria-checked={showCompletedWork}
                    aria-label="Show completed work"
                    onClick={() => setShowCompletedWork((current) => !current)}
                    className={cn("inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", showCompletedWork ? "bg-primary" : "bg-muted-foreground/35")}
                  >
                    <span aria-hidden="true" className={cn("size-4 rounded-full bg-white shadow-sm transition-transform", showCompletedWork ? "translate-x-4" : "translate-x-0")} />
                  </button>
                  Show completed work
                </label>
              )}
              <div className="order-2 grid w-full basis-full grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(15rem,1fr)_12rem_14rem_14rem_13rem]">
              <div className="relative min-w-0 sm:col-span-2 xl:col-span-1">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 bg-card pl-9" placeholder="Search part, revision, assembly, operation…" />
              </div>
              <Select items={{ all: "All work types" }} value={workType} onValueChange={(value) => setWorkType((value ?? "all") as WorkTypeFilter)}>
                <SelectTrigger className="h-9 w-full bg-card xl:w-48"><Code2 className="text-muted-foreground" /><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All work types</SelectItem><SelectItem value="Manufacturing">Manufacturing</SelectItem><SelectItem value="CAM">CAM</SelectItem></SelectContent>
              </Select>
              <Select items={{ all: "All machines" }} value={machine} onValueChange={(value) => setMachine(value ?? "all")}>
                <SelectTrigger className="h-9 w-full bg-card xl:w-56"><Wrench className="text-muted-foreground" /><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All machines</SelectItem>{machines.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
              </Select>
              <Select items={{ all: "All source documents", missing: "Not synced" }} value={sourceDocument} onValueChange={(value) => setSourceDocument(value ?? "all")}>
                <SelectTrigger className="h-9 w-full bg-card xl:w-56"><FileText className="text-muted-foreground" /><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All source documents</SelectItem>{sourceDocuments.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}<SelectItem value="missing">Not synced</SelectItem></SelectContent>
              </Select>
              <Select value={locationFilter} onValueChange={(value) => {
                setLocationFilter(value ?? "all");
                if ((PRINTER_LOCATIONS as readonly string[]).includes(value ?? "")) {
                  setView("all");
                  setWorkType("Manufacturing");
                }
              }}>
                <SelectTrigger aria-label="Filter by part location" className="h-9 w-full bg-card xl:w-52"><MapPin className="text-muted-foreground" /><SelectValue>{locationFilter === "all" ? "All locations" : locationFilter === "missing" ? "Not recorded" : locationFilter}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="all">All locations</SelectItem><SelectItem value="missing">Not recorded</SelectItem>{[...PRINTER_LOCATIONS, ...STORAGE_LOCATIONS.filter((location) => !(PRINTER_LOCATIONS as readonly string[]).includes(location))].map((location) => <SelectItem key={location} value={location}>{location}</SelectItem>)}</SelectContent>
              </Select>
              </div>
              <div className="order-1 flex w-full items-center justify-between gap-3 sm:ml-auto sm:w-auto">
                <div className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground"><SlidersHorizontal className="size-3.5" /> {filtered.length} shown</div>
                <div className="flex items-center gap-1">
                <Button size="sm" onClick={requestBulkAction} disabled={bulkItems.length === 0 || !bulkAction || hasLocationOnlySelection || bulkActionMutation.isPending || bulkLocationMutation.isPending || bulkReleaseMutation.isPending} title={hasLocationOnlySelection ? "Some selected operations can only have their location updated" : hasMixedBulkActions ? "Select only claimable work or only work assigned to you" : undefined}>
                  {bulkActionMutation.isPending ? <LoaderCircle className="animate-spin" /> : <ListChecks />} {bulkButtonLabel}{bulkItems.length > 0 ? ` (${bulkItems.length})` : ""}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button size="sm" variant="outline" className="w-8 px-0" aria-label="More bulk actions" disabled={bulkActionMutation.isPending || bulkLocationMutation.isPending || bulkReleaseMutation.isPending || bulkFileDownloadMutation.isPending} />}>
                    <ChevronDown className="size-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem disabled={selectedLocationRequirementCount === 0} onClick={() => {
                      setBulkMoveLocation(null);
                      setBulkLocationDialogOpen(true);
                    }}><MapPin /> Bulk set location{selectedLocationRequirementCount > 0 ? ` (${selectedLocationRequirementCount})` : ""}</DropdownMenuItem>
                    {isAdmin && (
                      <DropdownMenuItem disabled={selectedAssignable.length === 0} onClick={() => openAssign(selectedAssignable)}>
                        <UserPlus /> Bulk assign{selectedAssignable.length > 0 ? ` (${selectedAssignable.length})` : ""}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      disabled={selectedReleaseItems.length === 0}
                      onClick={() => setBulkReleaseDialogOpen(true)}
                    ><RotateCcw /> Bulk release claim{selectedReleaseItems.length > 0 ? ` (${selectedReleaseItems.length})` : ""}</DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={selectedStepOperations.length === 0 || bulkFileDownloadMutation.isPending}
                      onClick={() => bulkFileDownloadMutation.mutate({ kind: "step", operations: selectedStepOperations })}
                    >
                      {bulkFileDownloadMutation.isPending && bulkFileDownloadMutation.variables?.kind === "step" ? <LoaderCircle className="animate-spin" /> : <Download />} Bulk download STEP{selectedStepOperations.length > 0 ? ` (${selectedStepOperations.length})` : ""}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={selectedDrawingOperations.length === 0 || bulkFileDownloadMutation.isPending}
                      onClick={() => bulkFileDownloadMutation.mutate({ kind: "drawing-pdf", operations: selectedDrawingOperations })}
                    >
                      {bulkFileDownloadMutation.isPending && bulkFileDownloadMutation.variables?.kind === "drawing-pdf" ? <LoaderCircle className="animate-spin" /> : <FileText />} Bulk download drawing{selectedDrawingOperations.length > 0 ? ` (${selectedDrawingOperations.length})` : ""}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                </div>
              </div>
            </div>
          </div>

          {query.isPending ? (
            <div className="space-y-3 p-5">{Array.from({ length: 7 }).map((_, index) => <Skeleton key={index} className="h-11 w-full" />)}</div>
          ) : query.isError && !query.data ? (
            <EmptyState icon={XCircle} iconClassName="size-9 text-destructive" title="Couldn’t load the queue" message={query.error.message} messageClassName="max-w-md"><Button className="mt-4" onClick={() => query.refetch()}>Try again</Button></EmptyState>
          ) : filtered.length === 0 ? (
            <EmptyState icon={PackageCheck} iconClassName="size-10 text-muted-foreground/60" title="No operations match" message="Try another work type, machine, location, or source document, or clear the search."><Button variant="outline" className="mt-4" onClick={() => { setWorkType("all"); setMachine("all"); setLocationFilter("all"); setSourceDocument("all"); setSearch(""); setView("all"); }}>Clear filters</Button></EmptyState>
          ) : (
            <>
              <div className="hidden h-[min(59vh,680px)] min-h-[430px] md:block">
                <AgGridReact<ManufacturingOperation>
                  ref={operationsGridRef}
                  theme={gridTheme}
                  rowData={filtered}
                  columnDefs={columnDefs}
                  rowSelection={rowSelection}
                  selectionColumnDef={SELECTION_COLUMN_DEF}
                  onGridReady={syncOperationSelection}
                  onRowDataUpdated={syncOperationSelection}
                  onSelectionChanged={(event) => {
                    if (!isUserSelectionSource(event.source)) return;
                    const selectedVisibleIds = rowsSelectedAtEvent(event).map((operation) => operation.id);
                    setBulkSelectedIds((current) => mergeVisibleSelection(
                      current,
                      filtered.map((operation) => operation.id),
                      selectedVisibleIds,
                    ));
                  }}
                  defaultColDef={DEFAULT_COL_DEF}
                  getRowId={({ data }) => String(data.id)}
                  onRowDoubleClicked={({ data }) => data && openOperation(data)}
                  pagination
                  paginationPageSize={25}
                  paginationPageSizeSelector={[10, 25, 50]}
                  animateRows
                />
              </div>
              <div className="divide-y md:hidden">
                {filtered.map((operation) => {
                  const plan = bulkActionPlan(operation, user, view);
                  const checked = bulkSelectedIds.includes(operation.id);
                  return (
                    <article key={operation.id} className="flex items-start gap-3 p-4 transition hover:bg-muted/40">
                      <Checkbox
                        className="mt-1"
                        checked={checked}
                        disabled={operation.requirementId === null && !plan}
                        aria-label={`Select ${operation.partNumber} ${operationLabel(operation)}`}
                        onCheckedChange={(nextChecked) => setBulkSelectedIds((current) => nextChecked ? [...new Set([...current, operation.id])] : current.filter((id) => id !== operation.id))}
                      />
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => openOperation(operation)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") return;
                          event.preventDefault();
                          openOperation(operation);
                        }}
                        className="min-w-0 flex-1 cursor-pointer rounded-sm text-left focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <div className="flex items-start justify-between gap-3"><div><p className="font-mono text-xs font-bold text-primary"><CopyPartNumber partNumber={operation.partNumber} /> <ObsoleteBadge obsolete={operation.obsolete} /></p><h3 className="mt-1 font-semibold">{operation.partName}</h3></div><StatusBadge status={operation.status} /></div>
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"><span>Rev {operation.revision ?? "—"}</span><span>{operationLabel(operation)}</span><Badge variant="outline">{operation.workType}</Badge><span className="flex items-center gap-1"><Wrench className="size-3" />{operation.machine}</span><span>{operation.completedQuantity}/{operation.taskQuantity} done</span><span>{operation.availableQuantity} available</span></div>
                        <p className="mt-2 text-xs text-muted-foreground">Location: {operation.storageLocation ?? "Not recorded"}</p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <div className="mt-3 flex flex-col gap-1 text-[11px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>Open a manufacturing or CAM operation to claim, release, complete, or undo work.</span>
          <span>Last refreshed {query.data ? formatShortDateTime(query.data.syncedAt) : "—"}</span>
        </div>
      </section> : workspaceView === "fabrication" ? (
        <FabricationDashboard user={user} ensureShopName={ensureShopName} />
      ) : (
        <ProductionOverview
          canForceQc={isAdmin}
          operations={query.data?.operations ?? []}
          cotsRequirements={query.data?.cotsRequirements ?? []}
          isLoading={query.isPending}
          isError={query.isError && !query.data}
          errorMessage={query.error instanceof Error ? query.error.message : undefined}
          onRetry={() => query.refetch()}
        />
      )}

      <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent detailView className="w-full overflow-y-auto sm:max-w-xl">
          {selected && (
            <>
              <SheetHeader className="border-b p-6 pr-14">
                <div className="mb-2 flex items-center gap-2"><StatusBadge status={selected.status} /><Badge variant="outline">{operationLabel(selected)}</Badge><Badge variant="outline">{selected.workType}</Badge></div>
                <SheetTitle className="text-2xl font-bold tracking-tight">{selected.workType === "CAM" ? `CAM — ${selected.partName}` : selected.partName}</SheetTitle>
                <SheetDescription className="font-mono text-xs font-semibold text-primary"><CopyPartNumber partNumber={selected.partNumber} /></SheetDescription>
              </SheetHeader>

              <div className="detail-sections p-6"><div className="detail-columns space-y-6">
                <ObsoleteWarning obsolete={selected.obsolete} onRobot={selected.storageLocation === "On Robot"} />
                {selected.requirementId && (
                  <section>
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">3D part preview</h3>
                    <PartModelPreview
                      src={`/api/operations/${selected.id}/preview`}
                      partName={`${selected.partNumber} ${selected.partName}`}
                    />
                  </section>
                )}

                <section>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">Operation details</h3>
                  <div className="grid grid-cols-2 overflow-hidden rounded-xl border">
                    {[
                      [selected.workType === "CAM" ? "Target machine" : "Machine", selected.machine], ["Work", operationLabel(selected)],
                      ["Revision", selected.revision || "—"], ["Assembly", selected.assemblyNumber],
                      ["Part quantity", String(selected.quantity)], ["Task quantity", String(selected.taskQuantity)],
                      ["Available", String(selected.availableQuantity)], ["Claimed", String(selected.claimedQuantity)],
                      ["Completed", String(selected.completedQuantity)], ["Your claim", String(selectedAllocation.claimed)],
                      ["Source document", selected.documentName
                        ? `${selected.documentName}${selected.syncedFromDocument && selected.syncedFromDocument !== selected.documentName ? ` (synced from ${selected.syncedFromDocument})` : ""}`
                        : "Not synced"], ["Machinist", selected.machinist || "Unclaimed"],
                      ["Started", formatShortDateTime(selected.startedAt)], ["Finished", formatShortDateTime(selected.completedAt)],
                    ].map(([label, value], index, details) => <div key={label} className={cn("p-3", index % 2 === 0 && "border-r", index < details.length - 2 && "border-b")}><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p><p className="mt-1 text-sm font-semibold">{value}</p></div>)}
                  </div>
                </section>

                {selected.requirementId && selected.workType === "Manufacturing" && (
                  <section>
                    <StorageLocationEditor
                      requirementId={selected.requirementId}
                      value={selected.storageLocation}
                      updatedBy={selected.locationUpdatedBy}
                      updatedAt={selected.locationUpdatedAt}
                      allowOnRobot={onRobotAllowed(selected, selected.effectiveQcResult === "passed", selected.finishingComplete)}
                    />
                  </section>
                )}

                {selected.requirementId && (
                  <ProductionRequirementNotes
                    key={`notes:${selected.requirementId}`}
                    requirementId={selected.requirementId}
                    notes={selected.productionNotes}
                    compact
                  />
                )}

                {isAdmin && selected.requirementId && (
                  <EngineeringOverrides
                    key={`engineering:${selected.requirementId}`}
                    requirementId={selected.requirementId}
                    partNumber={selected.partNumber}
                    obsolete={selected.obsolete}
                    activeInBom={selected.activeInBom}
                    compact
                  />
                )}

                <QualityFailureCallout failure={selected.lastQualityFailure} />

                {(selected.workType === "CAM" || selected.camDependency) && (
                  <section>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h3 className="text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">CAM handoff</h3>
                      {isAdmin && selectedCamHandoff?.status === "Complete" && (
                        <Button size="sm" variant="outline" disabled={!workAllowed(selected)} onClick={openCamHandoffEditor}><Pencil /> Edit handoff</Button>
                      )}
                    </div>
                    <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
                      {selected.workType === "Manufacturing" && selected.camDependency && (
                        <div className="flex flex-wrap items-center gap-2"><StatusBadge status={selected.camDependency.status} /><span className="text-xs text-muted-foreground">CAM for {selected.operationNumber}</span></div>
                      )}
                      {selectedCamHandoff?.status === "Complete" && (
                        <div><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Completed by</p><p className="mt-1 text-sm font-semibold">{selectedCamHandoff.completedBy || "Not recorded"}</p></div>
                      )}
                      {selectedCamHandoff?.programPath ? (
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Shared-drive program path</p>
                          <div className="mt-1.5 flex items-start gap-2"><code className="min-w-0 flex-1 break-all rounded-lg bg-background p-2.5 text-xs">{selectedCamHandoff.programPath}</code><Button size="icon" variant="outline" aria-label="Copy program path" onClick={() => copyProgramPath(selectedCamHandoff.programPath ?? "")}><ClipboardCopy /></Button></div>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">No program path has been recorded yet.</p>
                      )}
                      {selectedCamHandoff?.notes && (
                        <div><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Setup notes</p><p className="mt-1 whitespace-pre-wrap text-sm">{selectedCamHandoff.notes}</p></div>
                      )}
                    </div>
                  </section>
                )}

                <section>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-muted-foreground">Routing progress</h3>
                  <div className="flex items-center">
                    {(["Planned", "Ready", "In Progress", "Complete"] as OperationStatus[]).map((status, index, steps) => {
                      const statusIndex = steps.indexOf(selected.status);
                      const active = statusIndex >= index || selected.status === "Complete";
                      return <div key={status} className="flex flex-1 items-center last:flex-none"><div className={cn("grid size-7 place-items-center rounded-full border text-[10px] font-bold", active ? "border-primary bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{active ? <Check className="size-3.5" /> : index + 1}</div>{index < steps.length - 1 && <div className={cn("h-0.5 flex-1", statusIndex > index ? "bg-primary" : "bg-border")} />}</div>;
                    })}
                  </div>
                  <div className="mt-2 flex justify-between text-[10px] font-semibold text-muted-foreground"><span>Planned</span><span>Ready</span><span>Working</span><span>Done</span></div>
                </section>

                <FilesAndSource basePath="/api/operations" part={selected} onshapeUrl={selected.onshapeUrl} />

                {selected.requirementId && <RequirementHistory key={`history:${selected.requirementId}`} requirementId={selected.requirementId} />}
              </div></div>

              <SheetFooter className="sticky bottom-0 border-t bg-card/95 p-4 backdrop-blur">
                {["Ready", "In Progress"].includes(selected.status) && selected.availableQuantity > 0 && <Button size="lg" className="h-11" onClick={() => requestQuantityAction("claim", selected.availableQuantity)} disabled={mutation.isPending || !workAllowed(selected)}>{mutation.isPending ? <LoaderCircle className="animate-spin" /> : <CircleDot />} {selected.workType === "CAM" ? "Claim CAM task" : `Claim ${selected.availableQuantity === 1 ? "part" : "parts"}`}</Button>}
                {isAdmin && isOperationClaimable(selected) && <Button variant="outline" onClick={() => openAssign([selected])} disabled={mutation.isPending}><UserPlus /> Assign to someone</Button>}
                {isOperationStealable(selected, user) && <Button size="lg" variant="destructive" className="h-11" onClick={requestSteal} disabled={mutation.isPending || !workAllowed(selected)}><TriangleAlert /> Steal {selected.workType === "CAM" ? "CAM task" : "production requirement"}</Button>}
                {selectedAllocation.claimed > 0 && <Button size="lg" className="h-11 bg-emerald-600 hover:bg-emerald-700" onClick={() => requestQuantityAction("complete", selectedAllocation.claimed)} disabled={mutation.isPending || !workAllowed(selected)}>{mutation.isPending ? <LoaderCircle className="animate-spin" /> : <Check />} Mark complete</Button>}
                {isPrintingOperation(selected) && selectedOtherClaimants.length > 0 && <Button size="lg" className="h-11 bg-emerald-600 hover:bg-emerald-700" onClick={() => requestQuantityAction("complete", selected.claimedQuantity, true)} disabled={mutation.isPending || !workAllowed(selected)}><Check /> Complete all claimed prints</Button>}
                {selectedAllocation.claimed > 0 && <Button variant="outline" onClick={() => requestQuantityAction("release", selectedAllocation.claimed)} disabled={mutation.isPending || !workAllowed(selected)}><RotateCcw /> Release claim</Button>}
                {selectedAllocation.completed > 0 && <Button variant="outline" onClick={() => requestQuantityAction("undo_complete", selectedAllocation.completed)} disabled={mutation.isPending || !workAllowed(selected)}><RotateCcw /> Undo completion</Button>}
                {selected.status === "Complete" && <div className="flex items-center justify-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200"><Check className="size-4" /> {selected.workType === "CAM" ? "CAM completed" : `${selected.completedQuantity} of ${selected.taskQuantity} completed`} by {selected.machinist || "machinist"}</div>}
                <Button variant="outline" onClick={() => setSelectedId(null)}>Close</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={Boolean(quantityDialog)} onOpenChange={(open) => !open && setQuantityDialog(null)}>
        <DialogContent>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!quantityDialog) return;
            const quantity = Number(quantityDraft);
            if (!Number.isInteger(quantity) || quantity < 1 || quantity > quantityDialog.max) {
              toast.error(`Enter a whole number from 1 to ${quantityDialog.max}`);
              return;
            }
            runQuantityAction(quantityDialog.action, quantity, quantityLocation ?? undefined, quantityDialog.completeAllClaims);
          }}>
            <DialogHeader>
              <DialogTitle>{quantityDialog ? quantityActionCopy[quantityDialog.action].title : "Update quantity"}</DialogTitle>
              <DialogDescription>{quantityDialog?.completeAllClaims ? "Complete all claimed prints for this operation, including other users’ claims. Original work credit is preserved." : `Choose a whole number from 1 to ${quantityDialog?.max ?? 1}.`}</DialogDescription>
            </DialogHeader>
            <div className="my-5"><label className="mb-1.5 block text-xs font-semibold" htmlFor="action-quantity">Number of parts</label><Input id="action-quantity" type="number" inputMode="numeric" min={1} max={quantityDialog?.max ?? 1} step={1} value={quantityDraft} disabled={quantityDialog?.completeAllClaims || mutation.isPending} onChange={(event) => setQuantityDraft(event.target.value)} autoFocus /></div>
            {selected?.workType === "Manufacturing" && (quantityDialog?.action === "complete" || quantityDialog?.action === "claim" && isPrintingOperation(selected)) && (
              <div className="mb-5 space-y-2">
                <p className="text-xs font-semibold">{quantityDialog.action === "claim" ? "Printer / part location" : "Move parts to"} <span className="font-normal text-muted-foreground">(optional)</span></p>
                <StorageLocationSelect value={quantityLocation} onChange={setQuantityLocation} emptyLabel="Keep current location" disabled={mutation.isPending} />
                <p className="text-xs text-muted-foreground">Current: {selected.storageLocation ?? "Not recorded"}. Location applies to all quantities of this part requirement.</p>
              </div>
            )}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setQuantityDialog(null)}>Cancel</Button><Button type="submit" disabled={mutation.isPending || !selected || !workAllowed(selected)}>{mutation.isPending && <LoaderCircle className="animate-spin" />}{quantityDialog ? quantityActionCopy[quantityDialog.action].button : "Save"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={camCompletionOpen} onOpenChange={setCamCompletionOpen}>
        <DialogContent>
          <form onSubmit={(event) => { event.preventDefault(); completeCam(); }}>
            <DialogHeader>
              <DialogTitle>Complete {selected ? operationLabel(selected) : "CAM"}</DialogTitle>
              <DialogDescription>Optionally record the shared-drive program location so the machine operator can retrieve the approved CAM output.</DialogDescription>
            </DialogHeader>
            <div className="my-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold" htmlFor="cam-program-path">Shared-drive program path <span className="font-normal text-muted-foreground">(optional)</span></label>
                <Input id="cam-program-path" value={camProgramPath} onChange={(event) => setCamProgramPath(event.target.value)} placeholder="\\\\server\\manufacturing\\program.nc" maxLength={1024} autoFocus />
                <p className="mt-1.5 text-xs text-muted-foreground">UNC and mapped-drive paths are accepted. The app stores and copies the path without trying to open it.</p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold" htmlFor="cam-notes">Setup notes <span className="font-normal text-muted-foreground">(optional)</span></label>
                <textarea id="cam-notes" value={camNotes} onChange={(event) => setCamNotes(event.target.value)} maxLength={5000} placeholder="Workholding, tooling, or setup detail. Include here if your CAM has been checked." className="min-h-28 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-ring focus:ring-3 focus:ring-ring/50" />
              </div>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setCamCompletionOpen(false)}>Cancel</Button><Button type="submit" disabled={mutation.isPending || !selected || !workAllowed(selected)}>{mutation.isPending && <LoaderCircle className="animate-spin" />}Complete CAM</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={camHandoffEditOpen} onOpenChange={setCamHandoffEditOpen}>
        <DialogContent>
          <form onSubmit={(event) => { event.preventDefault(); saveCamHandoff(); }}>
            <DialogHeader>
              <DialogTitle>Edit CAM handoff</DialogTitle>
              <DialogDescription>Administrators can correct the CAM attribution and the details handed to the machine operator.</DialogDescription>
            </DialogHeader>
            <div className="my-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold" htmlFor="cam-completed-by">Completed by</label>
                <Input id="cam-completed-by" value={camCompletedBy} onChange={(event) => setCamCompletedBy(event.target.value)} maxLength={120} required autoFocus />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold" htmlFor="cam-edit-program-path">Shared-drive program path <span className="font-normal text-muted-foreground">(optional)</span></label>
                <Input id="cam-edit-program-path" value={camProgramPath} onChange={(event) => setCamProgramPath(event.target.value)} placeholder="\\\\server\\manufacturing\\program.nc" maxLength={1024} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold" htmlFor="cam-edit-notes">Setup notes <span className="font-normal text-muted-foreground">(optional)</span></label>
                <textarea id="cam-edit-notes" value={camNotes} onChange={(event) => setCamNotes(event.target.value)} maxLength={5000} className="min-h-28 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-ring focus:ring-3 focus:ring-ring/50" />
              </div>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setCamHandoffEditOpen(false)}>Cancel</Button><Button type="submit" disabled={camHandoffMutation.isPending || !camCompletedBy.trim()}>{camHandoffMutation.isPending && <LoaderCircle className="animate-spin" />}Save handoff</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={stealDialogOpen} onOpenChange={setStealDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <div className="mb-1 grid size-10 place-items-center rounded-full bg-destructive/10 text-destructive"><TriangleAlert className="size-5" /></div>
            <DialogTitle>Steal this {selected?.workType === "CAM" ? "CAM task" : "production requirement"}?</DialogTitle>
            <DialogDescription>
              This immediately transfers the claimed work from {selectedOtherClaimants.map((claimant) => claimant.name).join(", ") || "the current claimant"} to you. They will receive a website alert and an email. Completed work will not change.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm">
            <p className="font-semibold">This action cannot be undone automatically.</p>
            <p className="mt-1 text-muted-foreground">Confirm only if you have coordinated the handoff or the work needs to be reassigned now.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStealDialogOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => selected && mutation.mutate({ id: selected.id, patch: { action: "steal", confirmed: true } })}
              disabled={!selected || mutation.isPending}
            >
              {mutation.isPending && <LoaderCircle className="animate-spin" />} Yes, steal requirement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AssignWorkDialog
        open={assignDialogOpen}
        onOpenChange={setAssignDialogOpen}
        work="operations"
        targets={assignTargets}
        onAssigned={(assigned) => setBulkSelectedIds((ids) => ids.filter((id) => !assigned.includes(id)))}
      />

      <Dialog open={bulkReleaseDialogOpen} onOpenChange={(open) => { if (!bulkReleaseMutation.isPending) setBulkReleaseDialogOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Release {releaseQuantity} claimed {releaseQuantity === 1 ? "part" : "parts"}?</DialogTitle>
            <DialogDescription>
              This returns your claim on {releaseBatch.items.length} selected {releaseBatch.items.length === 1 ? "operation" : "operations"} to the available queue. Completed work is not affected, and you can claim the parts again.
            </DialogDescription>
          </DialogHeader>
          <div className="my-2 space-y-2">
            <p className="text-xs text-muted-foreground">Only work you have claimed is released; other machinists&rsquo; claims on the same operations stay untouched.</p>
            {releaseBatch.includesHidden && <p className="text-xs text-amber-700 dark:text-amber-300">Includes selected operations hidden by the current filters.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkReleaseDialogOpen(false)} disabled={bulkReleaseMutation.isPending}>Cancel</Button>
            <Button
              onClick={() => bulkReleaseMutation.mutate(releaseBatch)}
              disabled={releaseBatch.items.length === 0 || bulkReleaseMutation.isPending}
            >
              {bulkReleaseMutation.isPending ? <LoaderCircle className="animate-spin" /> : <RotateCcw />} Release claims
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkLocationDialogOpen} onOpenChange={(open) => { if (!bulkLocationMutation.isPending) setBulkLocationDialogOpen(open); }}>
        <DialogContent>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!bulkMoveLocation || selectedLocationOperations.length === 0 || bulkLocationMutation.isPending) return;
            bulkLocationMutation.mutate({ selectedOperations: selectedLocationOperations, location: bulkMoveLocation });
          }}>
            <DialogHeader>
              <DialogTitle>Bulk set location</DialogTitle>
              <DialogDescription>Set one location for {selectedLocationRequirementCount} part {selectedLocationRequirementCount === 1 ? "requirement" : "requirements"} across {selectedLocationOperations.length} selected operations. Claim and completion status will stay the same.</DialogDescription>
            </DialogHeader>
            <div className="my-5 space-y-3">
              <StorageLocationSelect value={bulkMoveLocation} onChange={setBulkMoveLocation} emptyLabel="Choose a location" disabled={bulkLocationMutation.isPending} allowOnRobot={selectedLocationOperations.length > 0 && selectedLocationOperations.every((operation) => onRobotAllowed(operation, operation.effectiveQcResult === "passed", operation.finishingComplete))} />
              <p className="text-xs text-muted-foreground">Location applies to all quantities and operations of each selected part requirement.</p>
              {selectedLocationOperations.some((operation) => !visibleOperationIds.has(operation.id)) && <p className="text-xs text-amber-700 dark:text-amber-300">Includes selected operations hidden by the current filters.</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setBulkLocationDialogOpen(false)} disabled={bulkLocationMutation.isPending}>Cancel</Button>
              <Button type="submit" disabled={!bulkMoveLocation || selectedLocationOperations.length === 0 || bulkLocationMutation.isPending}>{bulkLocationMutation.isPending ? <LoaderCircle className="animate-spin" /> : <MapPin />} Set location</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkActionDialogOpen} onOpenChange={setBulkActionDialogOpen}>
        <DialogContent>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!bulkAction) return;
            bulkActionMutation.mutate({
              action: bulkAction,
              items: bulkBatch.items,
              hiddenCount: bulkBatch.hiddenCount,
              programPath: bulkCamProgramPath.trim(),
              notes: bulkCamNotes.trim(),
              location: bulkLocation,
            });
          }}>
            <DialogHeader>
              <div className="mb-1 grid size-10 place-items-center rounded-full bg-primary/10 text-primary"><ListChecks className="size-5" /></div>
              <DialogTitle>{bulkBatch.action === "claim" ? "Claim" : "Complete"} {bulkBatch.items.length} operations?</DialogTitle>
              <DialogDescription>{bulkBatch.action === "claim"
                ? "This claims every currently available work unit on the selected operations."
                : bulkSharedPrintCount > 0 ? "This completes the selected work, including all users’ claims on selected 3D printing operations. Original work credit is preserved." : "This marks all work you currently have claimed on the selected operations as complete."}</DialogDescription>
            </DialogHeader>
            <div className="my-5 space-y-4">
              <div className="rounded-xl border bg-muted/30 p-3 text-sm">
                <p className="font-semibold">{bulkWorkUnits} {bulkWorkUnits === 1 ? "work unit" : "work units"} total</p>
                <p className="mt-1 text-muted-foreground">Across {bulkBatch.items.length} selected {bulkBatch.items.length === 1 ? "operation" : "operations"}.</p>
                {bulkBatch.hiddenCount > 0 && <p className="mt-1 text-amber-700 dark:text-amber-300">Includes {bulkBatch.hiddenCount} selected operations hidden by the current filters.</p>}
              </div>
              {bulkLocationCount > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold">{bulkBatch.action === "claim" ? "Printer / part location" : "Move completed parts to"} <span className="font-normal text-muted-foreground">(optional)</span></p>
                  <StorageLocationSelect value={bulkLocation} onChange={setBulkLocation} emptyLabel="Keep current locations" disabled={bulkActionMutation.isPending} />
                  <p className="text-xs text-muted-foreground">Applies to {bulkLocationCount} selected {bulkBatch.action === "claim" ? "3D printing" : "manufacturing"} operations. Location is shared by all quantities of each part requirement.</p>
                </div>
              )}
              {bulkCamCount > 0 && (
                <div className="space-y-4 rounded-xl border p-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" htmlFor="bulk-cam-program-path">Shared-drive program path <span className="font-normal text-muted-foreground">(optional)</span></label>
                    <Input id="bulk-cam-program-path" value={bulkCamProgramPath} onChange={(event) => setBulkCamProgramPath(event.target.value)} placeholder="\\\\server\\manufacturing\\program.nc" maxLength={1024} autoFocus />
                    <p className="mt-1.5 text-xs text-muted-foreground">If provided, applied to all {bulkCamCount} selected CAM {bulkCamCount === 1 ? "task" : "tasks"}.</p>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" htmlFor="bulk-cam-notes">Setup notes <span className="font-normal text-muted-foreground">(optional)</span></label>
                    <textarea id="bulk-cam-notes" value={bulkCamNotes} onChange={(event) => setBulkCamNotes(event.target.value)} maxLength={5000} placeholder="Workholding, tooling, post-processor, or setup details…" className="min-h-24 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-ring focus:ring-3 focus:ring-ring/50" />
                  </div>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setBulkActionDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={bulkItems.length === 0 || !bulkAction || bulkActionMutation.isPending}>
                {bulkActionMutation.isPending && <LoaderCircle className="animate-spin" />} {bulkBatch.action === "claim" ? "Claim selected" : "Mark selected complete"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
        <DialogContent>
          <form onSubmit={(event) => { event.preventDefault(); profileMutation.mutate(); }}>
            <DialogHeader>
              <DialogTitle>Edit shop name</DialogTitle>
              <DialogDescription>This name is recorded on claims and completed work instead of your email identifier.</DialogDescription>
            </DialogHeader>
            <div className="my-5 grid grid-cols-[minmax(0,1fr)_7rem] gap-3"><div><label className="mb-1.5 block text-xs font-semibold" htmlFor="profile-first-name">First name</label><Input id="profile-first-name" autoComplete="given-name" value={firstName} onChange={(event) => setFirstName(event.target.value)} required /></div><div><label className="mb-1.5 block text-xs font-semibold" htmlFor="profile-last-initial">Last initial</label><Input id="profile-last-initial" autoComplete="family-name" maxLength={1} value={lastInitial} onChange={(event) => setLastInitial(event.target.value)} required className="uppercase" /></div></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setProfileOpen(false)}>Cancel</Button><Button type="submit" disabled={profileMutation.isPending}>{profileMutation.isPending && <LoaderCircle className="animate-spin" />}Save shop name</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
