/**
 * File purpose: Training and qualification options, plus the red/yellow/green currency status for a person.
 * Fallback/error behavior: Missing dates and records are treated conservatively; unknown values are ignored.
 * Known limitation: Must match the training and qualification checks in the training migration; parity tests guard this.
 */

/** Local-calendar days until an ISO date (same rule as date-utils daysUntilDate, kept here so Node tests can import this file). */
function daysUntilLocalDate(date: string) {
  const target = new Date(`${date}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((target.getTime() - today.getTime()) / 86_400_000);
}

export const trainingCategories = [
  'Part 107 recurrent',
  'Aircraft type',
  'Company procedures',
  'Emergency procedures',
  'First aid / CPR',
  'Hazmat / chemical handling',
  'Other',
] as const;

export const qualificationTiers = ['Supervised', 'Qualified', 'Senior'] as const;
export type QualificationTier = (typeof qualificationTiers)[number];

export const tierDescriptions: Record<QualificationTier, string> = {
  Supervised: 'Flies this class only with a Qualified or Senior pilot present.',
  Qualified: 'Flies this class independently.',
  Senior: 'May supervise and train others on this class.',
};

/** Days before a due date when status turns yellow. */
export const CURRENCY_WARNING_DAYS = 30;

export type TrainingRecord = {
  id: string;
  personnel_id: string;
  course_name: string;
  training_category: string;
  aircraft_class: string | null;
  status: string;
  due_date: string | null;
  completed_on: string | null;
  completion_evidence: string | null;
  expires_on: string | null;
  validated_at: string | null;
  created_at: string;
};

export type Qualification = {
  id: string;
  personnel_id: string;
  aircraft_class: string;
  tier: string;
  max_wind_mph: number | string | null;
  notes: string | null;
  granted_at: string;
  revoked_at: string | null;
  revoke_reason: string | null;
};

export type CurrencyPerson = {
  role: string;
  part_107_certificate_number: string | null;
  part_107_expiration_date: string | null;
  training_expiration_date: string | null;
};

export type CurrencyLevel = 'green' | 'yellow' | 'red';
export type CurrencyStatus = { level: CurrencyLevel; issues: { level: Exclude<CurrencyLevel, 'green'>; message: string }[] };

function dateIssue(label: string, date: string | null, missingIsRed: boolean, daysUntil: (date: string) => number) {
  if (!date) return missingIsRed ? { level: 'red' as const, message: `${label}: not recorded` } : null;
  const days = daysUntil(date);
  if (Number.isNaN(days)) return { level: 'red' as const, message: `${label}: date is not valid` };
  if (days < 0) return { level: 'red' as const, message: `${label}: expired ${date}` };
  if (days <= CURRENCY_WARNING_DAYS) return { level: 'yellow' as const, message: `${label}: due ${date}` };
  return null;
}

/**
 * Red when something required has lapsed, yellow when something is due soon or waiting on someone, green otherwise.
 * Only the latest validated record of each course (per aircraft class) counts, so renewing a course clears an older expiry.
 */
export function currencyStatus(person: CurrencyPerson, records: TrainingRecord[], daysUntil: (date: string) => number = daysUntilLocalDate): CurrencyStatus {
  const issues: CurrencyStatus['issues'] = [];
  const add = (issue: CurrencyStatus['issues'][number] | null) => { if (issue) issues.push(issue); };
  const isPilot = person.role === 'Remote Pilot in Command';

  if (isPilot) {
    if (!person.part_107_certificate_number?.trim()) issues.push({ level: 'red', message: 'Part 107 certificate number: not recorded' });
    add(dateIssue('Part 107 recurrent training', person.part_107_expiration_date, true, daysUntil));
  }
  add(dateIssue('Training', person.training_expiration_date, false, daysUntil));

  const latestByCourse = new Map<string, TrainingRecord>();
  for (const record of records.filter((item) => item.status === 'Validated')) {
    // Same course on a different aircraft class is a separate requirement, not a renewal. Every Part 107 recurrent
    // completion renews the same requirement, whatever the course was called.
    const key = record.training_category === 'Part 107 recurrent'
      ? record.training_category
      : `${record.training_category}|${record.aircraft_class ?? ''}|${record.course_name.trim().toLowerCase()}`;
    const current = latestByCourse.get(key);
    if (!current || String(record.completed_on) > String(current.completed_on)) latestByCourse.set(key, record);
  }
  for (const record of latestByCourse.values()) {
    if (record.expires_on) add(dateIssue(record.course_name, record.expires_on, false, daysUntil));
  }
  for (const record of records) {
    if (record.status === 'Assigned') {
      if (record.due_date && daysUntil(record.due_date) < 0) issues.push({ level: 'red', message: `${record.course_name}: overdue since ${record.due_date}` });
      else issues.push({ level: 'yellow', message: `${record.course_name}: assigned${record.due_date ? `, due ${record.due_date}` : ''}` });
    } else if (record.status === 'Completed') {
      issues.push({ level: 'yellow', message: `${record.course_name}: waiting for validation` });
    }
  }

  const level: CurrencyLevel = issues.some((issue) => issue.level === 'red') ? 'red' : issues.length ? 'yellow' : 'green';
  return { level, issues };
}

/**
 * When Part 107 recurrent training completed on `completedOn` (YYYY-MM-DD) runs out: the last day of the 24th calendar
 * month after the month it was completed (14 CFR 107.65). Must match complete_training's default in the database.
 */
export function part107RecurrentExpiry(completedOn: string): string {
  const [year, month] = completedOn.split('-').map(Number);
  const end = new Date(Date.UTC(year, month - 1 + 25, 0));
  return end.toISOString().slice(0, 10);
}

export const currencyLabel: Record<CurrencyLevel, string> = { green: 'Current', yellow: 'Attention', red: 'Not current' };

/** The active qualification for an aircraft class, if any. */
export function activeQualification(qualifications: Qualification[], personnelId: string, aircraftClass: string | null) {
  if (!aircraftClass) return null;
  return qualifications.find((item) => item.personnel_id === personnelId && item.aircraft_class === aircraftClass && !item.revoked_at) || null;
}

/** The lowest of the aircraft's and the pilot's wind limits, or null when neither is set. */
export function effectiveWindLimit(aircraftLimit: number | string | null | undefined, pilotLimit: number | string | null | undefined) {
  const limits = [aircraftLimit, pilotLimit].map((value) => (value === null || value === undefined || value === '' ? NaN : Number(value))).filter((value) => Number.isFinite(value) && value > 0);
  return limits.length ? Math.min(...limits) : null;
}

export type CrewTrainingInput = { personnelId: string; name: string; jobRole: string; person: CurrencyPerson };

/**
 * Rows for the job packet's crew training table: name and job role, currency with its first issues, and active qualifications.
 * Status is as of when the packet is generated, which the packet says in its section note.
 */
export function crewTrainingRows(crew: CrewTrainingInput[], records: TrainingRecord[], qualifications: Qualification[], daysUntil: (date: string) => number = daysUntilLocalDate): string[][] {
  const seen = new Set<string>();
  return crew.filter((member) => (seen.has(member.personnelId) ? false : (seen.add(member.personnelId), true))).map((member) => {
    const status = currencyStatus(member.person, records.filter((record) => record.personnel_id === member.personnelId), daysUntil);
    const issues = status.issues.slice(0, 2).map((issue) => issue.message);
    const more = status.issues.length > 2 ? [`+${status.issues.length - 2} more`] : [];
    const held = qualifications
      .filter((item) => item.personnel_id === member.personnelId && !item.revoked_at)
      .map((item) => `${item.aircraft_class}: ${item.tier}${item.max_wind_mph ? ` (max wind ${Number(item.max_wind_mph)} mph)` : ''}`);
    return [
      `${member.name} (${member.jobRole})`,
      [currencyLabel[status.level], ...issues, ...more].join('; '),
      held.length ? held.join('; ') : 'None on file',
    ];
  });
}
