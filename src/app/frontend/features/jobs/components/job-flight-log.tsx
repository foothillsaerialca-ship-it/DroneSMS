/**
 * File purpose: The job's flight log: crew qualification check, logged flights with totals, logging a flight, and voiding a mistaken one.
 * Fallback/error behavior: Load and save failures are shown inline; the form keeps its values when saving fails.
 * Known limitation: Qualification checks are advisory here; they do not block Ready to Operate.
 */
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../auth/components/use-auth';
import { activeQualification, effectiveWindLimit, type Qualification } from '../../personnel/lib/training';
import {
  blankFlight,
  type FlightDraft,
  flightRpcArgs,
  formatDuration,
  toLocalInput,
  totalFlightMinutes,
  validateFlight,
} from '../lib/flight-log';

type Flight = {
  id: string;
  flight_number: number;
  pilot_personnel_id: string;
  aircraft_equipment_id: string;
  takeoff_at: string;
  landed_at: string;
  duration_minutes: number | string;
  had_anomaly: boolean;
  anomaly_description: string | null;
  notes: string | null;
  logged_by: string | null;
  voided_at: string | null;
  void_reason: string | null;
  pilot: { full_name: string } | null;
  aircraft: { name: string } | null;
};
type CrewMember = { personnel_id: string; assigned_role: string; personnel: { id: string; full_name: string } | null };
type Aircraft = { equipment_id: string; equipment: { id: string; name: string; equipment_type: string; aircraft_class: string | null; maximum_wind_speed_mph: number | string | null } | null };

export function JobFlightLog({ jobId, organizationId }: { jobId: string; organizationId: string }) {
  const { session } = useAuth();
  const [flights, setFlights] = useState<Flight[]>([]);
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [aircraft, setAircraft] = useState<Aircraft[]>([]);
  const [qualifications, setQualifications] = useState<Qualification[]>([]);
  const [draft, setDraft] = useState<FlightDraft>(blankFlight);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [anomalyLogged, setAnomalyLogged] = useState(false);
  const [voidingId, setVoidingId] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [canReview, setCanReview] = useState(false);

  useEffect(() => {
    let active = true;
    void supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId }).then(({ data }) => {
      if (active) setCanReview(data === true);
    });
    return () => { active = false; };
  }, [organizationId]);

  const load = useCallback(async () => {
    const [flightResult, crewResult, aircraftResult] = await Promise.all([
      supabase.from('job_flights').select('id,flight_number,pilot_personnel_id,aircraft_equipment_id,takeoff_at,landed_at,duration_minutes,had_anomaly,anomaly_description,notes,logged_by,voided_at,void_reason,pilot:personnel!pilot_personnel_id(full_name),aircraft:equipment!aircraft_equipment_id(name)')
        .eq('job_id', jobId).order('takeoff_at'),
      supabase.from('job_personnel').select('personnel_id,assigned_role,personnel(id,full_name)').eq('job_id', jobId),
      supabase.from('job_equipment').select('equipment_id,equipment(id,name,equipment_type,aircraft_class,maximum_wind_speed_mph)').eq('job_id', jobId),
    ]);
    const loadError = flightResult.error || crewResult.error || aircraftResult.error;
    if (loadError) return setError(loadError.message);
    const crewRows = (crewResult.data || []) as unknown as CrewMember[];
    setFlights((flightResult.data || []) as unknown as Flight[]);
    setCrew(crewRows);
    setAircraft(((aircraftResult.data || []) as unknown as Aircraft[]).filter((row) => row.equipment?.equipment_type === 'Drone'));
    const personnelIds = Array.from(new Set(crewRows.map((row) => row.personnel_id)));
    if (personnelIds.length) {
      const { data } = await supabase.from('pilot_qualifications').select('id,personnel_id,aircraft_class,tier,max_wind_mph,notes,granted_at,revoked_at,revoke_reason')
        .in('personnel_id', personnelIds).is('revoked_at', null);
      setQualifications((data || []) as Qualification[]);
    } else setQualifications([]);
  }, [jobId]);

  useEffect(() => { void load(); }, [load]);

  const people = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; isRpic: boolean }>();
    for (const row of crew) {
      if (!row.personnel) continue;
      const existing = seen.get(row.personnel.id);
      seen.set(row.personnel.id, { id: row.personnel.id, name: row.personnel.full_name, isRpic: Boolean(existing?.isRpic) || row.assigned_role === 'RPIC' });
    }
    return Array.from(seen.values());
  }, [crew]);
  const pilots = people.filter((person) => person.isRpic);
  // Names come from each flight's own pilot and aircraft, so flights keep them after the crew or aircraft leaves the job.
  const nameOf = (flight: Flight) => flight.pilot?.full_name || people.find((person) => person.id === flight.pilot_personnel_id)?.name || 'Pilot record unavailable';
  const aircraftName = (flight: Flight) => flight.aircraft?.name || aircraft.find((row) => row.equipment_id === flight.aircraft_equipment_id)?.equipment?.name || 'Aircraft record unavailable';
  const activeFlights = flights.filter((flight) => !flight.voided_at);
  const totalMinutes = totalFlightMinutes(flights);

  function openForm() {
    const now = new Date();
    setDraft({
      ...blankFlight,
      pilotPersonnelId: pilots.length === 1 ? pilots[0].id : '',
      aircraftEquipmentId: aircraft.length === 1 ? aircraft[0].equipment_id : '',
      takeoffLocal: toLocalInput(new Date(now.getTime() - 30 * 60_000)),
      landedLocal: toLocalInput(now),
    });
    setAdding(true);
    setError(null);
    setMessage(null);
    setAnomalyLogged(false);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = validateFlight(draft);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const { error: saveError } = await supabase.rpc('log_job_flight', flightRpcArgs(jobId, draft));
    setBusy(false);
    if (saveError) return setError(saveError.message);
    setAnomalyLogged(draft.hadAnomaly);
    setMessage('Flight logged.');
    setAdding(false);
    await load();
  }

  async function voidFlight(flightId: string) {
    if (!voidReason.trim()) return setError('Give a reason for voiding the flight.');
    setBusy(true);
    setError(null);
    const { error: voidError } = await supabase.rpc('void_job_flight', { target_flight_id: flightId, reason: voidReason.trim() });
    setBusy(false);
    if (voidError) return setError(voidError.message);
    setVoidingId('');
    setVoidReason('');
    setMessage('Flight voided. It stays on record but no longer counts toward hours.');
    await load();
  }

  const input = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm';

  return (
    <div id="flight-log" className="scroll-mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-brand-900">Flight Log</h2>
          <p className="mt-1 text-sm text-slate-600">Record each flight: pilot, aircraft, takeoff and landing, and anything unusual. Flight hours roll up to each pilot and aircraft.</p>
          <span className="mt-3 inline-flex w-fit rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
            {activeFlights.length} {activeFlights.length === 1 ? 'flight' : 'flights'} · {formatDuration(totalMinutes)}
          </span>
        </div>
        <button type="button" className="min-h-11 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 disabled:bg-slate-100 disabled:text-slate-400"
          onClick={openForm} disabled={adding}>Log a Flight</button>
      </div>

      {pilots.length && aircraft.length ? (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
          <p className="font-semibold text-slate-800">Pilot qualifications for this job</p>
          <ul className="mt-2 space-y-1">
            {pilots.flatMap((pilot) => aircraft.map((row) => {
              const equipment = row.equipment;
              if (!equipment) return null;
              const qualification = activeQualification(qualifications, pilot.id, equipment.aircraft_class);
              const wind = effectiveWindLimit(equipment.maximum_wind_speed_mph, qualification?.max_wind_mph);
              const key = `${pilot.id}-${row.equipment_id}`;
              if (!equipment.aircraft_class) {
                return <li key={key} className="text-amber-800">{pilot.name} · {equipment.name}: set the aircraft class in <Link className="underline" to="/equipment">Equipment</Link> to check qualifications.</li>;
              }
              if (!qualification) {
                return <li key={key} className="text-amber-800">{pilot.name} · {equipment.name}: no {equipment.aircraft_class} qualification on file.</li>;
              }
              return (
                <li key={key} className="text-slate-700">
                  {pilot.name} · {equipment.name}: <b>{qualification.tier}</b> on {equipment.aircraft_class}
                  {qualification.tier === 'Supervised' ? <span className="text-amber-800"> — needs a Qualified or Senior pilot present</span> : null}
                  {wind ? ` · wind limit ${wind} mph` : ''}
                </li>
              );
            }))}
          </ul>
        </div>
      ) : null}

      {message ? <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}
      {anomalyLogged ? (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You logged an anomaly. If anyone was hurt or property was damaged, add a <a className="font-semibold underline" href="#safety-events">Safety Event</a>;
          otherwise consider a <Link className="font-semibold underline" to={`/sms/report?job=${jobId}`}>quick safety report</Link> so the team learns from it.
        </p>
      ) : null}
      {error ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}

      {adding ? (
        <form className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" onSubmit={save} noValidate>
          <label className="block text-sm font-medium text-slate-700">Pilot
            <select className={input} value={draft.pilotPersonnelId} onChange={(event) => setDraft({ ...draft, pilotPersonnelId: event.target.value })}>
              <option value="">Choose the pilot</option>
              {people.map((person) => <option key={person.id} value={person.id}>{person.name}{person.isRpic ? ' (RPIC)' : ''}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">Aircraft
            <select className={input} value={draft.aircraftEquipmentId} onChange={(event) => setDraft({ ...draft, aircraftEquipmentId: event.target.value })}>
              <option value="">Choose the aircraft</option>
              {aircraft.map((row) => <option key={row.equipment_id} value={row.equipment_id}>{row.equipment?.name}</option>)}
            </select>
          </label>
          {!people.length || !aircraft.length ? <p className="text-sm text-amber-800 sm:col-span-2">Assign the crew and a drone to this job first.</p> : null}
          <label className="block text-sm font-medium text-slate-700">Takeoff
            <input type="datetime-local" className={input} value={draft.takeoffLocal} onChange={(event) => setDraft({ ...draft, takeoffLocal: event.target.value })} />
          </label>
          <label className="block text-sm font-medium text-slate-700">Landing
            <input type="datetime-local" className={input} value={draft.landedLocal} onChange={(event) => setDraft({ ...draft, landedLocal: event.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700 sm:col-span-2">
            <input type="checkbox" checked={draft.hadAnomaly} onChange={(event) => setDraft({ ...draft, hadAnomaly: event.target.checked })} />
            Something unusual happened (warning, fly-away, lost link, hard landing, equipment fault)
          </label>
          {draft.hadAnomaly ? (
            <label className="block text-sm font-medium text-slate-700 sm:col-span-2">What happened?
              <textarea className={`${input} min-h-16`} value={draft.anomalyDescription} maxLength={2000} onChange={(event) => setDraft({ ...draft, anomalyDescription: event.target.value })} />
            </label>
          ) : null}
          <label className="block text-sm font-medium text-slate-700 sm:col-span-2">Notes <span className="font-normal text-slate-500">(optional)</span>
            <input className={input} value={draft.notes} maxLength={2000} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder="Battery used, area flown, payload" />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400" disabled={busy}>{busy ? 'Saving…' : 'Save Flight'}</button>
            <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700" onClick={() => { setAdding(false); setError(null); }}>Cancel</button>
          </div>
        </form>
      ) : null}

      <div className="mt-4 space-y-2">
        {flights.length ? flights.map((flight) => {
          const canVoid = !flight.voided_at && (canReview || flight.logged_by === session?.user.id);
          return (
            <article key={flight.id} className={`rounded-lg border p-3 text-sm ${flight.voided_at ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-slate-200 bg-white'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className={flight.voided_at ? 'line-through' : 'text-slate-900'}>
                  Flight {flight.flight_number} · {nameOf(flight)} · {aircraftName(flight)}
                </b>
                <span className="text-xs text-slate-500">
                  {new Date(flight.takeoff_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {formatDuration(flight.duration_minutes)}
                </span>
              </div>
              {flight.had_anomaly ? <p className="mt-1 text-amber-800"><b>Anomaly:</b> {flight.anomaly_description}</p> : null}
              {flight.notes ? <p className="mt-1 text-slate-600">{flight.notes}</p> : null}
              {flight.voided_at ? <p className="mt-1 text-xs">Voided: {flight.void_reason}</p> : null}
              {canVoid && voidingId !== flight.id ? (
                <button type="button" className="mt-2 text-xs font-semibold text-red-700" onClick={() => { setVoidingId(flight.id); setVoidReason(''); setError(null); }}>Void this flight</button>
              ) : null}
              {voidingId === flight.id ? (
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" aria-label="Reason for voiding" placeholder="Why is this entry wrong?" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} />
                  <button type="button" className="min-h-10 rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700" disabled={busy} onClick={() => void voidFlight(flight.id)}>Void</button>
                  <button type="button" className="min-h-10 rounded-lg border border-slate-300 px-3 py-2 text-sm" onClick={() => setVoidingId('')}>Keep</button>
                </div>
              ) : null}
            </article>
          );
        }) : <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">No flights logged yet.</p>}
      </div>
    </div>
  );
}
