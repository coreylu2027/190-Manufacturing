import type { StorageLocation } from "./storage-locations";

export const OPERATION_STATUSES = [
  "Planned",
  "Ready",
  "In Progress",
  "Blocked",
  "Complete",
] as const;

export type OperationStatus = (typeof OPERATION_STATUSES)[number];

export const USER_ROLES = ["machinist", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface AppUser {
  id: string;
  name: string;
  email: string | null;
  role: UserRole;
  approved: boolean;
}

export type OperationWorkType = "Manufacturing" | "CAM";
export type OperationQuantityAction = "claim" | "release" | "complete" | "undo_complete";
export type FabricationAction = OperationQuantityAction | "steal";

export interface OperationAllocation {
  userId: string;
  name: string;
  claimed: number;
  completed: number;
}

export interface CamDependency {
  operationId: number;
  status: OperationStatus;
  completedBy: string;
  programPath: string | null;
  notes: string;
}

export type QualityResult = "pending" | "passed" | "failed";

export interface QualityFailureSummary {
  notes: string;
  rejectedQuantity: number | null;
  reviewedAt: string;
  reviewedBy: string | null;
}

export interface QualityLocationFields {
  storageLocation: StorageLocation | null;
  locationUpdatedBy: string | null;
  locationUpdatedAt: string | null;
  effectiveQcResult: QualityResult;
  lastQualityFailure: QualityFailureSummary | null;
}

export interface ObsoletionFields {
  hidden: boolean;
  /** Bought rather than made: routing and finishing are retired. */
  offTheShelf: boolean;
  visibilityVersion: number;
  obsolete: boolean;
  obsoletionVersion: number;
  obsoletionChangedAt: string | null;
  obsoletionChangedBy: string | null;
  obsoletionOrigin: "manual" | "automatic" | null;
  replacementRequirementId: number | null;
}

export interface ManufacturingOperation extends QualityLocationFields, ObsoletionFields {
  id: number;
  requirementId: number | null;
  requirementKey: string | null;
  operationKey: string;
  partNumber: string;
  revision: string | null;
  partName: string;
  assemblyNumber: string;
  documentName: string | null;
  /** QC and finishing happen after this operation number; null means after every operation except threaded inserts. */
  qcAfterOperation: number | null;
  /** The document of the root assembly this was synced through, which differs from documentName for imported subassemblies. */
  syncedFromDocument: string | null;
  sourceRoot: string | null;
  sourceAssemblyRevision: string | null;
  requiredPartRevision: string | null;
  configuration: string | null;
  bomPositions: string | null;
  material: string | null;
  finishing: string | null;
  finishingRequired: boolean;
  finishingComplete: boolean;
  requirementStatus: string;
  requirementMachinist: string | null;
  activeInBom: boolean;
  engineeringChanged: boolean;
  disposition: string | null;
  productionNotes: string;
  qualityNotes: string;
  qualityReviewedBy: string | null;
  qualityReviewedAt: string | null;
  quantity: number;
  taskQuantity: number;
  claimedQuantity: number;
  completedQuantity: number;
  availableQuantity: number;
  allocations: OperationAllocation[];
  operationNumber: "OP1" | "OP2" | "OP3" | "OP4";
  workType: OperationWorkType;
  machine: string;
  status: OperationStatus;
  machinist: string;
  startedAt: string | null;
  completedAt: string | null;
  activeInRouting: boolean;
  camProgramPath: string | null;
  camNotes: string;
  camDependency: CamDependency | null;
  drawingUrl: string | null;
  hasDrawingPdf: boolean;
  drawingPdfName: string | null;
  hasStepFile: boolean;
  stepName: string | null;
  onshapeUrl: string | null;
}

/** A purchased (COTS) part's requirement. It has no routing, but it has a location. */
export interface CotsRequirement extends QualityLocationFields, ObsoletionFields {
  requirementId: number;
  requirementKey: string | null;
  partNumber: string;
  revision: string | null;
  partName: string;
  assemblyNumber: string;
  documentName: string | null;
  syncedFromDocument: string | null;
  sourceRoot: string | null;
  sourceAssemblyRevision: string | null;
  requiredPartRevision: string | null;
  configuration: string | null;
  bomPositions: string | null;
  material: string | null;
  vendor: string | null;
  requirementStatus: string;
  requirementMachinist: string | null;
  activeInBom: boolean;
  engineeringChanged: boolean;
  disposition: string | null;
  productionNotes: string;
  quantity: number;
  onshapeUrl: string | null;
}

export interface OperationsResponse {
  operations: ManufacturingOperation[];
  cotsRequirements?: CotsRequirement[];
  dataVersion?: string;
  syncedAt: string;
  user: AppUser | null;
}

export interface FabricationJob extends QualityLocationFields, ObsoletionFields {
  id: number;
  productionKey: string;
  requirementId: number;
  partNumber: string;
  partName: string;
  assemblyNumber: string;
  documentName: string | null;
  quantity: number;
  color: string;
  productionNotes: string;
  qcNotes: string;
  status: OperationStatus;
  requirementStatus: string;
  machinist: string;
  active: boolean;
  lastSyncedAt: string | null;
  drawingUrl: string | null;
  hasDrawingPdf: boolean;
  drawingPdfName: string | null;
  hasStepFile: boolean;
  stepName: string | null;
  onshapeUrl: string | null;
}

export interface FabricationResponse {
  jobs: FabricationJob[];
  dataVersion?: string;
  syncedAt: string;
  user: AppUser | null;
}

export interface FabricationActionPatch {
  action: FabricationAction;
  confirmed?: true;
}

export interface OperationPatch {
  status?: OperationStatus;
  machinist?: string;
}

export interface OperationQuantityPatch {
  action: OperationQuantityAction;
  quantity: number;
  programPath?: string;
  notes?: string;
  location?: StorageLocation;
  completeAllClaims?: boolean;
}

export interface OperationStealPatch {
  action: "steal";
  confirmed: true;
}

export interface CamHandoffPatch {
  action: "edit_cam_handoff";
  completedBy: string;
  programPath: string;
  notes: string;
}

export type OperationActionPatch = OperationQuantityPatch | OperationStealPatch;

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  data: Record<string, unknown>;
  createdAt: string;
}

/** Someone an administrator can assign work to. */
export interface Assignee {
  id: string;
  name: string;
}

export interface AdminUserSummary {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  approved: boolean;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface QualityControlItem extends QualityLocationFields {
  requirementId: number;
  operations: ManufacturingOperation[];
  result: QualityResult;
  productionNotes: string;
  notes: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
}

/** One robot's parts, for the administrator's show/hide switches. */
export interface RobotSummary {
  code: string;
  name: string;
  hidden: boolean;
  changedBy: string | null;
  changedAt: string | null;
  /** Current requirements, and how many of them have work in progress. */
  parts: number;
  inProgress: number;
  assemblies: Array<{ number: string; name: string | null; document: string | null; parts: number }>;
}

export interface AdminResponse {
  users: AdminUserSummary[];
  qualityControl: QualityControlItem[];
  /** Every robot, including hidden ones. */
  robots: RobotSummary[];
}
