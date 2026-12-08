/**
 * File purpose: Authorization register, insurance, and maintenance-interval options and status rules shared by the register, job hub, equipment record, and packet.
 * Fallback/error behavior: Pure functions; missing dates are treated as open-ended where the database allows it.
 * Known limitation: Option lists must match the checks in the Phase 3 migrations; parity tests guard this. Kept free of app imports so Node tests can load it.
 */

export const authorizationTypes = [
  'Part 107 waiver',
  'Airspace authorization',
  'COA',
  'Section 44807 exemption',
  'Agency or landowner permit',
  'Other',
] as const;

export const coverageTypes = [
  'Aviation liability',
  'General liability',
  'Hull / physical damage',
  'Pollution / chemical liability',
  'Workers compensation',
  'Other',
] as const;

/** Days before expiry when an authorization or policy shows as expiring. */
export const EXPIRY_WARNING_DAYS = 30;
/** Share of a maintenance interval used before it shows as due soon. */
export const MAINTENANCE_WARNING_SHARE = 0.9;

export type Authorization = {
  id: string;
  register_number: number;
  authorization_type: string;
  reference_number: string;
  title: string;
  issued_by: string | null;
  waived_regulations: string | null;
  conditions: string | null;
  effective_on: string;
  expires_on: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
};

export type AuthorizationState = 'Active' | 'Expiring' | 'Expired' | 'Not yet in effect' | 'Revoked';

/** Today's date in local time as YYYY-MM-DD. */
export function localToday(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Same rules as the Ready to Operate authorization check: revoked, not yet effective, or past expiry blocks. */
export function authorizationState(item: Pick<Authorization, 'effective_on' | 'expires_on' | 'revoked_at'>, today = localToday()): AuthorizationState {
  if (item.revoked_at) return 'Revoked';
  if (item.effective_on > today) return 'Not yet in effect';
  if (item.expires_on && item.expires_on < today) return 'Expired';
  if (item.expires_on && daysBetween(today, item.expires_on) <= EXPIRY_WARNING_DAYS) return 'Expiring';
  return 'Active';
}

export function authorizationBlocks(state: AuthorizationState) {
  return state === 'Revoked' || state === 'Expired' || state === 'Not yet in effect';
}

export const stateTone: Record<AuthorizationState, string> = {
  Active: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Expiring: 'border-amber-200 bg-amber-50 text-amber-900',
  Expired: 'border-red-200 bg-red-50 text-red-800',
  'Not yet in effect': 'border-amber-200 bg-amber-50 text-amber-900',
  Revoked: 'border-slate-200 bg-slate-100 text-slate-600',
};

/**
 * Problems Ready to Operate will raise for one linked authorization, in the same order as the database check.
 * An empty pilot or aircraft list means the authorization does not limit pilots or aircraft.
 */
export function authorizationProblems(
  item: Authorization,
  approvedPilotIds: string[],
  approvedAircraftIds: string[],
  rpicId: string | null,
  drones: { id: string; name: string }[],
  today = localToday(),
) {
  const problems: string[] = [];
  const state = authorizationState(item, today);
  if (state === 'Revoked') problems.push(`${item.reference_number} has been revoked.`);
  else if (state === 'Not yet in effect') problems.push(`${item.reference_number} is not in effect until ${item.effective_on}.`);
  else if (state === 'Expired') problems.push(`${item.reference_number} expired on ${item.expires_on}.`);
  if (approvedPilotIds.length && rpicId && !approvedPilotIds.includes(rpicId)) problems.push(`The assigned RPIC is not an approved pilot on ${item.reference_number}.`);
  if (approvedAircraftIds.length) {
    for (const drone of drones) if (!approvedAircraftIds.includes(drone.id)) problems.push(`${drone.name} is not an approved aircraft on ${item.reference_number}.`);
  }
  return problems;
}

export type InsurancePolicy = {
  id: string;
  coverage_type: string;
  carrier: string;
  policy_number: string;
  per_occurrence_limit: number | string | null;
  aggregate_limit: number | string | null;
  effective_on: string;
  expires_on: string;
  notes: string | null;
  archived_at: string | null;
  /** The carrier-issued certificate of insurance, when one is attached (bucket insurance-certificates). */
  certificate_path?: string | null;
  certificate_file_name?: string | null;
  certificate_mime_type?: string | null;
  certificate_uploaded_at?: string | null;
};

/** Where certificates of insurance are stored: <organization id>/<policy id>/<file>. */
export const INSURANCE_CERTIFICATE_BUCKET = 'insurance-certificates';

/** A storage path for a new certificate file, keeping a readable, storage-safe version of the file name. */
export function certificateStoragePath(organizationId: string, policyId: string, fileName: string, id: string) {
  const safe = fileName.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(-120) || 'certificate';
  return `${organizationId}/${policyId}/${id}-${safe}`;
}

export type AdditionalInsured = { id: string; policy_id: string; client_name: string; endorsement_reference: string | null; removed_at: string | null };

export function policyState(policy: Pick<InsurancePolicy, 'effective_on' | 'expires_on' | 'archived_at'>, today = localToday()): AuthorizationState {
  return authorizationState({ effective_on: policy.effective_on, expires_on: policy.expires_on, revoked_at: policy.archived_at }, today);
}

function normalizeName(value: string | null | undefined) {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** True when a record archived or removed at `endedAt` (a timestamp) was still current on `date` (YYYY-MM-DD, local). */
function stillCurrentOn(endedAt: string | null, date: string) {
  if (!endedAt) return true;
  const ended = new Date(endedAt);
  return Number.isNaN(ended.getTime()) ? false : localToday(ended) > date;
}

/**
 * Policies in force on a date, and whether the client is named as additional insured on any of them (case and punctuation ignored).
 * A policy archived, or a client removed, after that date still counts, so packets regenerated later keep the coverage the job had.
 */
export function insuranceForJob(policies: InsurancePolicy[], insureds: AdditionalInsured[], clientName: string | null | undefined, date: string) {
  const active = policies.filter((policy) => stillCurrentOn(policy.archived_at, date) && policy.effective_on <= date && policy.expires_on >= date);
  const client = normalizeName(clientName);
  const endorsements = client
    ? insureds.filter((entry) => stillCurrentOn(entry.removed_at, date) && normalizeName(entry.client_name) === client && active.some((policy) => policy.id === entry.policy_id))
    : [];
  return { active, endorsements };
}

export function formatMoney(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return 'Not recorded';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Not recorded';
  return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

export type MaintenanceIntervalStatus = {
  interval_id: string;
  equipment_id: string;
  task_name: string;
  interval_flight_hours: number | string | null;
  interval_flights: number | null;
  interval_days: number | null;
  last_performed_on: string | null;
  counting_from: string;
  flight_hours_since: number | string;
  flights_since: number;
  days_since: number;
};

export type MaintenanceLevel = 'ok' | 'due-soon' | 'overdue';

/** The most-used limit of an interval decides its level; every limit that is due or near due is described. */
export function maintenanceDue(status: MaintenanceIntervalStatus): { level: MaintenanceLevel; details: string[] } {
  const usage: { used: number; limit: number; label: string }[] = [];
  const hoursLimit = Number(status.interval_flight_hours);
  if (status.interval_flight_hours !== null && hoursLimit > 0) usage.push({ used: Number(status.flight_hours_since) || 0, limit: hoursLimit, label: 'flight hours' });
  if (status.interval_flights) usage.push({ used: status.flights_since, limit: status.interval_flights, label: 'flights' });
  if (status.interval_days) usage.push({ used: status.days_since, limit: status.interval_days, label: 'days' });
  let level: MaintenanceLevel = 'ok';
  const details: string[] = [];
  for (const item of usage) {
    const share = item.used / item.limit;
    const used = item.label === 'flight hours' ? item.used.toFixed(1) : String(item.used);
    if (share >= 1) { level = 'overdue'; details.push(`${used} of ${item.limit} ${item.label}`); }
    else if (share >= MAINTENANCE_WARNING_SHARE) { if (level === 'ok') level = 'due-soon'; details.push(`${used} of ${item.limit} ${item.label}`); }
  }
  return { level, details };
}

export const maintenanceLabel: Record<MaintenanceLevel, string> = { ok: 'Current', 'due-soon': 'Due soon', overdue: 'Overdue' };
export const maintenanceTone: Record<MaintenanceLevel, string> = {
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  'due-soon': 'border-amber-200 bg-amber-50 text-amber-900',
  overdue: 'border-red-200 bg-red-50 text-red-800',
};

/** Worst maintenance level across an aircraft's intervals. */
export function worstMaintenance(statuses: MaintenanceIntervalStatus[]): MaintenanceLevel {
  const levels = statuses.map((status) => maintenanceDue(status).level);
  return levels.includes('overdue') ? 'overdue' : levels.includes('due-soon') ? 'due-soon' : 'ok';
}
