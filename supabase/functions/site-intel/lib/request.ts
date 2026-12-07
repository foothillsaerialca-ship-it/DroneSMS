/**
 * File purpose: Validates the site-intel request body.
 * Fallback/error behavior: returns a user-facing error message instead of throwing; unknown fields are ignored.
 * Known issues: coordinates outside the United States are accepted, but most sources return no data for them.
 */
import type { SiteBriefRequest } from './types.ts';

export const DEFAULT_OBSTACLE_RADIUS_NM = 1;
export const MAX_OBSTACLE_RADIUS_NM = 3;
const MIN_OBSTACLE_RADIUS_NM = 0.1;
const MAX_ADDRESS_LENGTH = 200;
const DAY_MS = 86400000;

/** Saving options sit beside the brief request because they do not change the brief itself. */
export type SaveOptions = { jobId: string | null; proposalId: string | null; refresh: boolean };

type ParseResult = { ok: true; value: SiteBriefRequest; save: SaveOptions } | { ok: false; error: string };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRealDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseSiteBriefRequest(body: unknown, nowMs: number): ParseResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'A JSON object request body is required.' };
  const input = body as Record<string, unknown>;
  const value: SiteBriefRequest = { obstacleRadiusNm: DEFAULT_OBSTACLE_RADIUS_NM };

  const hasLatitude = input.latitude !== undefined && input.latitude !== null;
  const hasLongitude = input.longitude !== undefined && input.longitude !== null;
  if (hasLatitude !== hasLongitude) return { ok: false, error: 'Provide both latitude and longitude.' };
  if (hasLatitude) {
    const latitude = input.latitude;
    const longitude = input.longitude;
    if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) return { ok: false, error: 'Latitude must be a number from -90 to 90.' };
    if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return { ok: false, error: 'Longitude must be a number from -180 to 180.' };
    value.latitude = latitude;
    value.longitude = longitude;
  }

  if (input.address !== undefined && input.address !== null && input.address !== '') {
    if (typeof input.address !== 'string') return { ok: false, error: 'Address must be text.' };
    const address = input.address.replace(/\s+/g, ' ').trim();
    if (address.length < 5 || address.length > MAX_ADDRESS_LENGTH) return { ok: false, error: `Address must be 5 to ${MAX_ADDRESS_LENGTH} characters.` };
    value.address = address;
  }
  if (!hasLatitude && !value.address) return { ok: false, error: 'Provide an address or latitude and longitude.' };

  if (input.date !== undefined && input.date !== null && input.date !== '') {
    if (typeof input.date !== 'string' || !isRealDate(input.date)) return { ok: false, error: 'Date must be a real calendar date in YYYY-MM-DD format.' };
    const dateMs = Date.parse(`${input.date}T12:00:00Z`);
    if (dateMs < nowMs - 7 * DAY_MS || dateMs > nowMs + 400 * DAY_MS) return { ok: false, error: 'Date must be within the past week or the next 400 days.' };
    value.date = input.date;
  }

  if (input.obstacleRadiusNm !== undefined && input.obstacleRadiusNm !== null) {
    const radius = input.obstacleRadiusNm;
    if (typeof radius !== 'number' || !Number.isFinite(radius) || radius < MIN_OBSTACLE_RADIUS_NM || radius > MAX_OBSTACLE_RADIUS_NM) {
      return { ok: false, error: `Obstacle radius must be ${MIN_OBSTACLE_RADIUS_NM} to ${MAX_OBSTACLE_RADIUS_NM} nautical miles.` };
    }
    value.obstacleRadiusNm = Math.round(radius * 100) / 100;
  }

  const save: SaveOptions = { jobId: null, proposalId: null, refresh: false };
  if (input.jobId !== undefined && input.jobId !== null && input.jobId !== '') {
    if (typeof input.jobId !== 'string' || !UUID_PATTERN.test(input.jobId)) return { ok: false, error: 'Job ID must be a valid ID.' };
    save.jobId = input.jobId.toLowerCase();
  }
  if (input.proposalId !== undefined && input.proposalId !== null && input.proposalId !== '') {
    if (typeof input.proposalId !== 'string' || !UUID_PATTERN.test(input.proposalId)) return { ok: false, error: 'Proposal ID must be a valid ID.' };
    save.proposalId = input.proposalId.toLowerCase();
  }
  if (save.jobId && save.proposalId) return { ok: false, error: 'Save the brief to a job or a proposal, not both.' };
  if (input.refresh !== undefined && input.refresh !== null) {
    if (typeof input.refresh !== 'boolean') return { ok: false, error: 'Refresh must be true or false.' };
    save.refresh = input.refresh;
  }
  return { ok: true, value, save };
}
