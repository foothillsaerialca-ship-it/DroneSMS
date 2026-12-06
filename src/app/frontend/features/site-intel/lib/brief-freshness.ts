/**
 * File purpose: Decides whether a job's saved site brief needs refreshing, and what a refresh should request.
 * Fallback/error behavior: a rule that cannot be checked (no job date, a brief run from coordinates) does not flag the brief.
 * Known issues: briefs are planning aids for flights a few days out at most; the limit is in hours, not chart cycles.
 */
import { defaultPlanningDate, formatPlanningDate } from './site-brief-format.ts';

/** A brief older than this needs refreshing. Change this one value to adjust the limit. */
export const STALE_AFTER_HOURS = 24;

export type FreshnessJob = { planned_date: string | null; site_address: string | null };
/** The parts of a saved brief the rules need, available from a full brief or from a saved-brief summary row. */
export type BriefRecord = {
  createdAt: string;
  requestedAddress: string | null;
  planningDate: string;
  latitude: number;
  longitude: number;
  obstacleRadiusNm: number;
};
export type Freshness = { stale: boolean; reasons: string[] };

/** Matches the function's own normalization: collapsed whitespace, case ignored. */
export function normalizeAddress(address: string | null | undefined) {
  return (address ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The address a saved brief was requested with, read from its request key (`v1|address:…|date:…|r:…`). */
export function addressFromRequestKey(requestKey: string | null | undefined) {
  const match = /^v1\|address:(.*)\|date:[^|]*\|r:[^|]*$/.exec(requestKey ?? '');
  return match ? match[1] : null;
}

function hoursAgo(iso: string, now: number) {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? (now - time) / 3600000 : Number.POSITIVE_INFINITY;
}

export function briefFreshness(record: BriefRecord, job: FreshnessJob, now: number): Freshness {
  const reasons: string[] = [];
  const age = hoursAgo(record.createdAt, now);
  if (age > STALE_AFTER_HOURS) {
    reasons.push(`It was run ${age >= 48 ? `${Math.floor(age / 24)} days` : `${Math.floor(age)} hours`} ago; briefs older than ${STALE_AFTER_HOURS} hours should be refreshed.`);
  }
  if (job.planned_date && job.planned_date !== record.planningDate) {
    reasons.push(`It is for ${formatPlanningDate(record.planningDate)}, but the job is now planned for ${formatPlanningDate(job.planned_date)}.`);
  }
  const jobAddress = normalizeAddress(job.site_address);
  if (jobAddress && record.requestedAddress !== null && normalizeAddress(record.requestedAddress) !== jobAddress) {
    reasons.push('The job site address has changed since it was run.');
  }
  return { stale: reasons.length > 0, reasons };
}

export type RefreshRequest = { address?: string; latitude?: number; longitude?: number; date?: string; obstacleRadiusNm: number };

/**
 * What a refresh asks for: the job's current site address (or the brief's coordinates when the job has none), the job's
 * planned date when the function accepts it, and the brief's obstacle radius.
 */
export function refreshRequest(record: BriefRecord, job: FreshnessJob, today: string): RefreshRequest {
  const radius = record.obstacleRadiusNm;
  const date = defaultPlanningDate(job.planned_date, today) || undefined;
  const address = job.site_address?.trim();
  if (address && address.length >= 5) return { address, date, obstacleRadiusNm: radius };
  return { latitude: record.latitude, longitude: record.longitude, date, obstacleRadiusNm: radius };
}

/**
 * The freshness fields of a full saved brief. Pass the radius saved with it: the brief records its radius only when the
 * obstacle data loaded, and a refresh must not fall back to the default when it did not.
 */
export function recordFromBrief(brief: { planningDate: string; location: { latitude: number; longitude: number }; sections: { obstacles: { data?: { searchRadiusNm: number } } } }, createdAt: string, requestedAddress: string | null, savedRadiusNm: number | null = null): BriefRecord {
  return {
    createdAt,
    requestedAddress,
    planningDate: brief.planningDate,
    latitude: brief.location.latitude,
    longitude: brief.location.longitude,
    obstacleRadiusNm: savedRadiusNm ?? brief.sections.obstacles.data?.searchRadiusNm ?? 1
  };
}

/** The freshness fields of a saved-brief summary row. */
export function recordFromSummary(row: { created_at: string; request_key: string | null; planning_date: string; latitude: number; longitude: number; obstacle_radius_nm: number }): BriefRecord {
  return {
    createdAt: row.created_at,
    requestedAddress: addressFromRequestKey(row.request_key),
    planningDate: row.planning_date,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    obstacleRadiusNm: Number(row.obstacle_radius_nm)
  };
}
