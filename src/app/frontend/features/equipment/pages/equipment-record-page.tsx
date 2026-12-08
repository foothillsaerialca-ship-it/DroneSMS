/**
 * File purpose: One equipment item's record: maintenance intervals and what is due, maintenance performed, flight time, change history, and authorizations naming it.
 * Fallback/error behavior: Load and action failures are shown inline; the page keeps its last loaded state.
 * Known limitation: Overdue maintenance is a reminder and does not block Ready to Operate; who may take each step is enforced by the database.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../auth/components/use-auth';
import {
  localToday,
  maintenanceDue,
  type MaintenanceIntervalStatus,
  maintenanceLabel,
  maintenanceTone,
} from '../../compliance/lib/authorizations';
import { formatHours } from '../../jobs/lib/flight-log';

type Equipment = {
  id: string; organization_id: string; name: string; equipment_type: string; make: string | null; model: string | null;
  serial_number: string | null; faa_registration_number: string | null; status: string; aircraft_class: string | null;
};
type HistoryRow = { id: string; change_type: string; old_value: string | null; new_value: string | null; changed_at: string };
type MaintenanceRecord = {
  id: string; interval_id: string | null; performed_on: string; description: string; performed_by_name: string | null;
  aircraft_hours_at_service: number | string; recorded_by: string | null; voided_at: string | null; void_reason: string | null;
};
type Hours = { flight_count: number; flight_hours: number | string; last_flight_at: string | null };
type LinkedAuthorization = { operating_authorizations: { id: string; reference_number: string; title: string; expires_on: string | null; revoked_at: string | null } | null };

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';
const blankInterval = { taskName: '', hours: '', flights: '', days: '', notes: '' };

export function EquipmentRecordPage() {
  const { equipmentId = '' } = useParams();
  const { session } = useAuth();
  const [equipment, setEquipment] = useState<Equipment | null>(null);
  const [intervals, setIntervals] = useState<MaintenanceIntervalStatus[]>([]);
  const [records, setRecords] = useState<MaintenanceRecord[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [hours, setHours] = useState<Hours | null>(null);
  const [authorizations, setAuthorizations] = useState<LinkedAuthorization[]>([]);
  const [canReview, setCanReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [intervalDraft, setIntervalDraft] = useState<typeof blankInterval | null>(null);
  const [recordDraft, setRecordDraft] = useState<{ intervalId: string; performedOn: string; description: string; performedBy: string } | null>(null);
  const [voidingId, setVoidingId] = useState('');
  const [voidReason, setVoidReason] = useState('');

  const load = useCallback(async () => {
    const { data: equipmentData, error: equipmentError } = await supabase.from('equipment')
      .select('id,organization_id,name,equipment_type,make,model,serial_number,faa_registration_number,status,aircraft_class')
      .eq('id', equipmentId).maybeSingle();
    if (equipmentError || !equipmentData) return setError(equipmentError?.message || 'Equipment not found.');
    const loaded = equipmentData as Equipment;
    setEquipment(loaded);
    const [intervalResult, recordResult, historyResult, hoursResult, authorizationResult, reviewerResult] = await Promise.all([
      supabase.from('maintenance_interval_status').select('*').eq('equipment_id', equipmentId).order('task_name'),
      supabase.from('maintenance_records').select('id,interval_id,performed_on,description,performed_by_name,aircraft_hours_at_service,recorded_by,voided_at,void_reason')
        .eq('equipment_id', equipmentId).order('performed_on', { ascending: false }).limit(50),
      supabase.from('equipment_history').select('id,change_type,old_value,new_value,changed_at').eq('equipment_id', equipmentId).order('changed_at', { ascending: false }).limit(50),
      supabase.from('aircraft_flight_hours').select('flight_count,flight_hours,last_flight_at').eq('equipment_id', equipmentId).maybeSingle(),
      supabase.from('operating_authorization_aircraft').select('operating_authorizations(id,reference_number,title,expires_on,revoked_at)').eq('equipment_id', equipmentId),
      supabase.rpc('is_organization_safety_manager', { target_organization_id: loaded.organization_id }),
    ]);
    const loadError = intervalResult.error || recordResult.error || historyResult.error;
    if (loadError) return setError(loadError.message);
    setIntervals((intervalResult.data || []) as unknown as MaintenanceIntervalStatus[]);
    setRecords((recordResult.data || []) as MaintenanceRecord[]);
    setHistory((historyResult.data || []) as HistoryRow[]);
    setHours((hoursResult.data as Hours | null) || null);
    setAuthorizations(authorizationResult.error ? [] : (authorizationResult.data || []) as unknown as LinkedAuthorization[]);
    setCanReview(reviewerResult.data === true);
  }, [equipmentId]);

  useEffect(() => { void load(); }, [load]);

  if (!equipment) {
    return (
      <section className="mx-auto w-full max-w-4xl">
        {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>}
      </section>
    );
  }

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

  async function saveInterval(event: FormEvent) {
    event.preventDefault();
    if (!intervalDraft) return;
    if (!intervalDraft.taskName.trim()) return setError('Name the maintenance task.');
    const parse = (value: string) => (value.trim() ? Number(value) : undefined);
    const hoursLimit = parse(intervalDraft.hours);
    const flightsLimit = parse(intervalDraft.flights);
    const daysLimit = parse(intervalDraft.days);
    if (hoursLimit === undefined && flightsLimit === undefined && daysLimit === undefined) return setError('Set an interval in flight hours, flights, or days.');
    if ([hoursLimit, flightsLimit, daysLimit].some((value) => value !== undefined && (!Number.isFinite(value) || value <= 0))) return setError('Intervals must be positive numbers.');
    if ([flightsLimit, daysLimit].some((value) => value !== undefined && !Number.isInteger(value))) return setError('Flights and days must be whole numbers.');
    const ok = await run(() => supabase.rpc('save_maintenance_interval', {
      target_equipment_id: equipmentId,
      task_name_value: intervalDraft.taskName.trim(),
      interval_flight_hours_value: hoursLimit,
      interval_flights_value: flightsLimit,
      interval_days_value: daysLimit,
      notes_value: intervalDraft.notes.trim() || undefined,
    }), `${intervalDraft.taskName.trim()} interval set.`);
    if (ok) setIntervalDraft(null);
  }

  async function saveRecord(event: FormEvent) {
    event.preventDefault();
    if (!recordDraft) return;
    if (!recordDraft.performedOn) return setError('Enter the date the maintenance was done.');
    if (!recordDraft.description.trim()) return setError('Describe the maintenance performed.');
    const ok = await run(() => supabase.rpc('record_maintenance', {
      target_equipment_id: equipmentId,
      performed_on_value: recordDraft.performedOn,
      description_value: recordDraft.description.trim(),
      target_interval_id: recordDraft.intervalId || undefined,
      performed_by_name_value: recordDraft.performedBy.trim() || undefined,
    }), 'Maintenance recorded.');
    if (ok) setRecordDraft(null);
  }

  async function voidRecord(record: MaintenanceRecord) {
    if (!voidReason.trim()) return setError('Give a reason for voiding the record.');
    const ok = await run(() => supabase.rpc('void_maintenance_record', { target_record_id: record.id, reason: voidReason.trim() }), 'Maintenance record voided.');
    if (ok) { setVoidingId(''); setVoidReason(''); }
  }

  const taskName = (intervalId: string | null) => intervals.find((item) => item.interval_id === intervalId)?.task_name;
  const isDrone = equipment.equipment_type === 'Drone';

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header>
        <Link className="text-sm font-semibold text-brand-700" to="/equipment">← Equipment</Link>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">{equipment.name}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {[equipment.equipment_type, equipment.aircraft_class, [equipment.make, equipment.model].filter(Boolean).join(' '), equipment.status].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-1 text-xs text-slate-500">Serial {equipment.serial_number || 'not recorded'}{isDrone ? ` · FAA registration ${equipment.faa_registration_number || 'not recorded'}` : ''}</p>
      </header>

      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      {message ? <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}

      {isDrone ? (
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-brand-900">Flight Time</h2>
          <p className="mt-1 text-sm text-slate-600">
            {hours ? `${formatHours(hours.flight_hours)} over ${hours.flight_count} ${hours.flight_count === 1 ? 'flight' : 'flights'}${hours.last_flight_at ? ` · last flown ${new Date(hours.last_flight_at).toLocaleDateString()}` : ''}` : 'No flights logged.'}
          </p>
        </article>
      ) : null}

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Maintenance</h2>
          <div className="flex gap-3 text-sm font-semibold">
            {canReview && !intervalDraft ? <button type="button" className="text-brand-700" onClick={() => { setIntervalDraft(blankInterval); setError(null); }}>+ Set interval</button> : null}
            {!recordDraft ? <button type="button" className="text-brand-700" onClick={() => { setRecordDraft({ intervalId: '', performedOn: localToday(), description: '', performedBy: '' }); setError(null); }}>+ Record maintenance</button> : null}
          </div>
        </div>
        <p className="mt-1 text-sm text-slate-600">Intervals count flight hours and flights from the flight log since the task was last done. Overdue maintenance is a reminder; it does not block Ready to Operate.</p>

        {intervalDraft ? (
          <form className="mt-3 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-3" onSubmit={saveInterval} noValidate aria-label="Maintenance interval">
            <label className="block font-medium text-slate-700 sm:col-span-3">Task
              <input className={input} value={intervalDraft.taskName} maxLength={200} onChange={(event) => setIntervalDraft({ ...intervalDraft, taskName: event.target.value })} placeholder="e.g. Motor and propeller inspection" />
            </label>
            <label className="block font-medium text-slate-700">Every … flight hours
              <input type="number" min="0.1" step="0.1" className={input} value={intervalDraft.hours} onChange={(event) => setIntervalDraft({ ...intervalDraft, hours: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Every … flights
              <input type="number" min="1" step="1" className={input} value={intervalDraft.flights} onChange={(event) => setIntervalDraft({ ...intervalDraft, flights: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Every … days
              <input type="number" min="1" step="1" className={input} value={intervalDraft.days} onChange={(event) => setIntervalDraft({ ...intervalDraft, days: event.target.value })} />
            </label>
            <p className="text-xs text-slate-500 sm:col-span-3">Set any combination; whichever comes first makes the task due. Use the manufacturer's schedule where one exists.</p>
            <div className="flex gap-2 sm:col-span-3">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>Save Interval</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2" onClick={() => setIntervalDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}

        {recordDraft ? (
          <form className="mt-3 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={saveRecord} noValidate aria-label="Maintenance record">
            <label className="block font-medium text-slate-700">Task
              <select className={input} value={recordDraft.intervalId} onChange={(event) => setRecordDraft({ ...recordDraft, intervalId: event.target.value })}>
                <option value="">Unscheduled / repair</option>
                {intervals.map((item) => <option key={item.interval_id} value={item.interval_id}>{item.task_name}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Date done
              <input type="date" className={input} value={recordDraft.performedOn} onChange={(event) => setRecordDraft({ ...recordDraft, performedOn: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">What was done
              <textarea className={`${input} min-h-16`} value={recordDraft.description} maxLength={2000} onChange={(event) => setRecordDraft({ ...recordDraft, description: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Done by <span className="font-normal text-slate-500">(person or shop)</span>
              <input className={input} value={recordDraft.performedBy} maxLength={200} onChange={(event) => setRecordDraft({ ...recordDraft, performedBy: event.target.value })} />
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>Save Record</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2" onClick={() => setRecordDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}

        <ul className="mt-3 space-y-2">
          {intervals.length ? intervals.map((item) => {
            const due = maintenanceDue(item);
            const limits = [
              item.interval_flight_hours ? `${Number(item.interval_flight_hours)} flight hours` : '',
              item.interval_flights ? `${item.interval_flights} flights` : '',
              item.interval_days ? `${item.interval_days} days` : '',
            ].filter(Boolean).join(' or ');
            return (
              <li key={item.interval_id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-slate-900">{item.task_name}</b>
                  <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${maintenanceTone[due.level]}`}>{maintenanceLabel[due.level]}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Every {limits} · {item.last_performed_on ? `last done ${item.last_performed_on}` : `never recorded; counting from ${item.counting_from}`}
                  {` · since then ${Number(item.flight_hours_since).toFixed(1)} h, ${item.flights_since} flights, ${item.days_since} days`}
                </p>
                {due.details.length ? <p className="mt-1 text-xs font-semibold text-slate-700">{due.details.join(' · ')}</p> : null}
                {canReview ? (
                  <button type="button" className="mt-2 text-xs font-semibold text-slate-600" disabled={busy}
                    onClick={() => void run(() => supabase.rpc('retire_maintenance_interval', { target_interval_id: item.interval_id }), `${item.task_name} interval retired.`)}>
                    Retire interval
                  </button>
                ) : null}
              </li>
            );
          }) : <li className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">No maintenance intervals set.</li>}
        </ul>

        {records.length ? (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-slate-800">Maintenance performed</h3>
            <ul className="mt-2 space-y-2">
              {records.map((record) => {
                const canVoid = !record.voided_at && (canReview || record.recorded_by === session?.user.id);
                return (
                  <li key={record.id} className={`rounded-lg border p-3 text-sm ${record.voided_at ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-slate-200'}`}>
                    <div className="flex flex-wrap justify-between gap-2">
                      <b className={record.voided_at ? 'line-through' : 'text-slate-900'}>{record.performed_on} · {taskName(record.interval_id) || 'Unscheduled / repair'}</b>
                      <span className="text-xs text-slate-500">at {Number(record.aircraft_hours_at_service).toFixed(1)} h{record.performed_by_name ? ` · ${record.performed_by_name}` : ''}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">{record.description}</p>
                    {record.voided_at ? <p className="mt-1 text-xs">Voided: {record.void_reason}</p> : null}
                    {canVoid ? (voidingId === record.id ? (
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" aria-label="Reason for voiding" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} />
                        <button type="button" className="min-h-10 rounded-lg border border-red-300 px-3 py-2 font-semibold text-red-700" disabled={busy} onClick={() => void voidRecord(record)}>Void</button>
                        <button type="button" className="min-h-10 rounded-lg border border-slate-300 px-3 py-2" onClick={() => setVoidingId('')}>Keep</button>
                      </div>
                    ) : <button type="button" className="mt-2 text-xs font-semibold text-red-700" onClick={() => { setVoidingId(record.id); setVoidReason(''); }}>Void this record</button>) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </article>

      {isDrone ? (
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-brand-900">Authorizations naming this aircraft</h2>
          {authorizations.filter((row) => row.operating_authorizations && !row.operating_authorizations.revoked_at).length ? (
            <ul className="mt-2 space-y-1 text-sm text-slate-700">
              {authorizations.flatMap((row) => (row.operating_authorizations && !row.operating_authorizations.revoked_at ? [row.operating_authorizations] : [])).map((item) => (
                <li key={item.id}>{item.reference_number} · {item.title} · {item.expires_on ? `expires ${item.expires_on}` : 'no expiry'}</li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm text-slate-500">None. Authorizations that do not list aircraft apply to any aircraft.</p>}
        </article>
      ) : null}

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-brand-900">History</h2>
        <p className="mt-1 text-sm text-slate-600">Status, registration, serial number, Remote ID, airworthiness, and aircraft class changes are recorded automatically.</p>
        {history.length ? (
          <ol className="mt-3 space-y-1 border-l-2 border-slate-200 pl-3 text-sm text-slate-700">
            {history.map((row) => (
              <li key={row.id}>
                <span className="text-xs text-slate-500">{new Date(row.changed_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>{' '}
                <b>{row.change_type}</b>{row.change_type === 'Added' ? ` as ${row.new_value || '—'}` : `: ${row.old_value || '—'} → ${row.new_value || '—'}`}
              </li>
            ))}
          </ol>
        ) : <p className="mt-2 text-sm text-slate-500">No changes recorded.</p>}
      </article>
    </section>
  );
}
