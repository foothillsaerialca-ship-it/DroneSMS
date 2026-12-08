import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  type BidQualificationData,
  buildQualificationSections,
  certificatesToAppend,
  normalizeQualificationSections,
  qualificationSections,
  qualificationWarnings,
} from './bid-qualifications.ts';

const migration = readFileSync(new URL('../../../../../../supabase/migrations/20261213010000_bid_qualifications.sql', import.meta.url), 'utf8');

const policy = {
  id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: '2000000', aggregate_limit: '2000000',
  effective_on: '2026-01-01', expires_on: '2027-06-01', notes: null, archived_at: null, certificate_path: 'org/pol1/coi.pdf', certificate_file_name: 'coi.pdf', certificate_mime_type: 'application/pdf',
};
const record = { personnel_id: 'p1', aircraft_class: null, due_date: null, completion_evidence: 'card', validated_at: '2026-06-02', created_at: '2026-06-01' };

function data(overrides: Partial<BidQualificationData> = {}): BidQualificationData {
  return {
    today: '2026-12-08',
    clientName: 'County Public Works',
    crew: [
      { personnelId: 'p1', name: 'Pat Pilot', proposedRole: 'RPIC', person: { role: 'Remote Pilot in Command', part_107_certificate_number: '4012345', part_107_expiration_date: '2028-06-30', training_expiration_date: null } },
      { personnelId: 'p2', name: 'Val Observer', proposedRole: 'Visual Observer', person: { role: 'Visual Observer', part_107_certificate_number: null, part_107_expiration_date: null, training_expiration_date: null } },
    ],
    records: [
      { ...record, id: 'r1', course_name: 'FAA ALC-677', training_category: 'Part 107 recurrent', status: 'Validated', completed_on: '2026-06-01', expires_on: '2028-06-30' },
      { ...record, id: 'r0', course_name: 'FAA ALC-677', training_category: 'Part 107 recurrent', status: 'Validated', completed_on: '2024-06-01', expires_on: '2026-06-30' },
    ],
    qualifications: [{ id: 'q1', personnel_id: 'p1', aircraft_class: 'Heavy multirotor', tier: 'Qualified', max_wind_mph: '20', notes: null, granted_at: '2026-06-01', revoked_at: null, revoke_reason: null }],
    aircraft: [{ id: 'd1', name: 'Agras 1', make: 'DJI', model: 'T50', serial_number: 'SN-1', faa_registration_number: 'FA3XYZ', maintenance_due_date: null }],
    maintenance: [],
    policies: [policy],
    insureds: [{ id: 'i1', policy_id: 'pol1', client_name: 'County Public Works', endorsement_reference: 'CG 20 26', removed_at: null }],
    authorizations: [
      { id: 'a1', register_number: 1, authorization_type: 'Part 107 waiver', reference_number: '107W-1', title: 'Operations over people', issued_by: 'FAA', waived_regulations: null, conditions: null, effective_on: '2026-01-01', expires_on: '2028-01-01', revoked_at: null, revoke_reason: null, pilotIds: ['p1'], aircraftIds: [] },
      { id: 'a2', register_number: 2, authorization_type: 'COA', reference_number: 'COA-2', title: 'Other pilots only', issued_by: 'FAA', waived_regulations: null, conditions: null, effective_on: '2026-01-01', expires_on: null, revoked_at: null, revoke_reason: null, pilotIds: ['p9'], aircraftIds: [] },
      { id: 'a3', register_number: 3, authorization_type: 'COA', reference_number: 'COA-3', title: 'Expired', issued_by: 'FAA', waived_regulations: null, conditions: null, effective_on: '2025-01-01', expires_on: '2026-01-01', revoked_at: null, revoke_reason: null, pilotIds: [], aircraftIds: [] },
    ],
    safetyRecord: null,
    ...overrides,
  };
}

test('section keys match the database check', () => {
  for (const section of qualificationSections) assert.match(migration, new RegExp(`'${section.key}'`));
  assert.deepEqual(normalizeQualificationSections(['safety_record', 'bogus', 'insurance', 'insurance']), ['insurance', 'safety_record']);
  assert.deepEqual(normalizeQualificationSections(null), []);
});

test('a ready proposal has no warnings except the safety record when it is not loaded', () => {
  const ready = data();
  for (const section of qualificationSections) {
    const warnings = qualificationWarnings(section.key, ready);
    if (section.key === 'safety_record') assert.deepEqual(warnings, ['The safety record could not be loaded.']);
    else assert.deepEqual(warnings, [], section.key);
  }
});

test('warnings name what is missing, expired, or due', () => {
  const gaps = data({
    clientName: 'State DOT',
    crew: [{ personnelId: 'p1', name: 'Pat Pilot', proposedRole: 'RPIC', person: { role: 'Remote Pilot in Command', part_107_certificate_number: '', part_107_expiration_date: '2026-11-30', training_expiration_date: null } }],
    qualifications: [],
    aircraft: [{ id: 'd1', name: 'Agras 1', make: 'DJI', model: 'T50', serial_number: null, faa_registration_number: null, maintenance_due_date: '2026-12-01' }],
    policies: [{ ...policy, certificate_path: null, certificate_file_name: null, certificate_mime_type: null, expires_on: '2026-12-20' }],
    authorizations: [],
  });
  assert.deepEqual(qualificationWarnings('pilot_certificates', gaps), [
    'Pat Pilot: Part 107 certificate number not recorded.',
    'Pat Pilot: recurrent training expired 2026-11-30.',
  ]);
  assert.ok(qualificationWarnings('training_qualifications', gaps).includes('Pat Pilot: no aircraft-class qualifications on file.'));
  assert.deepEqual(qualificationWarnings('aircraft', gaps), [
    'Agras 1: FAA registration number not recorded.',
    'Agras 1: maintenance overdue (Inspection due 2026-12-01).',
  ]);
  assert.deepEqual(qualificationWarnings('insurance', gaps), [
    'Aviation liability (AV-9): no certificate uploaded.',
    'Aviation liability (AV-9) expires 2026-12-20.',
    'State DOT is not named as additional insured; the proposal says an endorsement is available on award.',
  ]);
  assert.deepEqual(qualificationWarnings('authorizations', gaps), ['No current waiver or authorization covers the proposed crew and aircraft.']);
  const [noAuthorizations] = buildQualificationSections(['authorizations'], gaps);
  const noAuthorizationsText = noAuthorizations.blocks[0].kind === 'paragraph' ? noAuthorizations.blocks[0].text : '';
  assert.match(noAuthorizationsText, /No current waiver or authorization covering the proposed crew and aircraft is on record/);
  assert.doesNotMatch(noAuthorizationsText, /not required|are required/, 'an empty register does not mean none are required');
  assert.deepEqual(qualificationWarnings('pilot_certificates', data({ crew: [] })), ['No crew is selected on this proposal.']);
  assert.deepEqual(qualificationWarnings('insurance', data({ policies: [{ ...policy, expires_on: '2026-12-01' }] })), ['No insurance policy is in force today.']);
});

test('sections print the proposed crew, aircraft, coverage, and covering authorizations', () => {
  const sections = buildQualificationSections(['authorizations', 'pilot_certificates', 'insurance', 'training_qualifications', 'aircraft', 'safety_program'], data());
  assert.deepEqual(sections.map((section) => section.title), [
    'PILOT CERTIFICATES & CURRENCY', 'TRAINING & QUALIFICATIONS', 'AIRCRAFT REGISTRATION & MAINTENANCE', 'INSURANCE', 'WAIVERS & AUTHORIZATIONS', 'SAFETY PROGRAM SUMMARY',
  ]);
  const [pilots, training, aircraft, insurance, authorizations] = sections;
  assert.deepEqual(pilots.blocks[0], { kind: 'table', widths: [150, 110, 112, 115], rows: [
    ['Crew Member', 'Part 107 Certificate', 'Recurrent Training Due', 'Status'],
    ['Pat Pilot (RPIC)', '4012345', '2028-06-30', 'Current'],
    ['Val Observer (Visual Observer)', 'Not required for this role', 'Not required for this role', 'Not applicable'],
  ] });
  const trainingRows = training.blocks[0].kind === 'table' ? training.blocks[0].rows : [];
  assert.equal(trainingRows[1][1], 'FAA ALC-677, completed 2026-06-01, valid to 2028-06-30', 'only the latest completion of a course is listed');
  assert.equal(trainingRows[1][2], 'Heavy multirotor: Qualified (max wind 20 mph)');
  assert.deepEqual(aircraft.blocks[0].kind === 'table' ? aircraft.blocks[0].rows[1] : [], ['Agras 1 (DJI T50)', 'SN-1', 'FA3XYZ', 'Inspected before each operation']);
  assert.deepEqual(insurance.blocks.slice(1), [
    { kind: 'paragraph', text: 'County Public Works is named as additional insured (CG 20 26). Certificates of insurance follow this section.' },
  ]);
  const authorizationRows = authorizations.blocks[0].kind === 'table' ? authorizations.blocks[0].rows : [];
  assert.deepEqual(authorizationRows.slice(1).map((row) => row[0]), ['Part 107 waiver\n107W-1'], 'authorizations for other pilots and expired ones are left out');
  assert.equal(authorizationRows[1][3], 'Pat Pilot\nAny aircraft');
});

test('without a named client the endorsement line is left out, and only certificates of policies in force are appended', () => {
  const noClient = buildQualificationSections(['insurance'], data({ clientName: null }))[0];
  assert.equal(noClient.blocks.filter((block) => block.kind === 'paragraph' && block.text.includes('additional insured')).length, 0);
  const expired = { ...policy, id: 'pol0', expires_on: '2026-06-01' };
  assert.deepEqual(certificatesToAppend(['insurance'], data({ policies: [expired, policy] })).map((item) => item.id), ['pol1']);
  assert.deepEqual(certificatesToAppend(['pilot_certificates'], data()), []);
});

test('the safety record prints totals and objective results', () => {
  const summary = {
    overall: { key: 'overall', label: 'All operations', flights: 40, flightHours: 25.5, anomalies: 1, safetyEvents: 1, nearMisses: 3, eventsPer100: 3.92, nearMissesPer100: 11.76, anomaliesPer100: 3.92, reports: 5, exact: { eventsPer100: 3.92, nearMissesPer100: 11.76, anomaliesPer100: 3.92 } },
    byAircraft: [], byServiceType: [],
    correctiveActions: { due_in_period: 4, completed_on_time: 3, overdue_now: 0, onTimePercent: 75, onTimeExact: 75 },
  };
  const section = buildQualificationSections(['safety_record'], data({ safetyRecord: {
    periodLabel: 'Last 12 months (2025-12-09 to 2026-12-08)', summary,
    objectives: [{ title: 'Keep events low', indicator: 'Safety events per 100 flight hours', comparison: 'At most', target: '5', periodLabel: '2026 to date', value: 3.92, status: 'Met' }],
  } }))[0];
  assert.deepEqual(section.blocks[0], { kind: 'keyValue', rows: [
    ['Flights', '40'], ['Flight hours', '25.5'], ['Safety events', '1 (3.92 per 100 flight hours)'], ['Near misses reported', '3 (11.76 per 100 flight hours)'],
    ['Safety reports submitted', '5'], ['Corrective actions completed on time', '75% (3 of 4)'],
  ] });
  assert.deepEqual(section.blocks[1].kind === 'table' ? section.blocks[1].rows[1] : [], ['Keep events low', 'At most 5\nSafety events per 100 flight hours', '3.92\n2026 to date', 'Met']);
  assert.deepEqual(qualificationWarnings('safety_record', data({ safetyRecord: { periodLabel: 'x', summary: { ...summary, overall: { ...summary.overall, flights: 0 } }, objectives: [] } })),
    ['No flights are logged in the last 12 months; the record will show zeros.']);
});
