/**
 * File purpose: Saves site briefs to a job (site_intel_snapshots) and reuses a recent brief for a repeated request.
 * Fallback/error behavior: a failed save still returns the brief with the reason it was not saved; a failed reuse lookup
 * builds a fresh brief; only a missing or unreadable job stops the request.
 * Known issues: reuse matches the request as sent (address text or rounded coordinates), not the resolved location.
 * Saved briefs are server-authored: the caller's job access and write role are checked here, then the store saves with the
 * service role, because the database does not let members write briefs directly.
 */
import { dateInTimeZone } from './solar.ts';
import type { BriefResult } from './brief.ts';
import type { SiteBrief, SiteBriefRequest } from './types.ts';

/** A repeated request for the same job and site within this window returns the saved brief. */
export const REUSE_WINDOW_MINUTES = 15;

/** Organization roles allowed to save briefs; matches enforce_organization_write_role in the database. */
export const SAVE_ROLES = ['owner', 'admin', 'safety_manager', 'operator'] as const;
export const READ_ONLY_MESSAGE = 'Your organization role is read-only for this operation.';

export type SnapshotJob = { id: string; organizationId: string };
export type StoredSnapshot = { id: string; createdAt: string; brief: SiteBrief };

export type SnapshotRow = {
  organization_id: string;
  job_id: string;
  created_by_user_id: string;
  request_key: string;
  latitude: number;
  longitude: number;
  location_source: 'coordinates' | 'address';
  matched_address: string | null;
  planning_date: string;
  time_zone: string;
  obstacle_radius_nm: number;
  authorization_status: string;
  brief_version: number;
  brief: SiteBrief;
};

/**
 * Database access. findJob, findReusable and canSave run as the signed-in user, so row-level security applies;
 * save runs as the server, because members cannot write briefs directly.
 */
export type SnapshotStore = {
  findJob(jobId: string): Promise<SnapshotJob | null>;
  findReusable(jobId: string, requestKey: string, sinceIso: string): Promise<StoredSnapshot | null>;
  canSave(organizationId: string): Promise<boolean>;
  save(row: SnapshotRow): Promise<{ id: string; createdAt: string }>;
};

export type SnapshotInfo = { id: string; createdAt: string; reused: boolean };

export type SavedBriefResult =
  | { ok: true; brief: SiteBrief; snapshot: SnapshotInfo | null; snapshotError?: string }
  | { ok: false; status: number; error: string };

/** Identifies a request independently of who sent it, so identical requests can share a recent brief. */
export function requestKey(request: SiteBriefRequest) {
  const location = request.latitude !== undefined && request.longitude !== undefined
    ? `coords:${request.latitude.toFixed(5)},${request.longitude.toFixed(5)}`
    : `address:${(request.address ?? '').toLowerCase()}`;
  return `v1|${location}|date:${request.date ?? 'today'}|r:${request.obstacleRadiusNm}`;
}

export function snapshotRow(job: SnapshotJob, userId: string, key: string, brief: SiteBrief, request: SiteBriefRequest): SnapshotRow {
  return {
    organization_id: job.organizationId,
    job_id: job.id,
    created_by_user_id: userId,
    request_key: key,
    latitude: brief.location.latitude,
    longitude: brief.location.longitude,
    location_source: brief.location.source,
    matched_address: brief.location.matchedAddress,
    planning_date: brief.planningDate,
    time_zone: brief.timeZone,
    obstacle_radius_nm: request.obstacleRadiusNm,
    authorization_status: brief.authorization.status,
    brief_version: brief.version,
    brief
  };
}

const SAVE_FAILED_MESSAGE = 'The brief could not be saved to this job.';

export type SnapshotDependencies = {
  store: SnapshotStore;
  now: () => number;
  build: () => Promise<BriefResult>;
  onError?: (event: string, error: unknown) => void;
};

export async function buildAndSaveSiteBrief(
  request: SiteBriefRequest, jobId: string, userId: string, refresh: boolean, deps: SnapshotDependencies
): Promise<SavedBriefResult> {
  let job: SnapshotJob | null;
  try {
    job = await deps.store.findJob(jobId);
  } catch (error) {
    deps.onError?.('site_intel_job_lookup_failed', error);
    return { ok: false, status: 503, error: 'The job could not be checked right now. Try again.' };
  }
  if (!job) return { ok: false, status: 404, error: 'Job not found, or you do not have access to it.' };

  const key = requestKey(request);
  if (!refresh) {
    try {
      const since = new Date(deps.now() - REUSE_WINDOW_MINUTES * 60000).toISOString();
      const recent = await deps.store.findReusable(job.id, key, since);
      // Without an explicit date, "today" must still be the same day at the site.
      const sameDay = recent && (request.date !== undefined || recent.brief.planningDate === dateInTimeZone(deps.now(), recent.brief.timeZone));
      // The database stamps the save time; a time in the future is not trusted.
      const believableTime = recent && Date.parse(recent.createdAt) <= deps.now() + 60000;
      if (recent && sameDay && believableTime) {
        return { ok: true, brief: recent.brief, snapshot: { id: recent.id, createdAt: recent.createdAt, reused: true } };
      }
    } catch (error) {
      deps.onError?.('site_intel_reuse_lookup_failed', error);
    }
  }

  const result = await deps.build();
  if (!result.ok) return result;

  // The server saves on the caller's behalf, so the caller's write role is checked here first.
  let allowed: boolean;
  try {
    allowed = await deps.store.canSave(job.organizationId);
  } catch (error) {
    deps.onError?.('site_intel_role_check_failed', error);
    return { ok: true, brief: result.brief, snapshot: null, snapshotError: SAVE_FAILED_MESSAGE };
  }
  if (!allowed) return { ok: true, brief: result.brief, snapshot: null, snapshotError: READ_ONLY_MESSAGE };

  try {
    const saved = await deps.store.save(snapshotRow(job, userId, key, result.brief, request));
    return { ok: true, brief: result.brief, snapshot: { ...saved, reused: false } };
  } catch (error) {
    deps.onError?.('site_intel_save_failed', error);
    return { ok: true, brief: result.brief, snapshot: null, snapshotError: SAVE_FAILED_MESSAGE };
  }
}
