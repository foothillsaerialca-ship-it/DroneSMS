/**
 * File purpose: Calls the site-intel Edge Function and reads the site briefs saved to a job or a proposal.
 * Fallback/error behavior: function and query failures return a user-facing message; error bodies from the function are
 * shown when they carry one, otherwise a generic message.
 * Known issues: the response is trusted to follow version 1 of the brief contract; a different version is reported as an error.
 */
import { supabase } from '@frontend/lib/supabase';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { addressFromRequestKey } from './brief-freshness';

/** Saves the brief to a job or a proposal; with neither, the brief is returned without being saved. */
export type SiteBriefInput = {
  jobId?: string;
  proposalId?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  date?: string;
  obstacleRadiusNm: number;
  refresh?: boolean;
};

export type SnapshotInfo = { id: string; createdAt: string; reused: boolean };

export type RunResult =
  | { ok: true; brief: SiteBrief; snapshot: SnapshotInfo | null; snapshotError: string | null }
  | { ok: false; error: string };

export type SavedBriefSummary = {
  id: string;
  created_at: string;
  planning_date: string;
  time_zone: string;
  authorization_status: string;
  matched_address: string | null;
  latitude: number;
  longitude: number;
  obstacle_radius_nm: number;
  request_key: string | null;
};

const GENERIC_ERROR = 'The site brief could not be loaded. Check your connection and try again.';

function isSiteBrief(value: unknown): value is SiteBrief {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.version === 1 && typeof record.planningDate === 'string' && typeof record.timeZone === 'string'
    && Boolean(record.authorization) && Boolean(record.sections) && Boolean(record.location);
}

/** Reads `{ error }` from a failed function response when the function sent one. */
async function functionErrorMessage(error: unknown) {
  const context = error && typeof error === 'object' && 'context' in error ? (error as { context: unknown }).context : null;
  if (context && typeof context === 'object' && 'json' in context && typeof (context as Response).json === 'function') {
    try {
      const body = await (context as Response).json() as { error?: unknown };
      if (typeof body?.error === 'string' && body.error.trim()) return body.error;
    } catch {
      // The body was not JSON; fall through to the generic message.
    }
  }
  return GENERIC_ERROR;
}

export async function runSiteBrief(input: SiteBriefInput): Promise<RunResult> {
  const body: Record<string, unknown> = { obstacleRadiusNm: input.obstacleRadiusNm };
  if (input.jobId) body.jobId = input.jobId;
  else if (input.proposalId) body.proposalId = input.proposalId;
  if (input.latitude !== undefined && input.longitude !== undefined) {
    body.latitude = input.latitude;
    body.longitude = input.longitude;
  } else {
    body.address = input.address ?? '';
  }
  if (input.date) body.date = input.date;
  if (input.refresh) body.refresh = true;

  try {
    const { data, error } = await supabase.functions.invoke('site-intel', { body });
    if (error) return { ok: false, error: await functionErrorMessage(error) };
    if (!isSiteBrief(data)) return { ok: false, error: GENERIC_ERROR };
    const record = data as SiteBrief & { snapshot?: SnapshotInfo | null; snapshotError?: string };
    return { ok: true, brief: record, snapshot: record.snapshot ?? null, snapshotError: record.snapshotError ?? null };
  } catch {
    return { ok: false, error: GENERIC_ERROR };
  }
}

const SUMMARY_COLUMNS = 'id, created_at, planning_date, time_zone, authorization_status, matched_address, latitude, longitude, obstacle_radius_nm, request_key';

export async function listSavedBriefs(jobId: string): Promise<{ briefs: SavedBriefSummary[]; error: string | null }> {
  const { data, error } = await supabase
    .from('site_intel_snapshots')
    .select(SUMMARY_COLUMNS)
    .eq('job_id', jobId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) return { briefs: [], error: 'Saved briefs could not be loaded.' };
  return { briefs: (data ?? []) as SavedBriefSummary[], error: null };
}

export async function loadSavedBrief(snapshotId: string): Promise<{ brief: SiteBrief | null; error: string | null }> {
  const { data, error } = await supabase.from('site_intel_snapshots').select('brief').eq('id', snapshotId).maybeSingle();
  if (error || !data) return { brief: null, error: 'That saved brief could not be loaded.' };
  const brief = (data as { brief: unknown }).brief;
  return isSiteBrief(brief) ? { brief, error: null } : { brief: null, error: 'That saved brief is in a format this page cannot show.' };
}

/** `requestedAddress` is the address the brief was run for, or null when it was run from coordinates. */
/** `obstacleRadiusNm` is the radius the brief was requested with; the brief itself only records it when obstacle data loaded. */
export type LatestBrief = { id: string | null; createdAt: string; brief: SiteBrief; requestedAddress: string | null; obstacleRadiusNm: number | null };

/** The most recent brief saved to a job (for JHA suggestions) or a proposal. Returns null when none is saved. */
export async function loadLatestBrief(ownerId: string, owner: 'job' | 'proposal' = 'job'): Promise<{ latest: LatestBrief | null; error: string | null }> {
  const { data, error } = await supabase
    .from('site_intel_snapshots')
    .select('id, created_at, brief, request_key, obstacle_radius_nm')
    .eq(owner === 'job' ? 'job_id' : 'proposal_id', ownerId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { latest: null, error: 'The saved site brief could not be loaded.' };
  if (!data) return { latest: null, error: null };
  const row = data as { id: string; created_at: string; brief: unknown; request_key: string | null; obstacle_radius_nm: number | string | null };
  const radius = row.obstacle_radius_nm === null ? null : Number(row.obstacle_radius_nm);
  return isSiteBrief(row.brief) ? { latest: { id: row.id, createdAt: row.created_at, brief: row.brief, requestedAddress: addressFromRequestKey(row.request_key), obstacleRadiusNm: Number.isFinite(radius) ? radius : null }, error: null } : { latest: null, error: 'The saved site brief is in a format this page cannot use.' };
}
