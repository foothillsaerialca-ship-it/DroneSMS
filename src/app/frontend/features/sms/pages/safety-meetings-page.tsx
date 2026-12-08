/**
 * File purpose: Safety meeting records: the regular meeting schedule, a form to record a meeting with its attendees,
 * and the meeting log with voiding for records entered in error.
 * Fallback/error behavior: Load and save failures are shown inline; the form keeps its values when saving fails.
 * Known limitation: Who may record, void, or schedule meetings is enforced by the database.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { formatIsoDate } from '../../../lib/date-utils';
import { getCurrentOrganizationId } from '../../../lib/organization';
import { useAuth } from '../../auth/components/use-auth';
import { localToday } from '../../compliance/lib/authorizations';
import {
  blankMeeting,
  type MeetingDraft,
  meetingIntervalOptions,
  meetingSchedule,
  meetingTypes,
  type SafetyMeeting,
  validateMeeting,
} from '../lib/safety-meetings';

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6';
type Person = { id: string; full_name: string; status: string | null };
type JobOption = { id: string; name: string };

const scheduleText = {
  'Not scheduled': 'No regular safety meeting schedule is set.',
  'None held': 'No regular safety meeting has been recorded yet.',
  Current: 'Regular safety meetings are up to date.',
  'Due soon': 'The next regular safety meeting is due soon.',
  Overdue: 'The regular safety meeting is overdue.',
} as const;

export function SafetyMeetingsPage() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const today = localToday();
  const [meetings, setMeetings] = useState<SafetyMeeting[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [intervalDays, setIntervalDays] = useState<number | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [draft, setDraft] = useState<MeetingDraft | null>(null);
  const [voidingId, setVoidingId] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [showVoided, setShowVoided] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const organizationId = userId ? await getCurrentOrganizationId(userId).catch(() => null) : null;
    if (!organizationId) return setError('Organization setup is required.');
    const [meetingResult, peopleResult, jobResult, organizationResult, managerResult] = await Promise.all([
      supabase.from('safety_meetings').select('id,held_on,meeting_type,topics,notes,led_by_personnel_id,job_id,recorded_by,voided_at,void_reason,safety_meeting_attendees(personnel_id),jobs(name)').order('held_on', { ascending: false }),
      // Everyone, so former members keep their names in past meetings; only active people can be chosen.
      supabase.from('personnel').select('id,full_name,status').order('full_name'),
      supabase.from('jobs').select('id,name').order('planned_date', { ascending: false }).limit(50),
      supabase.from('organizations').select('safety_meeting_interval_days').eq('id', organizationId).maybeSingle(),
      supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId }),
    ]);
    const loadError = meetingResult.error || peopleResult.error || jobResult.error || organizationResult.error;
    if (loadError) return setError(loadError.message);
    setMeetings((meetingResult.data || []) as unknown as SafetyMeeting[]);
    setPeople((peopleResult.data || []) as Person[]);
    setJobs((jobResult.data || []) as JobOption[]);
    setIntervalDays((organizationResult.data as { safety_meeting_interval_days: number | null } | null)?.safety_meeting_interval_days ?? null);
    setCanManage(managerResult.data === true);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  async function record(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const problem = validateMeeting(draft, today);
    if (problem) return setFormError(problem);
    setBusy(true);
    setFormError(null);
    const { error: saveError } = await supabase.rpc('record_safety_meeting', {
      held_on_value: draft.heldOn,
      meeting_type_value: draft.meetingType,
      topics_value: draft.topics.trim(),
      attendee_ids: draft.attendeeIds,
      notes_value: draft.notes.trim() || undefined,
      led_by_personnel_id_value: draft.ledBy || undefined,
      related_job_id: draft.jobId || undefined,
    });
    setBusy(false);
    if (saveError) return setFormError(saveError.message);
    setDraft(null);
    await load();
  }

  async function setSchedule(days: string) {
    setBusy(true);
    setError(null);
    const { error: scheduleError } = await supabase.rpc('set_safety_meeting_interval', { interval_days: days ? Number(days) : undefined });
    setBusy(false);
    if (scheduleError) return setError(scheduleError.message);
    await load();
  }

  async function voidMeeting(meeting: SafetyMeeting) {
    if (!voidReason.trim()) return setError('Say why the record is being voided.');
    setBusy(true);
    setError(null);
    const { error: voidError } = await supabase.rpc('void_safety_meeting', { target_meeting_id: meeting.id, reason: voidReason.trim() });
    setBusy(false);
    if (voidError) return setError(voidError.message);
    setVoidingId('');
    setVoidReason('');
    await load();
  }

  const schedule = meetingSchedule(meetings, intervalDays, today);
  const nameOf = (id: string | null) => people.find((person) => person.id === id)?.full_name ?? 'Unknown person';
  const activePeople = people.filter((person) => person.status === 'Active');
  const visible = meetings.filter((meeting) => showVoided || !meeting.voided_at);

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700"><Link to="/sms">SMS Program</Link></p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">Safety Meetings</h1>
        <p className="mt-2 text-sm text-slate-600">Record regular safety meetings, job briefings, and post-event reviews with who attended and what was covered.</p>
      </header>
      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}

      <article className={card} aria-label="Meeting schedule">
        <p className={`text-sm ${schedule.state === 'Overdue' || schedule.state === 'None held' ? 'text-amber-900' : 'text-slate-700'}`} role="status">
          {scheduleText[schedule.state]}{schedule.lastHeld ? ` Last held ${formatIsoDate(schedule.lastHeld)}.` : ''}{schedule.nextDue && schedule.state !== 'None held' ? ` Next due ${formatIsoDate(schedule.nextDue)}.` : ''}
        </p>
        {canManage ? (
          <label className="mt-2 block max-w-xs text-sm font-medium text-slate-700">Regular meeting schedule
            <select className={input} value={intervalDays ?? ''} disabled={busy} onChange={(event) => void setSchedule(event.target.value)}>
              <option value="">No schedule</option>
              {meetingIntervalOptions.map((option) => <option key={option.days} value={option.days}>{option.label}</option>)}
              {intervalDays && !meetingIntervalOptions.some((option) => option.days === intervalDays) ? <option value={intervalDays}>Every {intervalDays} days</option> : null}
            </select>
          </label>
        ) : null}
      </article>

      <article className={card} aria-label="Meeting log">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Meeting Log</h2>
          <div className="flex items-center gap-3 text-sm">
            <label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={showVoided} onChange={(event) => setShowVoided(event.target.checked)} />Show voided</label>
            {!draft ? <button type="button" className="font-semibold text-brand-700" onClick={() => { setFormError(null); setDraft(blankMeeting(today)); }}>+ Record a meeting</button> : null}
          </div>
        </div>
        {draft ? (
          <form aria-label="Safety meeting" className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={record} noValidate>
            <label className="block font-medium text-slate-700">Date<input type="date" className={input} value={draft.heldOn} onChange={(event) => setDraft({ ...draft, heldOn: event.target.value })} /></label>
            <label className="block font-medium text-slate-700">Type
              <select className={input} value={draft.meetingType} onChange={(event) => setDraft({ ...draft, meetingType: event.target.value })}>{meetingTypes.map((type) => <option key={type}>{type}</option>)}</select>
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Topics covered<textarea className={input} value={draft.topics} onChange={(event) => setDraft({ ...draft, topics: event.target.value })} /></label>
            <fieldset className="sm:col-span-2">
              <legend className="font-medium text-slate-700">Attendees</legend>
              <div className="mt-1 grid gap-1 sm:grid-cols-3">
                {activePeople.map((person) => (
                  <label key={person.id} className="flex items-center gap-2"><input type="checkbox" checked={draft.attendeeIds.includes(person.id)} onChange={() => setDraft({ ...draft, attendeeIds: draft.attendeeIds.includes(person.id) ? draft.attendeeIds.filter((id) => id !== person.id) : [...draft.attendeeIds, person.id] })} />{person.full_name}</label>
                ))}
              </div>
            </fieldset>
            <label className="block font-medium text-slate-700">Led by
              <select className={input} value={draft.ledBy} onChange={(event) => setDraft({ ...draft, ledBy: event.target.value })}>
                <option value="">Not recorded</option>
                {activePeople.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Job (optional)
              <select className={input} value={draft.jobId} onChange={(event) => setDraft({ ...draft, jobId: event.target.value })}>
                <option value="">None</option>
                {jobs.map((job) => <option key={job.id} value={job.id}>{job.name}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Notes and decisions<textarea className={input} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></label>
            {formError ? <p className="text-red-700 sm:col-span-2" role="alert">{formError}</p> : null}
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{busy ? 'Saving...' : 'Save Meeting'}</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-slate-700" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}
        {visible.length === 0 ? <p className="mt-3 text-sm text-slate-500">No safety meetings recorded.</p> : (
          <ul className="mt-3 space-y-2">
            {visible.map((meeting) => (
              <li key={meeting.id} className={`rounded-lg border border-slate-200 p-3 text-sm ${meeting.voided_at ? 'opacity-60' : ''}`}>
                <p className="font-semibold text-slate-900">{formatIsoDate(meeting.held_on)} · {meeting.meeting_type}{meeting.jobs?.name ? ` · ${meeting.jobs.name}` : ''}</p>
                <p className="mt-1 whitespace-pre-line text-slate-700">{meeting.topics}</p>
                <p className="mt-1 text-slate-500">Attended: {(meeting.safety_meeting_attendees ?? []).map((entry) => nameOf(entry.personnel_id)).join(', ') || 'None recorded'}{meeting.led_by_personnel_id ? ` · Led by ${nameOf(meeting.led_by_personnel_id)}` : ''}</p>
                {meeting.notes ? <p className="mt-1 whitespace-pre-line text-slate-600">{meeting.notes}</p> : null}
                {meeting.voided_at ? <p className="mt-1 text-slate-500">Voided: {meeting.void_reason}</p> : (canManage || meeting.recorded_by === userId) ? (
                  voidingId === meeting.id ? (
                    <span className="mt-2 flex flex-wrap items-center gap-2">
                      <input aria-label="Reason for voiding" className="rounded-lg border border-slate-300 px-3 py-2" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} />
                      <button type="button" className="font-semibold text-red-700" disabled={busy} onClick={() => void voidMeeting(meeting)}>Confirm Void</button>
                    </span>
                  ) : <button type="button" className="mt-2 text-xs font-semibold text-slate-600" onClick={() => setVoidingId(meeting.id)}>Void record</button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </article>
    </section>
  );
}
