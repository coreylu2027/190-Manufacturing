import "server-only";

import { gunzipSync, gzipSync } from "node:zlib";

import { unstable_cache } from "next/cache";

import { enrichOperationsWithQuality, qualityMetadataByRequirement, type QualityProfileRow } from "../quality-control";
import { createAdminClient } from "../supabase/admin";
import { getManufacturingDataVersion, getManufacturingSnapshot, getQualityReviews } from "./index";

async function loadQualitySourceData() {
  const admin = createAdminClient();
  if (!admin) throw new Error("Supabase administration is not configured");

  const [{ reviews, retractedIds }, { data: profiles, error: profileError }] = await Promise.all([
    getQualityReviews(),
    admin.from("profiles").select("id, display_name"),
  ]);
  if (profileError) throw profileError;

  return {
    // Whole quality_control rows arrive; the cached snapshot keeps only what the QC projections read.
    reviews: reviews.map(({ id, production_requirement_id, operation_id, result, notes, rejected_quantity, reviewed_by, reviewed_at }) =>
      ({ id, production_requirement_id, operation_id, result, notes, rejected_quantity, reviewed_by, reviewed_at })),
    profiles: profiles as QualityProfileRow[],
    retractedIds,
  };
}

async function buildSnapshot() {
  const base = await getManufacturingSnapshot();
  // Fetched after the entity reads so a cold build stays within their bounded read concurrency.
  const quality = await loadQualitySourceData();
  const { metadata: qualityByRequirement } = qualityMetadataByRequirement(
    base.operations, quality.reviews, quality.retractedIds, quality.profiles);
  const hiddenRequirements = new Set(base.hiddenRequirementIds);
  const operations = enrichOperationsWithQuality(base.operations, qualityByRequirement);
  const jobs = base.jobs.map((job) => {
    const metadata = qualityByRequirement.get(job.requirementId);
    return {
      ...job,
      qcNotes: metadata?.notes ?? "",
      effectiveQcResult: metadata?.effectiveQcResult ?? "pending" as const,
      lastQualityFailure: metadata?.lastQualityFailure ?? null,
    };
  });

  return {
    operations,
    jobs,
    cotsRequirements: base.cotsRequirements,
    qualityReviews: quality.reviews.filter((review) => !hiddenRequirements.has(review.production_requirement_id ?? -1)),
    retractedQualityReviewIds: quality.retractedIds,
    robots: base.robots,
    hiddenRequirementIds: base.hiddenRequirementIds,
    hiddenPartIds: base.hiddenPartIds,
  };
}

type ManufacturingSnapshot = Awaited<ReturnType<typeof buildSnapshot>>;

/**
 * Next refuses Data Cache entries over 2 MB, which a snapshot passes at roughly
 * 500 parts; every request would then rebuild it. The rows are repetitive, so
 * they are stored compressed, at a small fraction of that size.
 */
const loadCompressedSnapshot = unstable_cache(
  async (version: string) => {
    void version;
    return gzipSync(JSON.stringify(await buildSnapshot())).toString("base64");
  },
  ["manufacturing-projected-snapshot-v10"],
  { revalidate: false },
);

async function loadSnapshotByVersion(version: string): Promise<ManufacturingSnapshot> {
  return JSON.parse(gunzipSync(Buffer.from(await loadCompressedSnapshot(version), "base64")).toString("utf8"));
}

/** The last snapshot this instance read, already parsed. Requests share it, so callers must not modify it. */
let latestSnapshot: { version: string; snapshot: ManufacturingSnapshot } | null = null;
const inFlightSnapshots = new Map<string, Promise<ManufacturingSnapshot>>();

/** Reuse the snapshot in memory, and coalesce concurrent misses handled by the same application instance. */
async function loadSnapshotOnce(version: string) {
  if (latestSnapshot?.version === version) return latestSnapshot.snapshot;
  const existing = inFlightSnapshots.get(version);
  if (existing) return existing;

  const request = loadSnapshotByVersion(version);
  inFlightSnapshots.set(version, request);
  try {
    const snapshot = await request;
    latestSnapshot = { version, snapshot };
    return snapshot;
  } finally {
    if (inFlightSnapshots.get(version) === request) inFlightSnapshots.delete(version);
  }
}

/**
 * Resolve the database's cheap transaction version first, then share the
 * expensive joined projection through Next's server Data Cache.
 */
export async function getCurrentManufacturingSnapshot() {
  let version = await getManufacturingDataVersion();
  // Already in memory: nothing is loaded, so no commit can slip in while it is.
  if (latestSnapshot?.version === version) return latestSnapshot;
  let snapshot = await loadSnapshotOnce(version);

  // If a transaction committed while a cold cache entry was being built, use
  // the newer key before responding. A later commit is covered by Realtime.
  const verifiedVersion = await getManufacturingDataVersion();
  if (verifiedVersion !== version) {
    version = verifiedVersion;
    snapshot = await loadSnapshotOnce(version);
  }

  return { version, snapshot };
}
