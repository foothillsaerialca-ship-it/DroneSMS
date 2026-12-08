/**
 * File purpose: Defines corrective action and investigation options, validation, and status helpers shared by the register and source panels.
 * Fallback/error behavior: Validation returns a user-facing message or null; helpers return stable fallbacks for missing values.
 * Known limitation: The database functions re-check every rule; these helpers only give early, friendly feedback.
 */

/** Must match public.valid_contributing_factors in the corrective-actions migration. */
export const contributingFactorOptions = [
  'Human factors',
  'Training or experience',
  'Procedure or checklist',
  'Equipment or maintenance',
  'Weather or environment',
  'Airspace or traffic',
  'Communication',
  'Planning or site assessment',
  'Supervision or workload',
  'Organizational',
] as const;

/** Must match the corrective_actions.action_type check constraint. */
export const correctiveActionTypes = [
  'Procedure or checklist change',
  'Training',
  'Equipment or maintenance',
  'Communication',
  'Site or operational control',
  'Other',
] as const;

export const correctiveActionStatuses = ['Open', 'In Progress', 'Complete', 'Verified', 'Cancelled'] as const;
export const correctiveActionSourceTypes = ['Safety Report', 'Safety Event', 'Safety Assurance Review', 'Internal Audit', 'Other'] as const;

export type CorrectiveActionStatus = (typeof correctiveActionStatuses)[number];
export type CorrectiveActionSourceType = (typeof correctiveActionSourceTypes)[number];

export type CorrectiveActionDraft = {
  title: string;
  actionType: string;
  description: string;
  ownerPersonnelId: string;
  dueDate: string;
};

export const blankCorrectiveAction: CorrectiveActionDraft = {
  title: '',
  actionType: 'Procedure or checklist change',
  description: '',
  ownerPersonnelId: '',
  dueDate: '',
};

export function validateCorrectiveAction(draft: CorrectiveActionDraft): string | null {
  if (!draft.title.trim()) return 'Describe the corrective action.';
  if (draft.title.trim().length > 200) return 'Keep the action title under 200 characters.';
  if (!(correctiveActionTypes as readonly string[]).includes(draft.actionType)) return 'Choose an action type.';
  if (draft.description.length > 4000) return 'Keep the details under 4,000 characters.';
  return null;
}

/** Arguments for the create_corrective_action database function. */
export function correctiveActionRpcArgs(sourceType: CorrectiveActionSourceType, sourceRecordId: string | null, draft: CorrectiveActionDraft) {
  return {
    source_type_value: sourceType,
    source_record_id: sourceRecordId || undefined,
    title_value: draft.title.trim(),
    action_type_value: draft.actionType,
    description_value: draft.description.trim() || undefined,
    owner_personnel_id_value: draft.ownerPersonnelId || undefined,
    due_date_value: draft.dueDate || undefined,
  };
}

/** Arguments for the raise_audit_finding_action database function. */
export function auditFindingActionRpcArgs(findingId: string, draft: CorrectiveActionDraft) {
  return {
    target_finding_id: findingId,
    title_value: draft.title.trim(),
    action_type_value: draft.actionType,
    description_value: draft.description.trim() || undefined,
    owner_personnel_id_value: draft.ownerPersonnelId || undefined,
    due_date_value: draft.dueDate || undefined,
  };
}

export function formatCorrectiveActionNumber(actionNumber: number) {
  return `CA-${String(actionNumber).padStart(3, '0')}`;
}

/** Actions that still need work or verification. */
export function isCorrectiveActionOpen(status: string) {
  return status === 'Open' || status === 'In Progress' || status === 'Complete';
}

/** True when an unfinished action is past its due date (today is YYYY-MM-DD). */
export function isCorrectiveActionOverdue(action: { status: string; due_date: string | null }, today: string) {
  return Boolean(action.due_date) && (action.status === 'Open' || action.status === 'In Progress') && String(action.due_date) < today;
}

/** The next step for an action, phrased for the register. */
export function nextCorrectiveActionStep(status: string) {
  switch (status) {
    case 'Open': return 'Waiting to start';
    case 'In Progress': return 'In progress — complete with evidence';
    case 'Complete': return 'Waiting for Safety Manager verification';
    case 'Verified': return 'Verified effective';
    case 'Cancelled': return 'Cancelled';
    default: return status || 'Unknown';
  }
}
