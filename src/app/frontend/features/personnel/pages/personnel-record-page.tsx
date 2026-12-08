/**
 * File purpose: One person's training and qualification record: currency status, qualifications by aircraft class, training history, and flight hours.
 * Fallback/error behavior: Load and action failures are shown inline; the page keeps its last loaded state.
 * Known limitation: Who may take each step is enforced by the database; buttons are hidden only as a convenience.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../auth/components/use-auth';
import { aircraftClasses } from '../../equipment/lib/aircraft-classes';
import { formatDuration, formatHours } from '../../jobs/lib/flight-log';
import {
  currencyLabel,
  currencyStatus,
  part107RecurrentExpiry,
  type Qualification,
  qualificationTiers,
  tierDescriptions,
  type QualificationTier,
  trainingCategories,
  type TrainingRecord,
} from '../lib/training';

type Person = {
  id: string;
  organization_id: string;
  user_id: string | null;
  full_name: string;
  role: string;
  status: string;
  part_107_certificate_number: string | null;
  part_107_expiration_date: string | null;
  training_expiration_date: string | null;
  archived_at: string | null;
};
type TrainingEvent = { id: string; training_record_id: string; event: string; note: string | null; created_at: string };
type FlightRow = { id: string; flight_number: number; job_id: string; takeoff_at: string; duration_minutes: number | string; had_anomaly: boolean; jobs: { name: string } | null; equipment: { name: string } | null };
type Hours = { flight_count: number; flight_hours: number | string; last_flight_at: string | null };

const badge: Record<string, string> = {
  green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  yellow: 'border-amber-200 bg-amber-50 text-amber-900',
  red: 'border-red-200 bg-red-50 text-red-800',
};
const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';

export function PersonnelRecordPage() {
  const { personnelId = '' } = useParams();
  const { session } = useAuth();
  const [person, setPerson] = useState<Person | null>(null);
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [events, setEvents] = useState<TrainingEvent[]>([]);
  const [qualifications, setQualifications] = useState<Qualification[]>([]);
  const [flights, setFlights] = useState<FlightRow[]>([]);
  const [hours, setHours] = useState<Hours | null>(null);
  const [canReview, setCanReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<'' | 'assign' | 'grant'>('');
  const [assignDraft, setAssignDraft] = useState({ courseName: '', category: 'Part 107 recurrent', aircraftClass: '', dueDate: '' });
  const [grantDraft, setGrantDraft] = useState({ aircraftClass: aircraftClasses[0] as string, tier: 'Qualified' as QualificationTier, maxWind: '', notes: '' });
  const [openRecordId, setOpenRecordId] = useState('');
  const [stepDraft, setStepDraft] = useState({ completedOn: '', evidence: '', expiresOn: '', expiresEdited: false, note: '' });
  const [revokingId, setRevokingId] = useState('');
  const [revokeReason, setRevokeReason] = useState('');

  const load = useCallback(async () => {
    const { data: personData, error: personError } = await supabase.from('personnel')
      .select('id,organization_id,user_id,full_name,role,status,part_107_certificate_number,part_107_expiration_date,training_expiration_date,archived_at')
      .eq('id', personnelId).maybeSingle();
    if (personError || !personData) return setError(personError?.message || 'Person not found.');
    const loaded = personData as Person;
    setPerson(loaded);
    const [recordResult, qualificationResult, flightResult, hoursResult, reviewerResult] = await Promise.all([
      supabase.from('training_records').select('id,personnel_id,course_name,training_category,aircraft_class,status,due_date,completed_on,completion_evidence,expires_on,validated_at,created_at')
        .eq('personnel_id', personnelId).order('created_at', { ascending: false }),
      supabase.from('pilot_qualifications').select('id,personnel_id,aircraft_class,tier,max_wind_mph,notes,granted_at,revoked_at,revoke_reason')
        .eq('personnel_id', personnelId).order('granted_at', { ascending: false }),
      supabase.from('job_flights').select('id,flight_number,job_id,takeoff_at,duration_minutes,had_anomaly,jobs(name),equipment(name)')
        .eq('pilot_personnel_id', personnelId).is('voided_at', null).order('takeoff_at', { ascending: false }).limit(20),
      supabase.from('pilot_flight_hours').select('flight_count,flight_hours,last_flight_at').eq('personnel_id', personnelId).maybeSingle(),
      supabase.rpc('is_organization_safety_manager', { target_organization_id: loaded.organization_id }),
    ]);
    const loadError = recordResult.error || qualificationResult.error || flightResult.error;
    if (loadError) return setError(loadError.message);
    const loadedRecords = (recordResult.data || []) as TrainingRecord[];
    const eventResult = loadedRecords.length
      ? await supabase.from('training_record_events').select('id,training_record_id,event,note,created_at')
        .in('training_record_id', loadedRecords.map((record) => record.id)).order('created_at')
      : { data: [], error: null };
    if (eventResult.error) return setError(eventResult.error.message);
    setRecords(loadedRecords);
    setEvents((eventResult.data || []) as TrainingEvent[]);
    setQualifications((qualificationResult.data || []) as Qualification[]);
    setFlights((flightResult.data || []) as unknown as FlightRow[]);
    setHours((hoursResult.data as Hours | null) || null);
    setCanReview(reviewerResult.data === true);
  }, [personnelId]);

  useEffect(() => { void load(); }, [load]);

  if (!person) {
    return (
      <section className="mx-auto w-full max-w-4xl">
        {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>}
      </section>
    );
  }

  const isSelf = Boolean(person.user_id && person.user_id === session?.user.id);
  const status = currencyStatus(person, records);
  const activeQualifications = qualifications.filter((item) => !item.revoked_at);
  const pastQualifications = qualifications.filter((item) => item.revoked_at);

  async function run(action: () => PromiseLike<{ error: { message: string } | null }>, success: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    const { error: actionError } = await action();
    setBusy(false);
    if (actionError) { setError(actionError.message); return false; }
    setMessage(success);
    await load();
    return true;
  }

  async function assign(event: FormEvent) {
    event.preventDefault();
    if (!assignDraft.courseName.trim()) return setError('Name the training.');
    const ok = await run(() => supabase.rpc('assign_training', {
      target_personnel_id: personnelId,
      course_name_value: assignDraft.courseName.trim(),
      training_category_value: assignDraft.category,
      due_date_value: assignDraft.dueDate || undefined,
      aircraft_class_value: assignDraft.aircraftClass || undefined,
    }), 'Training assigned.');
    if (ok) { setPanel(''); setAssignDraft({ courseName: '', category: 'Part 107 recurrent', aircraftClass: '', dueDate: '' }); }
  }

  async function grant(event: FormEvent) {
    event.preventDefault();
    const wind = grantDraft.maxWind.trim() ? Number(grantDraft.maxWind) : undefined;
    if (wind !== undefined && (!Number.isFinite(wind) || wind <= 0 || wind > 100)) return setError('The wind limit must be between 1 and 100 mph.');
    const ok = await run(() => supabase.rpc('grant_pilot_qualification', {
      target_personnel_id: personnelId,
      aircraft_class_value: grantDraft.aircraftClass,
      tier_value: grantDraft.tier,
      max_wind_mph_value: wind,
      notes_value: grantDraft.notes.trim() || undefined,
    }), `${grantDraft.tier} on ${grantDraft.aircraftClass} granted.`);
    if (ok) { setPanel(''); setGrantDraft({ aircraftClass: aircraftClasses[0], tier: 'Qualified', maxWind: '', notes: '' }); }
  }

  function openRecord(record: TrainingRecord) {
    setOpenRecordId(openRecordId === record.id ? '' : record.id);
    setStepDraft({ completedOn: '', evidence: '', expiresOn: '', expiresEdited: false, note: '' });
    setError(null);
  }

  async function complete(record: TrainingRecord) {
    if (!stepDraft.completedOn) return setError('Enter the date the training was completed.');
    if (!stepDraft.evidence.trim()) return setError('Describe the completion evidence, such as a certificate number or instructor.');
    await run(() => supabase.rpc('complete_training', {
      target_record_id: record.id,
      completed_on_value: stepDraft.completedOn,
      evidence: stepDraft.evidence.trim(),
      expires_on_value: stepDraft.expiresOn || undefined,
    }), `${record.course_name} marked complete.`);
  }

  async function validate(record: TrainingRecord, accepted: boolean) {
    if (!accepted && !stepDraft.note.trim()) return setError('Explain what is missing before returning the training.');
    await run(() => supabase.rpc('validate_training', { target_record_id: record.id, accepted, note: stepDraft.note.trim() || undefined }),
      accepted ? `${record.course_name} validated.` : `${record.course_name} returned to ${person?.full_name}.`);
  }

  async function cancel(record: TrainingRecord) {
    if (!stepDraft.note.trim()) return setError('Give a reason for cancelling.');
    await run(() => supabase.rpc('cancel_training', { target_record_id: record.id, reason: stepDraft.note.trim() }), `${record.course_name} cancelled.`);
  }

  async function revoke(qualification: Qualification) {
    if (!revokeReason.trim()) return setError('Give a reason for revoking.');
    const ok = await run(() => supabase.rpc('revoke_pilot_qualification', { target_qualification_id: qualification.id, reason: revokeReason.trim() }), 'Qualification revoked.');
    if (ok) { setRevokingId(''); setRevokeReason(''); }
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header>
        <Link className="text-sm font-semibold text-brand-700" to="/personnel">← Personnel</Link>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">{person.full_name}</h1>
        <p className="mt-1 text-sm text-slate-600">{person.role} · {person.status}{person.archived_at ? ' · Archived' : ''}</p>
      </header>

      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      {message ? <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}

      <article className={`rounded-xl border p-4 ${badge[status.level]}`} aria-label="Currency status">
        <h2 className="text-lg font-semibold">{currencyLabel[status.level]}</h2>
        {status.issues.length ? (
          <>
            {/* Lapsed items first; items that are only coming up are listed separately so they do not read as lapsed. */}
            {status.level === 'red' ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{status.issues.filter((issue) => issue.level === 'red').map((issue) => <li key={issue.message}>{issue.message}</li>)}</ul> : null}
            {status.issues.some((issue) => issue.level === 'yellow') ? (
              <>
                {status.level === 'red' ? <h3 className="mt-3 text-sm font-semibold">Coming up</h3> : null}
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{status.issues.filter((issue) => issue.level === 'yellow').map((issue) => <li key={issue.message}>{issue.message}</li>)}</ul>
              </>
            ) : null}
          </>
        ) : <p className="mt-1 text-sm">Certificate, recurrent training, and recorded training are all current.</p>}
        <p className="mt-2 text-xs opacity-80">Part 107 recurrent due: {person.part_107_expiration_date || 'not recorded'} · Other training due: {person.training_expiration_date || 'not recorded'}</p>
      </article>

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Qualifications</h2>
          {canReview && !isSelf && panel !== 'grant' ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => setPanel('grant')}>+ Grant qualification</button> : null}
        </div>
        {canReview && isSelf ? <p className="mt-1 text-xs text-slate-500">Another Safety Manager must grant your own qualifications.</p> : null}
        {panel === 'grant' ? (
          <form className="mt-3 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-3" onSubmit={grant} noValidate>
            <label className="block font-medium text-slate-700">Aircraft class
              <select className={input} value={grantDraft.aircraftClass} onChange={(event) => setGrantDraft({ ...grantDraft, aircraftClass: event.target.value })}>
                {aircraftClasses.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Tier
              <select className={input} value={grantDraft.tier} onChange={(event) => setGrantDraft({ ...grantDraft, tier: event.target.value as QualificationTier })}>
                {qualificationTiers.map((tier) => <option key={tier}>{tier}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Wind limit (mph)
              <input type="number" min="1" max="100" className={input} value={grantDraft.maxWind} onChange={(event) => setGrantDraft({ ...grantDraft, maxWind: event.target.value })} placeholder="Optional" />
            </label>
            <p className="text-xs text-slate-500 sm:col-span-3">{tierDescriptions[grantDraft.tier]} Granting replaces any current tier for this class.</p>
            <label className="block font-medium text-slate-700 sm:col-span-3">Notes
              <input className={input} value={grantDraft.notes} maxLength={2000} onChange={(event) => setGrantDraft({ ...grantDraft, notes: event.target.value })} placeholder="Check flight, hours reviewed, limitations" />
            </label>
            <div className="flex gap-2 sm:col-span-3">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>Grant</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2" onClick={() => setPanel('')}>Cancel</button>
            </div>
          </form>
        ) : null}
        <ul className="mt-3 space-y-2">
          {activeQualifications.length ? activeQualifications.map((item) => (
            <li key={item.id} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-slate-900">{item.aircraft_class} · {item.tier}</b>
                <span className="text-xs text-slate-500">Granted {new Date(item.granted_at).toLocaleDateString()}{item.max_wind_mph ? ` · wind limit ${item.max_wind_mph} mph` : ''}</span>
              </div>
              <p className="mt-1 text-xs text-slate-600">{tierDescriptions[item.tier as QualificationTier] || ''}{item.notes ? ` ${item.notes}` : ''}</p>
              {canReview && !isSelf ? (revokingId === item.id ? (
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" aria-label="Reason for revoking" value={revokeReason} onChange={(event) => setRevokeReason(event.target.value)} />
                  <button type="button" className="min-h-10 rounded-lg border border-red-300 px-3 py-2 font-semibold text-red-700" disabled={busy} onClick={() => void revoke(item)}>Revoke</button>
                  <button type="button" className="min-h-10 rounded-lg border border-slate-300 px-3 py-2" onClick={() => setRevokingId('')}>Keep</button>
                </div>
              ) : <button type="button" className="mt-2 text-xs font-semibold text-red-700" onClick={() => { setRevokingId(item.id); setRevokeReason(''); }}>Revoke</button>) : null}
            </li>
          )) : <li className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">No qualifications on file.</li>}
        </ul>
        {pastQualifications.length ? (
          <details className="mt-3 text-sm text-slate-600">
            <summary className="cursor-pointer">Past qualifications ({pastQualifications.length})</summary>
            <ul className="mt-2 space-y-1">
              {pastQualifications.map((item) => <li key={item.id}>{item.aircraft_class} · {item.tier} — ended {new Date(String(item.revoked_at)).toLocaleDateString()}: {item.revoke_reason}</li>)}
            </ul>
          </details>
        ) : null}
      </article>

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Training</h2>
          {canReview && panel !== 'assign' ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => setPanel('assign')}>+ Assign training</button> : null}
        </div>
        <p className="mt-1 text-sm text-slate-600">Assigned, completed, and validated are recorded separately. Validated Part 107 recurrent training updates the recurrent-training due date.</p>
        {panel === 'assign' ? (
          <form className="mt-3 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={assign} noValidate>
            <label className="block font-medium text-slate-700 sm:col-span-2">Course
              <input className={input} value={assignDraft.courseName} maxLength={200} onChange={(event) => setAssignDraft({ ...assignDraft, courseName: event.target.value })} placeholder="e.g. FAA ALC-677 recurrent, Agras T50 type training" />
            </label>
            <label className="block font-medium text-slate-700">Category
              <select className={input} value={assignDraft.category} onChange={(event) => setAssignDraft({ ...assignDraft, category: event.target.value })}>
                {trainingCategories.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Due date
              <input type="date" className={input} value={assignDraft.dueDate} onChange={(event) => setAssignDraft({ ...assignDraft, dueDate: event.target.value })} />
            </label>
            {assignDraft.category === 'Aircraft type' ? (
              <label className="block font-medium text-slate-700">Aircraft class
                <select className={input} value={assignDraft.aircraftClass} onChange={(event) => setAssignDraft({ ...assignDraft, aircraftClass: event.target.value })}>
                  <option value="">Not specific</option>
                  {aircraftClasses.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
            ) : null}
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>Assign</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2" onClick={() => setPanel('')}>Cancel</button>
            </div>
          </form>
        ) : null}
        <ul className="mt-3 space-y-2">
          {records.length ? records.map((record) => {
            const history = events.filter((item) => item.training_record_id === record.id);
            const canComplete = record.status === 'Assigned' && (isSelf || canReview);
            const canValidate = record.status === 'Completed' && canReview && !isSelf;
            const canCancel = canReview && (record.status === 'Assigned' || record.status === 'Completed');
            return (
              <li key={record.id} className="rounded-lg border border-slate-200">
                <button type="button" className="flex w-full flex-col gap-1 p-3 text-left text-sm" onClick={() => openRecord(record)} aria-expanded={openRecordId === record.id}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <b className="text-slate-900">{record.course_name}</b>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{record.status}</span>
                  </span>
                  <span className="text-xs text-slate-500">
                    {record.training_category}{record.aircraft_class ? ` · ${record.aircraft_class}` : ''}
                    {record.due_date && record.status === 'Assigned' ? ` · due ${record.due_date}` : ''}
                    {record.completed_on ? ` · completed ${record.completed_on}` : ''}
                    {record.expires_on ? ` · expires ${record.expires_on}` : ''}
                  </span>
                </button>
                {openRecordId === record.id ? (
                  <div className="space-y-3 border-t border-slate-200 p-3 text-sm">
                    {record.completion_evidence ? <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Evidence:</b> {record.completion_evidence}</p> : null}
                    {canComplete ? (
                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className="block font-medium text-slate-700">Completed on
                          <input type="date" className={input} value={stepDraft.completedOn} onChange={(event) => {
                            const completedOn = event.target.value;
                            // Part 107 recurrent training always lasts 24 calendar months, so its expiry is filled in unless edited.
                            const expiresOn = record.training_category === 'Part 107 recurrent' && !stepDraft.expiresEdited
                              ? (completedOn ? part107RecurrentExpiry(completedOn) : '') : stepDraft.expiresOn;
                            setStepDraft({ ...stepDraft, completedOn, expiresOn });
                          }} />
                        </label>
                        <label className="block font-medium text-slate-700">Expires on {record.training_category === 'Part 107 recurrent'
                          ? <span className="block text-xs font-normal text-slate-500">24 calendar months after completion; updates the recurrent-training due date once validated.</span>
                          : <span className="font-normal text-slate-500">(if any)</span>}
                          <input type="date" className={input} value={stepDraft.expiresOn} onChange={(event) => setStepDraft({ ...stepDraft, expiresOn: event.target.value, expiresEdited: true })} />
                        </label>
                        <label className="block font-medium text-slate-700 sm:col-span-3">Evidence
                          <input className={input} value={stepDraft.evidence} maxLength={2000} onChange={(event) => setStepDraft({ ...stepDraft, evidence: event.target.value })} placeholder="Certificate number, instructor, or where the record is kept" />
                        </label>
                        <button type="button" className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400 sm:col-span-1" disabled={busy} onClick={() => void complete(record)}>Mark Complete</button>
                      </div>
                    ) : null}
                    {canValidate || canCancel ? (
                      <label className="block font-medium text-slate-700">Note
                        <input className={input} value={stepDraft.note} maxLength={2000} onChange={(event) => setStepDraft({ ...stepDraft, note: event.target.value })} placeholder="How it was checked, what is missing, or why it is cancelled" />
                      </label>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      {canValidate ? (
                        <>
                          <button type="button" className="min-h-11 rounded-lg bg-emerald-700 px-3 py-2 font-semibold text-white" disabled={busy} onClick={() => void validate(record, true)}>Validate</button>
                          <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700" disabled={busy} onClick={() => void validate(record, false)}>Return</button>
                        </>
                      ) : null}
                      {canCancel ? <button type="button" className="min-h-11 rounded-lg border border-red-300 px-3 py-2 font-semibold text-red-700" disabled={busy} onClick={() => void cancel(record)}>Cancel Training</button> : null}
                    </div>
                    {record.status === 'Completed' && canReview && isSelf ? <p className="text-xs text-slate-500">Another Safety Manager must validate your own training.</p> : null}
                    {history.length ? (
                      <ol className="space-y-1 border-l-2 border-slate-200 pl-3 text-xs text-slate-600">
                        {history.map((item) => <li key={item.id}><b>{item.event}</b> · {new Date(item.created_at).toLocaleString()}{item.note ? ` — ${item.note}` : ''}</li>)}
                      </ol>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          }) : <li className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">No training recorded yet.</li>}
        </ul>
      </article>

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-brand-900">Flight Time</h2>
        <p className="mt-1 text-sm text-slate-600">
          {hours ? `${formatHours(hours.flight_hours)} over ${hours.flight_count} ${hours.flight_count === 1 ? 'flight' : 'flights'}${hours.last_flight_at ? ` · last flew ${new Date(hours.last_flight_at).toLocaleDateString()}` : ''}` : 'No flights logged.'}
        </p>
        {flights.length ? (
          <ul className="mt-3 space-y-1 text-sm">
            {flights.map((flight) => (
              <li key={flight.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-1">
                <Link className="text-brand-700 underline" to={`/jobs/${flight.job_id}/hub#flight-log`}>{flight.jobs?.name || 'Job'}</Link>
                <span className="text-slate-600">{flight.equipment?.name || 'Aircraft'} · {new Date(flight.takeoff_at).toLocaleDateString()} · {formatDuration(flight.duration_minutes)}{flight.had_anomaly ? ' · anomaly' : ''}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </article>
    </section>
  );
}
