import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, auditCadence, formatAuditNumber, isAuditOpen, unresolvedNonconformities } from './internal-audits.ts';
import { blankMeeting, meetingSchedule, validateMeeting } from './safety-meetings.ts';
import { bulletinProblem, defaultBulletinTitle, hazardCategoryCounts, publishBulletinArgs, type BulletinDraft } from './safety-bulletins.ts';

const today = '2026-12-08';

test('the yearly audit is due a year after the last completed audit', () => {
  assert.deepEqual(auditCadence([], today), { state: 'Never done', lastCompleted: null, nextDue: null });
  assert.equal(auditCadence([{ status: 'Complete', completed_on: '2026-03-01' }], today).state, 'Current');
  assert.equal(auditCadence([{ status: 'Complete', completed_on: '2025-12-20' }], today).state, 'Due soon');
  const overdue = auditCadence([{ status: 'Complete', completed_on: '2025-11-01' }, { status: 'Cancelled', completed_on: null }], today);
  assert.equal(overdue.state, 'Overdue');
  assert.equal(overdue.nextDue, '2026-11-01');
  assert.equal(formatAuditNumber(7), 'IA-007');
  assert.equal(isAuditOpen('In Progress'), true);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('a nonconformity is resolved only by a corrective action that is not cancelled', () => {
  const findings = [
    { id: 'f1', audit_id: 'a', finding_type: 'Nonconformity', area: 'Training and qualifications', description: 'x', created_at: '' },
    { id: 'f2', audit_id: 'a', finding_type: 'Nonconformity', area: 'Emergency response', description: 'y', created_at: '' },
    { id: 'f3', audit_id: 'a', finding_type: 'Observation', area: 'Emergency response', description: 'z', created_at: '' },
  ];
  const open = unresolvedNonconformities(findings, [{ audit_finding_id: 'f1', status: 'Open' }, { audit_finding_id: 'f2', status: 'Cancelled' }]);
  assert.deepEqual(open.map((finding) => finding.id), ['f2']);
});

test('meeting validation and the regular meeting schedule', () => {
  const draft = { ...blankMeeting(today), topics: 'Wind limits', attendeeIds: ['p1'] };
  assert.equal(validateMeeting(draft, today), null);
  assert.equal(validateMeeting({ ...draft, attendeeIds: [] }, today), 'Record who attended.');
  assert.equal(validateMeeting({ ...draft, heldOn: '2026-12-20' }, today), 'The meeting date cannot be in the future.');
  const meetings = [
    { held_on: '2026-11-20', meeting_type: 'Regular safety meeting', voided_at: null },
    { held_on: '2026-12-01', meeting_type: 'Job safety briefing', voided_at: null },
    { held_on: '2026-12-02', meeting_type: 'Regular safety meeting', voided_at: '2026-12-03T00:00:00Z' },
  ];
  assert.equal(meetingSchedule(meetings, null, today).state, 'Not scheduled');
  assert.deepEqual(meetingSchedule(meetings, 30, today), { state: 'Current', lastHeld: '2026-11-20', nextDue: '2026-12-20' });
  assert.equal(meetingSchedule(meetings, 20, today).state, 'Due soon');
  assert.equal(meetingSchedule(meetings, 7, today).state, 'Overdue');
  assert.equal(meetingSchedule([], 30, today).state, 'None held');
});

test('publishing sends only the reviewed, included items and changed rewrites', () => {
  const draft: BulletinDraft = {
    period_start: '2026-10-01', period_end: '2026-12-31',
    totals: { flights: 1, flight_hours: 1, safety_events: 0, reports: 2, near_misses: 1, reports_closed: 2, actions_completed: 1 },
    lessons: [
      { report_id: 'r1', report_type: 'Near Miss', hazard_categories: ['Site or obstacles', 'Wildlife'], contributing_factors: [], lesson: 'Walk the site.', actions: [
        { action_id: 'a1', title: 'Brief Jane', action_type: 'Training', status: 'Open' },
        { action_id: 'a2', title: 'Add a site walk', action_type: 'Procedure or checklist change', status: 'Complete' },
      ] },
      { report_id: 'r2', report_type: 'Hazard', hazard_categories: ['Site or obstacles'], contributing_factors: [], lesson: 'Use a mat.', actions: [
        { action_id: 'a3', title: 'Buy mats', action_type: 'Equipment change', status: 'Open' },
      ] },
      { report_id: 'r3', report_type: 'Hazard', hazard_categories: [], contributing_factors: [], lesson: 'Same.', actions: [] },
    ],
    improvements: [{ action_id: 'c1', title: 'x', action_type: 'Training', source_type: 'Other' }],
  };
  const args = publishBulletinArgs('2026-10-01', ' Q4 ', '', draft, {
    excludedReports: ['r2'], excludedActions: ['c1', 'a1'], rewrites: { r1: 'Survey the site first.', r2: 'Ignored', r3: 'Same.' },
  });
  assert.equal(args.title_value, 'Q4');
  assert.equal(args.introduction_value, undefined);
  assert.deepEqual(args.lesson_overrides, { r1: 'Survey the site first.' });
  assert.deepEqual(args.included_report_ids, ['r1', 'r3']);
  // a1 was left out; a3 belongs to a lesson that was left out.
  assert.deepEqual(args.included_action_ids, ['a2']);
  assert.deepEqual(hazardCategoryCounts(draft.lessons)[0], { category: 'Site or obstacles', count: 2 });
  assert.equal(defaultBulletinTitle('Q4 2026'), 'Safety Bulletin — Q4 2026');
  const cleared = { excludedReports: [], excludedActions: [], rewrites: { r3: '  ' } };
  assert.equal(bulletinProblem(draft, cleared), 'Lesson 3 is empty. Rewrite it or leave it out.');
  assert.deepEqual(publishBulletinArgs('2026-10-01', 'Q4', '', draft, cleared).lesson_overrides, { r3: '' });
  assert.equal(bulletinProblem(draft, { ...cleared, excludedReports: ['r3'] }), null);
});
