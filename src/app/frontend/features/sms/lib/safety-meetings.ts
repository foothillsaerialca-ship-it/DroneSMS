/**
 * File purpose: Safety meeting options, validation, and the regular-meeting schedule (when the next meeting is due).
 * Fallback/error behavior: Validation returns a user-facing message or null; the database re-checks every rule.
 * Known limitation: Only regular safety meetings count toward the schedule; job briefings and reviews do not.
 */
import { addDays } from './internal-audits.ts';

/** Must match the safety_meetings.meeting_type check constraint. */
export const meetingTypes = ['Regular safety meeting', 'Job safety briefing', 'Post-event review', 'Training session'] as const;

export const meetingIntervalOptions = [
  { days: 7, label: 'Weekly' },
  { days: 14, label: 'Every two weeks' },
  { days: 30, label: 'Monthly' },
  { days: 91, label: 'Quarterly' },
] as const;

export type SafetyMeeting = {
  id: string; held_on: string; meeting_type: string; topics: string; notes: string | null;
  led_by_personnel_id: string | null; job_id: string | null; recorded_by: string | null;
  voided_at: string | null; void_reason: string | null;
  safety_meeting_attendees?: { personnel_id: string }[];
  jobs?: { name: string } | null;
};

export type MeetingDraft = { heldOn: string; meetingType: string; topics: string; notes: string; ledBy: string; jobId: string; attendeeIds: string[] };

export function blankMeeting(today: string): MeetingDraft {
  return { heldOn: today, meetingType: meetingTypes[0], topics: '', notes: '', ledBy: '', jobId: '', attendeeIds: [] };
}

export function validateMeeting(draft: MeetingDraft, today: string): string | null {
  if (!draft.heldOn) return 'Choose the meeting date.';
  if (draft.heldOn > addDays(today, 1)) return 'The meeting date cannot be in the future.';
  if (!(meetingTypes as readonly string[]).includes(draft.meetingType)) return 'Choose the meeting type.';
  if (!draft.topics.trim()) return 'List the topics covered.';
  if (draft.topics.length > 2000) return 'Keep the topics under 2,000 characters.';
  if (draft.attendeeIds.length === 0) return 'Record who attended.';
  return null;
}

export type ScheduleState = 'Not scheduled' | 'None held' | 'Current' | 'Due soon' | 'Overdue';

/** When the next regular safety meeting is due, given the organization's interval. */
export function meetingSchedule(meetings: Pick<SafetyMeeting, 'held_on' | 'meeting_type' | 'voided_at'>[], intervalDays: number | null, today: string): { state: ScheduleState; lastHeld: string | null; nextDue: string | null } {
  const lastHeld = meetings
    .filter((meeting) => !meeting.voided_at && meeting.meeting_type === 'Regular safety meeting')
    .map((meeting) => meeting.held_on)
    .sort()
    .at(-1) ?? null;
  if (!intervalDays) return { state: 'Not scheduled', lastHeld, nextDue: null };
  if (!lastHeld) return { state: 'None held', lastHeld: null, nextDue: today };
  const nextDue = addDays(lastHeld, intervalDays);
  const state = nextDue < today ? 'Overdue' : nextDue <= addDays(today, 7) ? 'Due soon' : 'Current';
  return { state, lastHeld, nextDue };
}
