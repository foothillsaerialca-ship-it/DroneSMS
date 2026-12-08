/**
 * File purpose: Bid qualifications. The sections a proposal can include for clients and agencies that ask for
 * qualifications with a bid, what each section prints, and the warnings shown on the proposal page when the data
 * behind a section is missing, expired, or due.
 * Fallback/error behavior: Pure functions over already-loaded rows; missing data becomes "Not recorded" in the PDF and
 * a warning on the proposal page, never an error.
 * Known limitation: Section keys must match proposals_qualification_sections_check in
 * 20261213010000_bid_qualifications.sql; a parity test guards this. Kept free of app imports so Node tests can load it.
 */
import {
  type AdditionalInsured,
  type Authorization,
  authorizationBlocks,
  authorizationState,
  formatMoney,
  type InsurancePolicy,
  type MaintenanceIntervalStatus,
  maintenanceDue,
  maintenanceLabel,
  policyState,
  worstMaintenance,
} from '../../compliance/lib/authorizations.ts';
import {
  type CurrencyPerson,
  currencyLabel,
  currencyStatus,
  type Qualification,
  type TrainingRecord,
} from '../../personnel/lib/training.ts';
import { formatIndicatorValue, type ObjectiveStatus, type PerformanceSummary } from '../../sms/lib/safety-performance.ts';

export const qualificationSections = [
  { key: 'pilot_certificates', label: 'Pilot certificates & currency', description: 'Part 107 certificate numbers, recurrent-training due dates, and current status for the proposed crew.' },
  { key: 'training_qualifications', label: 'Training & qualifications', description: 'Validated training and the aircraft classes each crew member is qualified on, with wind limits.' },
  { key: 'aircraft', label: 'Aircraft registration & maintenance', description: 'Serial and FAA registration numbers and maintenance status for the proposed aircraft.' },
  { key: 'insurance', label: 'Insurance', description: 'Policies in force, limits, and additional-insured status, followed by the uploaded certificates of insurance.' },
  { key: 'authorizations', label: 'Waivers & authorizations', description: 'Current waivers, COAs, and authorizations that cover the proposed crew and aircraft.' },
  { key: 'safety_program', label: 'Safety program summary', description: 'How the Safety Management System works: hazard analysis, independent review, reporting, corrective actions, and audits.' },
  { key: 'safety_record', label: 'Safety record', description: 'Flights, flight hours, safety events, and near misses over the last 12 months, and results against safety objectives.' },
] as const;

export type QualificationSectionKey = (typeof qualificationSections)[number]['key'];

export function isQualificationSectionKey(value: unknown): value is QualificationSectionKey {
  return qualificationSections.some((section) => section.key === value);
}

/** The stored selection, cleaned of unknown keys and put in the order the PDF prints them. */
export function normalizeQualificationSections(value: unknown): QualificationSectionKey[] {
  const chosen = new Set(Array.isArray(value) ? value.filter(isQualificationSectionKey) : []);
  return qualificationSections.map((section) => section.key).filter((key) => chosen.has(key));
}

export type BidCrewMember = { personnelId: string; name: string; proposedRole: string; person: CurrencyPerson };
export type BidAircraft = {
  id: string; name: string; make: string | null; model: string | null; serial_number: string | null;
  faa_registration_number: string | null; maintenance_due_date: string | null;
};
export type BidAuthorization = Authorization & { pilotIds: string[]; aircraftIds: string[] };
export type BidObjectiveResult = { title: string; indicator: string; comparison: string; target: number | string; periodLabel: string; value: number | null; status: ObjectiveStatus };
export type BidSafetyRecord = { periodLabel: string; summary: PerformanceSummary; objectives: BidObjectiveResult[] };

export type BidQualificationData = {
  /** YYYY-MM-DD, local. Currency, policies, and authorizations are judged on this date. */
  today: string;
  clientName: string | null;
  crew: BidCrewMember[];
  records: TrainingRecord[];
  qualifications: Qualification[];
  aircraft: BidAircraft[];
  maintenance: MaintenanceIntervalStatus[];
  policies: InsurancePolicy[];
  insureds: AdditionalInsured[];
  authorizations: BidAuthorization[];
  /** Null when the safety record was not loaded (the section is not chosen) or could not be read. */
  safetyRecord: BidSafetyRecord | null;
};

export type QualificationBlock =
  | { kind: 'table'; rows: string[][]; widths: number[] }
  | { kind: 'keyValue'; rows: Array<[string, string]> }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] };
export type QualificationPdfSection = { title: string; subtitle?: string; blocks: QualificationBlock[] };

const PILOT_ROLE = 'Remote Pilot in Command';

function daysFrom(today: string) {
  return (date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

function isPilot(member: BidCrewMember) {
  return member.person.role === PILOT_ROLE || member.proposedRole === 'RPIC';
}

function crewLabel(member: BidCrewMember) {
  return `${member.name} (${member.proposedRole})`;
}

function aircraftLabel(aircraft: BidAircraft) {
  const model = [aircraft.make, aircraft.model].filter((part) => part && part.trim()).join(' ');
  return model ? `${aircraft.name} (${model})` : aircraft.name;
}

/** Policies in force today, and whether the client is named as additional insured on one of them. */
export function currentInsurance(data: Pick<BidQualificationData, 'policies' | 'insureds' | 'clientName' | 'today'>) {
  const active = data.policies.filter((policy) => !policy.archived_at && policy.effective_on <= data.today && policy.expires_on >= data.today);
  const client = (data.clientName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const endorsements = client
    ? data.insureds.filter((entry) => !entry.removed_at && entry.client_name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === client
      && active.some((policy) => policy.id === entry.policy_id))
    : [];
  return { active, endorsements };
}

/** Current authorizations whose pilot and aircraft lists, when they have them, include someone or something proposed. */
export function coveringAuthorizations(data: Pick<BidQualificationData, 'authorizations' | 'crew' | 'aircraft' | 'today'>) {
  const crewIds = new Set(data.crew.map((member) => member.personnelId));
  const aircraftIds = new Set(data.aircraft.map((item) => item.id));
  return data.authorizations.filter((item) => {
    if (authorizationBlocks(authorizationState(item, data.today))) return false;
    const pilotsOk = !item.pilotIds.length || item.pilotIds.some((id) => crewIds.has(id));
    const aircraftOk = !item.aircraftIds.length || item.aircraftIds.some((id) => aircraftIds.has(id));
    return pilotsOk && aircraftOk;
  });
}

function maintenanceFor(aircraft: BidAircraft, data: Pick<BidQualificationData, 'maintenance' | 'today'>) {
  const intervals = data.maintenance.filter((status) => status.equipment_id === aircraft.id);
  let level = worstMaintenance(intervals);
  const notes = intervals.flatMap((status) => {
    const due = maintenanceDue(status);
    return due.level === 'ok' ? [] : [`${status.task_name}: ${due.details.join(', ')}`];
  });
  if (aircraft.maintenance_due_date && aircraft.maintenance_due_date < data.today) {
    level = 'overdue';
    notes.unshift(`Inspection due ${aircraft.maintenance_due_date}`);
  }
  return { level, notes, tracked: intervals.length > 0 || Boolean(aircraft.maintenance_due_date) };
}

/** What would be missing, expired, or due in a section, for the proposal page. Empty when the section is ready. */
export function qualificationWarnings(key: QualificationSectionKey, data: BidQualificationData): string[] {
  const days = daysFrom(data.today);
  switch (key) {
    case 'pilot_certificates': {
      if (!data.crew.length) return ['No crew is selected on this proposal.'];
      return data.crew.filter(isPilot).flatMap((member) => {
        const warnings: string[] = [];
        if (!member.person.part_107_certificate_number?.trim()) warnings.push(`${member.name}: Part 107 certificate number not recorded.`);
        const due = member.person.part_107_expiration_date;
        if (!due) warnings.push(`${member.name}: recurrent-training due date not recorded.`);
        else if (days(due) < 0) warnings.push(`${member.name}: recurrent training expired ${due}.`);
        else if (days(due) <= 30) warnings.push(`${member.name}: recurrent training due ${due}.`);
        return warnings;
      });
    }
    case 'training_qualifications': {
      if (!data.crew.length) return ['No crew is selected on this proposal.'];
      return data.crew.flatMap((member) => {
        const status = currencyStatus(member.person, data.records.filter((record) => record.personnel_id === member.personnelId), days);
        const warnings = status.issues.filter((issue) => issue.level === 'red').map((issue) => `${member.name}: ${issue.message}.`);
        const held = data.qualifications.some((item) => item.personnel_id === member.personnelId && !item.revoked_at);
        if (isPilot(member) && !held) warnings.push(`${member.name}: no aircraft-class qualifications on file.`);
        return warnings;
      });
    }
    case 'aircraft': {
      if (!data.aircraft.length) return ['No aircraft is selected on this proposal.'];
      return data.aircraft.flatMap((aircraft) => {
        const warnings: string[] = [];
        if (!aircraft.faa_registration_number?.trim()) warnings.push(`${aircraft.name}: FAA registration number not recorded.`);
        const maintenance = maintenanceFor(aircraft, data);
        if (maintenance.level === 'overdue') warnings.push(`${aircraft.name}: maintenance overdue (${maintenance.notes.join('; ')}).`);
        return warnings;
      });
    }
    case 'insurance': {
      const { active, endorsements } = currentInsurance(data);
      if (!active.length) return ['No insurance policy is in force today.'];
      const warnings = active.flatMap((policy) => {
        const items: string[] = [];
        if (!policy.certificate_path) items.push(`${policy.coverage_type} (${policy.policy_number}): no certificate uploaded.`);
        if (policyState(policy, data.today) === 'Expiring') items.push(`${policy.coverage_type} (${policy.policy_number}) expires ${policy.expires_on}.`);
        return items;
      });
      if (data.clientName?.trim() && !endorsements.length) warnings.push(`${data.clientName.trim()} is not named as additional insured; the proposal says an endorsement is available on award.`);
      return warnings;
    }
    case 'authorizations': {
      const covering = coveringAuthorizations(data);
      if (!covering.length) return ['No current waiver or authorization covers the proposed crew and aircraft.'];
      return covering.filter((item) => authorizationState(item, data.today) === 'Expiring').map((item) => `${item.reference_number} expires ${item.expires_on}.`);
    }
    case 'safety_program':
      return [];
    case 'safety_record': {
      if (!data.safetyRecord) return ['The safety record could not be loaded.'];
      return data.safetyRecord.summary.overall.flights ? [] : ['No flights are logged in the last 12 months; the record will show zeros.'];
    }
  }
}

function pilotCertificateSection(data: BidQualificationData): QualificationPdfSection {
  const days = daysFrom(data.today);
  const rows = data.crew.map((member) => {
    if (!isPilot(member)) return [crewLabel(member), 'Not required for this role', 'Not required for this role', 'Not applicable'];
    const due = member.person.part_107_expiration_date;
    const status = !member.person.part_107_certificate_number?.trim() || !due ? 'Not recorded'
      : days(due) < 0 ? `Expired ${due}` : days(due) <= 30 ? 'Due within 30 days' : 'Current';
    return [crewLabel(member), member.person.part_107_certificate_number?.trim() || 'Not recorded', due || 'Not recorded', status];
  });
  return {
    title: 'PILOT CERTIFICATES & CURRENCY',
    subtitle: `FAA Part 107 remote pilot certificates and recurrent training (14 CFR 107.65) as of ${data.today}.`,
    blocks: rows.length
      ? [{ kind: 'table', rows: [['Crew Member', 'Part 107 Certificate', 'Recurrent Training Due', 'Status'], ...rows], widths: [150, 110, 112, 115] }]
      : [{ kind: 'paragraph', text: 'Crew will be assigned before the work begins; certificates are verified at that time.' }],
  };
}

function trainingSection(data: BidQualificationData): QualificationPdfSection {
  const days = daysFrom(data.today);
  const rows = data.crew.map((member) => {
    const records = data.records.filter((record) => record.personnel_id === member.personnelId);
    const status = currencyStatus(member.person, records, days);
    const latest = new Map<string, TrainingRecord>();
    for (const record of records.filter((item) => item.status === 'Validated')) {
      const key = `${record.training_category}|${record.aircraft_class ?? ''}|${record.course_name.trim().toLowerCase()}`;
      const current = latest.get(key);
      if (!current || String(record.completed_on) > String(current.completed_on)) latest.set(key, record);
    }
    const training = [...latest.values()]
      .sort((a, b) => a.course_name.localeCompare(b.course_name))
      .map((record) => `${record.course_name}${record.completed_on ? `, completed ${record.completed_on}` : ''}${record.expires_on ? `, valid to ${record.expires_on}` : ''}`);
    const held = data.qualifications
      .filter((item) => item.personnel_id === member.personnelId && !item.revoked_at)
      .map((item) => `${item.aircraft_class}: ${item.tier}${item.max_wind_mph ? ` (max wind ${Number(item.max_wind_mph)} mph)` : ''}`);
    return [`${crewLabel(member)}\n${currencyLabel[status.level]}`, training.length ? training.join('\n') : 'No validated training on file', held.length ? held.join('\n') : 'None on file'];
  });
  return {
    title: 'TRAINING & QUALIFICATIONS',
    subtitle: 'Training validated by the Safety Manager, and aircraft-class qualifications granted by someone other than the pilot.',
    blocks: rows.length
      ? [{ kind: 'table', rows: [['Crew Member', 'Validated Training', 'Aircraft-Class Qualifications'], ...rows], widths: [140, 197, 150] }]
      : [{ kind: 'paragraph', text: 'Crew will be assigned before the work begins; training and qualifications are verified at that time.' }],
  };
}

function aircraftSection(data: BidQualificationData): QualificationPdfSection {
  const rows = data.aircraft.map((aircraft) => {
    const maintenance = maintenanceFor(aircraft, data);
    const status = maintenance.tracked ? [maintenanceLabel[maintenance.level], ...maintenance.notes].join('\n') : 'Inspected before each operation';
    return [aircraftLabel(aircraft), aircraft.serial_number?.trim() || 'Not recorded', aircraft.faa_registration_number?.trim() || 'Not recorded', status];
  });
  return {
    title: 'AIRCRAFT REGISTRATION & MAINTENANCE',
    subtitle: `Registration under 14 CFR Part 48 and maintenance status as of ${data.today}. Every aircraft also passes a preflight inspection before each operation.`,
    blocks: rows.length
      ? [{ kind: 'table', rows: [['Aircraft', 'Serial Number', 'FAA Registration', 'Maintenance'], ...rows], widths: [150, 100, 105, 132] }]
      : [{ kind: 'paragraph', text: 'Aircraft will be assigned before the work begins; registration and maintenance are verified at that time.' }],
  };
}

function insuranceSection(data: BidQualificationData): QualificationPdfSection {
  const { active, endorsements } = currentInsurance(data);
  const blocks: QualificationBlock[] = [];
  if (active.length) {
    blocks.push({
      kind: 'table',
      rows: [['Coverage', 'Carrier / Policy', 'Limits', 'Policy Period'], ...active.map((policy) => [
        policy.coverage_type,
        `${policy.carrier}\n${policy.policy_number}`,
        `${formatMoney(policy.per_occurrence_limit)} per occurrence\n${formatMoney(policy.aggregate_limit)} aggregate`,
        `${policy.effective_on} to ${policy.expires_on}`,
      ])],
      widths: [110, 130, 137, 110],
    });
  } else {
    blocks.push({ kind: 'paragraph', text: 'Current certificates of insurance are provided on request.' });
  }
  const client = data.clientName?.trim();
  // One paragraph, so the certificate note never ends up alone on the next page.
  const notes: string[] = [];
  if (client && endorsements.length) {
    notes.push(`${client} is named as additional insured${endorsements.some((entry) => entry.endorsement_reference) ? ` (${endorsements.map((entry) => entry.endorsement_reference).filter(Boolean).join(', ')})` : ''}.`);
  } else if (client && active.length) {
    notes.push(`An additional-insured endorsement naming ${client} can be provided on award.`);
  }
  if (active.some((policy) => policy.certificate_path)) notes.push('Certificates of insurance follow this section.');
  if (notes.length) blocks.push({ kind: 'paragraph', text: notes.join(' ') });
  return { title: 'INSURANCE', subtitle: `Policies in force on ${data.today}.`, blocks };
}

function authorizationSection(data: BidQualificationData): QualificationPdfSection {
  const covering = coveringAuthorizations(data);
  const crewName = new Map(data.crew.map((member) => [member.personnelId, member.name]));
  const aircraftName = new Map(data.aircraft.map((item) => [item.id, item.name]));
  const rows = covering.map((item) => {
    const pilots = item.pilotIds.length ? item.pilotIds.flatMap((id) => (crewName.has(id) ? [crewName.get(id) as string] : [])).join(', ') : 'Any pilot';
    const aircraft = item.aircraftIds.length ? item.aircraftIds.flatMap((id) => (aircraftName.has(id) ? [aircraftName.get(id) as string] : [])).join(', ') : 'Any aircraft';
    return [`${item.authorization_type}\n${item.reference_number}`, item.title, `${item.effective_on} to ${item.expires_on || 'no expiry'}`, `${pilots}\n${aircraft}`];
  });
  return {
    title: 'WAIVERS & AUTHORIZATIONS',
    subtitle: 'Current authorizations covering the proposed crew and aircraft. Site-specific airspace authorizations are obtained before flight.',
    blocks: rows.length
      ? [{ kind: 'table', rows: [['Type / Number', 'Title', 'Valid', 'Covers'], ...rows], widths: [115, 140, 100, 132] }]
      : [{ kind: 'paragraph', text: 'No current waiver or authorization covering the proposed crew and aircraft is on record. Any waiver or airspace authorization the work requires is obtained before flight.' }],
  };
}

function safetyProgramSection(): QualificationPdfSection {
  return {
    title: 'SAFETY PROGRAM SUMMARY',
    subtitle: 'Operations are run under a documented Safety Management System.',
    blocks: [{
      kind: 'bullets',
      items: [
        'Every operation has a job hazard analysis, reviewed by a Safety Manager other than the pilot and accepted by the Remote Pilot in Command.',
        'Work cannot start until Ready to Operate confirms the hazard analysis, preflight inspection, crew briefing, fitness for duty, pilot currency, and any required authorization.',
        'Any crew member can report a hazard or near miss, anonymously if they choose; reports are investigated and the reporter is told the outcome.',
        'Safety events are recorded with a post-incident checklist and assessed against FAA accident reporting criteria (14 CFR 107.9).',
        'Corrective actions are assigned an owner and due date, and verified as effective before they are closed.',
        'Training is validated by the Safety Manager, and pilots are qualified per aircraft class.',
        'Safety objectives are measured against flight hours, and internal audits and safety meetings are held on a schedule.',
      ],
    }],
  };
}

function safetyRecordSection(data: BidQualificationData): QualificationPdfSection {
  const record = data.safetyRecord;
  if (!record) return { title: 'SAFETY RECORD', blocks: [{ kind: 'paragraph', text: 'The safety record is available on request.' }] };
  const overall = record.summary.overall;
  const rate = (value: number | null) => (value === null ? 'No flight hours' : String(value));
  const ca = record.summary.correctiveActions;
  const blocks: QualificationBlock[] = [{
    kind: 'keyValue',
    rows: [
      ['Flights', String(overall.flights)],
      ['Flight hours', overall.flightHours.toFixed(1)],
      ['Safety events', `${overall.safetyEvents} (${rate(overall.eventsPer100)} per 100 flight hours)`],
      ['Near misses reported', `${overall.nearMisses} (${rate(overall.nearMissesPer100)} per 100 flight hours)`],
      ['Safety reports submitted', String(overall.reports)],
      ['Corrective actions completed on time', ca.onTimePercent === null ? 'None due' : `${ca.onTimePercent}% (${ca.completed_on_time} of ${ca.due_in_period})`],
    ],
  }];
  if (record.objectives.length) {
    blocks.push({
      kind: 'table',
      rows: [['Safety Objective', 'Target', 'Result', 'Status'], ...record.objectives.map((objective) => [
        objective.title,
        `${objective.comparison} ${formatIndicatorValue(objective.indicator, Number(objective.target))}\n${objective.indicator}`,
        `${formatIndicatorValue(objective.indicator, objective.value)}\n${objective.periodLabel}`,
        objective.status,
      ])],
      widths: [150, 140, 112, 85],
    });
  }
  return { title: 'SAFETY RECORD', subtitle: `${record.periodLabel}. Near misses are counted to show reporting, not as incidents.`, blocks };
}

/** The PDF sections for the chosen keys, in print order. */
export function buildQualificationSections(keys: QualificationSectionKey[], data: BidQualificationData): QualificationPdfSection[] {
  return normalizeQualificationSections(keys).map((key) => {
    switch (key) {
      case 'pilot_certificates': return pilotCertificateSection(data);
      case 'training_qualifications': return trainingSection(data);
      case 'aircraft': return aircraftSection(data);
      case 'insurance': return insuranceSection(data);
      case 'authorizations': return authorizationSection(data);
      case 'safety_program': return safetyProgramSection();
      case 'safety_record': return safetyRecordSection(data);
    }
  });
}

/** Certificates to append after the qualification sections, when insurance is chosen: those of policies in force. */
export function certificatesToAppend(keys: QualificationSectionKey[], data: BidQualificationData): InsurancePolicy[] {
  if (!keys.includes('insurance')) return [];
  return currentInsurance(data).active.filter((policy) => policy.certificate_path);
}
