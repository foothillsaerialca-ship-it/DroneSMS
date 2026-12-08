/**
 * File purpose: Defines quick safety report options, validation, and display helpers shared by the reporting form and the review queue.
 * Fallback/error behavior: Validation returns a user-facing message or null; display helpers return stable fallbacks for missing values.
 * Known limitation: The database functions re-check every rule; these helpers only give early, friendly feedback.
 */
export const safetyReportTypes = ['Near Miss', 'Hazard', 'Safety Concern'] as const;

/** Must match the safety_reports.hazard_categories check constraint. */
export const safetyReportCategories = [
  'Airspace or air traffic',
  'Aircraft or equipment',
  'Weather or environment',
  'People or public',
  'Procedure or checklist',
  'Communication',
  'Fatigue or human factors',
  'Wildlife',
  'Site or obstacles',
  'Other',
] as const;

export const safetyReportStatuses = ['New', 'Acknowledged', 'Investigating', 'Closed'] as const;
export const openSafetyReportStatuses: readonly SafetyReportStatus[] = ['New', 'Acknowledged', 'Investigating'];

export type SafetyReportType = (typeof safetyReportTypes)[number];
export type SafetyReportStatus = (typeof safetyReportStatuses)[number];

export type SafetyReportDraft = {
  reportType: string;
  whatHappened: string;
  whatWeShouldKnow: string;
  categories: string[];
  occurredOn: string;
  jobId: string;
  location: string;
  anonymous: boolean;
};

export const blankSafetyReport: SafetyReportDraft = {
  reportType: 'Near Miss',
  whatHappened: '',
  whatWeShouldKnow: '',
  categories: [],
  occurredOn: '',
  jobId: '',
  location: '',
  anonymous: false,
};

export const SAFETY_REPORT_TEXT_LIMIT = 4000;

/** Returns the first problem with a draft, or null when it can be submitted. */
export function validateSafetyReport(draft: SafetyReportDraft, today: string): string | null {
  if (!(safetyReportTypes as readonly string[]).includes(draft.reportType)) return 'Choose what kind of report this is.';
  if (!draft.whatHappened.trim()) return 'Describe what happened.';
  if (!draft.whatWeShouldKnow.trim()) return 'Describe what the team should know.';
  if (draft.whatHappened.length > SAFETY_REPORT_TEXT_LIMIT || draft.whatWeShouldKnow.length > SAFETY_REPORT_TEXT_LIMIT) {
    return `Keep each answer under ${SAFETY_REPORT_TEXT_LIMIT.toLocaleString('en-US')} characters.`;
  }
  if (draft.categories.some((category) => !(safetyReportCategories as readonly string[]).includes(category))) return 'Choose categories from the list.';
  if (draft.occurredOn && draft.occurredOn > today) return 'The date cannot be in the future.';
  return null;
}

/** Arguments for the submit_safety_report database function. */
export function safetyReportRpcArgs(draft: SafetyReportDraft) {
  return {
    report_type_value: draft.reportType,
    what_happened_value: draft.whatHappened.trim(),
    what_we_should_know_value: draft.whatWeShouldKnow.trim(),
    hazard_categories_value: draft.categories,
    occurred_on_value: draft.occurredOn || undefined,
    related_job_id: draft.jobId || undefined,
    location_description_value: draft.location.trim() || undefined,
    submit_anonymously: draft.anonymous,
  };
}

export function formatSafetyReportNumber(reportNumber: number) {
  return `SR-${String(reportNumber).padStart(3, '0')}`;
}

/** Plain-language status for the person who submitted the report. */
export function describeStatusForReporter(status: string) {
  switch (status) {
    case 'New': return 'Received — waiting for the Safety Manager to review it.';
    case 'Acknowledged': return 'Reviewed by the Safety Manager.';
    case 'Investigating': return 'Being investigated.';
    case 'Closed': return 'Closed.';
    default: return status || 'Unknown';
  }
}

/** Short excerpt for queue rows; never cuts a word in half when a space is nearby. */
export function excerpt(text: string, length = 90) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= length) return clean;
  const cut = clean.slice(0, length);
  const space = cut.lastIndexOf(' ');
  return `${(space > length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
