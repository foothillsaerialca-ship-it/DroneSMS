/**
 * File purpose: Internal audit options and status helpers: audit areas, finding types, the annual audit cadence, and
 * which nonconformities still need a corrective action.
 * Fallback/error behavior: Helpers return plain values; the database functions enforce every rule again.
 * Known limitation: The annual cadence follows the small-operator SMS manual's yearly internal audit; it is a reminder only.
 */

/** Must match valid_audit_areas in the 20261211020000 migration. */
export const auditAreas = [
  'Safety policy and objectives',
  'Hazard analysis and risk controls',
  'Flight operations and preflight',
  'Flight log and records',
  'Training and qualifications',
  'Equipment and maintenance',
  'Authorizations and insurance',
  'Safety reporting and corrective actions',
  'Management of change',
  'Safety promotion and meetings',
  'Emergency response',
] as const;

export const findingTypes = ['Nonconformity', 'Observation', 'Good practice'] as const;

export const AUDIT_INTERVAL_DAYS = 365;

export type InternalAudit = {
  id: string; audit_number: number; title: string; scope: string | null; areas: string[]; planned_on: string;
  auditor_personnel_id: string | null; status: string; summary: string | null; completed_on: string | null; cancel_reason: string | null;
};
export type AuditFinding = { id: string; audit_id: string; finding_type: string; area: string; description: string; created_at: string };
export type FindingAction = { audit_finding_id: string | null; status: string };

export function formatAuditNumber(auditNumber: number) {
  return `IA-${String(auditNumber).padStart(3, '0')}`;
}

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export type CadenceState = 'Current' | 'Due soon' | 'Overdue' | 'Never done';

/** When the next yearly audit is due, from the latest completed audit. */
export function auditCadence(audits: Pick<InternalAudit, 'status' | 'completed_on'>[], today: string): { state: CadenceState; lastCompleted: string | null; nextDue: string | null } {
  const lastCompleted = audits
    .filter((audit) => audit.status === 'Complete' && audit.completed_on)
    .map((audit) => String(audit.completed_on))
    .sort()
    .at(-1) ?? null;
  if (!lastCompleted) return { state: 'Never done', lastCompleted: null, nextDue: null };
  const nextDue = addDays(lastCompleted, AUDIT_INTERVAL_DAYS);
  const state = nextDue < today ? 'Overdue' : nextDue <= addDays(today, 30) ? 'Due soon' : 'Current';
  return { state, lastCompleted, nextDue };
}

/** Nonconformities with no open, complete, or verified corrective action. */
export function unresolvedNonconformities(findings: AuditFinding[], actions: FindingAction[]) {
  const covered = new Set(actions.filter((action) => action.status !== 'Cancelled').map((action) => action.audit_finding_id));
  return findings.filter((finding) => finding.finding_type === 'Nonconformity' && !covered.has(finding.id));
}

export function isAuditOpen(status: string) {
  return status === 'Planned' || status === 'In Progress';
}
