/**
 * File purpose: Site brief page for a job (/jobs/:jobId/site-intel): runs the site-intel function for the job's site,
 * shows the brief, and lists the briefs saved to the job.
 * Fallback/error behavior: job, function and history failures show inline messages; a brief that could not be saved is
 * still shown with the reason; location access is optional.
 * Known issues: briefs are planning aids; the page repeats the function's disclaimer and manual checks.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '@frontend/lib/supabase';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { SiteBriefView } from '../components/site-brief-view';
import { listSavedBriefs, loadSavedBrief, runSiteBrief, type SavedBriefSummary, type SnapshotInfo } from '../lib/site-brief-api';
import { authorizationStyle, defaultPlanningDate, formatCoordinates, formatInZone, formatPlanningDate, localToday } from '../lib/site-brief-format';
import { briefFreshness, recordFromSummary, refreshRequest } from '../lib/brief-freshness';

type Job = { id: string; name: string; site_address: string | null; location: string | null; planned_date: string | null };
type LocationMode = 'address' | 'coordinates';
type Shown = { brief: SiteBrief; snapshot: SnapshotInfo | null; snapshotError: string | null; fromHistory: boolean };

const RADIUS_OPTIONS = [0.5, 1, 2, 3];
const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm';
const primaryButton = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-700 px-4 py-3 text-sm font-medium text-white transition hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0 sm:py-2';
const secondaryButton = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0 sm:py-2';

function parseCoordinate(value: string, limit: number) {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
}

export function SiteBriefPage() {
  const { jobId = '' } = useParams();
  const [job, setJob] = useState<Job | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [isLoadingJob, setIsLoadingJob] = useState(true);

  const [mode, setMode] = useState<LocationMode>('address');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [planningDate, setPlanningDate] = useState('');
  const [radius, setRadius] = useState(1);
  const [formError, setFormError] = useState<string | null>(null);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);

  const [history, setHistory] = useState<SavedBriefSummary[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const refreshHistory = useCallback(async () => {
    const result = await listSavedBriefs(jobId);
    setHistory(result.briefs);
    setHistoryError(result.error);
  }, [jobId]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setIsLoadingJob(true);
      const { data, error } = await supabase.from('jobs').select('id, name, site_address, location, planned_date').eq('id', jobId).maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        setJobError(error ? 'The job could not be loaded.' : 'Job not found, or you do not have access to it.');
        setIsLoadingJob(false);
        return;
      }
      const loaded = data as Job;
      setJob(loaded);
      setAddress(loaded.site_address?.trim() || loaded.location?.trim() || '');
      setPlanningDate(defaultPlanningDate(loaded.planned_date, localToday()));
      setIsLoadingJob(false);
      await refreshHistory();
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [jobId, refreshHistory]);

  function requestMyLocation() {
    setLocationMessage(null);
    if (!('geolocation' in navigator)) {
      setLocationMessage('This device cannot share its location. Enter an address or coordinates.');
      return;
    }
    setLocationMessage('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setMode('coordinates');
        setLatitude(position.coords.latitude.toFixed(6));
        setLongitude(position.coords.longitude.toFixed(6));
        setLocationMessage(`Using your current location (accurate to about ${Math.round(position.coords.accuracy)} m).`);
      },
      () => setLocationMessage('Location was not shared. Enter an address or coordinates instead.'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  async function runRequest(request: { address?: string; latitude?: number; longitude?: number; date?: string; obstacleRadiusNm: number }, refresh: boolean) {
    setIsRunning(true);
    const result = await runSiteBrief({ jobId, ...request, refresh });
    setIsRunning(false);
    if (!result.ok) {
      setRunError(result.error);
      return;
    }
    setShown({ brief: result.brief, snapshot: result.snapshot, snapshotError: result.snapshotError, fromHistory: false });
    if (result.snapshot && !result.snapshot.reused) await refreshHistory();
  }

  /** Refreshes the latest saved brief with the job's current address and date, and shows those settings in the form. */
  async function refreshLatest() {
    if (!job || !history[0]) return;
    setFormError(null);
    setRunError(null);
    const request = refreshRequest(recordFromSummary(history[0]), job, localToday());
    if (request.address !== undefined) {
      setMode('address');
      setAddress(request.address);
    } else {
      setMode('coordinates');
      setLatitude(String(request.latitude));
      setLongitude(String(request.longitude));
    }
    setPlanningDate(request.date ?? '');
    setRadius(request.obstacleRadiusNm);
    await runRequest(request, true);
  }

  async function run(refresh: boolean) {
    setFormError(null);
    setRunError(null);
    let location: { address?: string; latitude?: number; longitude?: number };
    if (mode === 'address') {
      if (address.trim().length < 5) {
        setFormError('Enter the site address, including the city and state.');
        return;
      }
      location = { address: address.trim() };
    } else {
      const lat = parseCoordinate(latitude, 90);
      const lon = parseCoordinate(longitude, 180);
      if (lat === null || lon === null) {
        setFormError('Enter a latitude from -90 to 90 and a longitude from -180 to 180.');
        return;
      }
      location = { latitude: lat, longitude: lon };
    }

    await runRequest({ ...location, date: planningDate || undefined, obstacleRadiusNm: radius }, refresh);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(false);
  }

  async function openSaved(summary: SavedBriefSummary) {
    setOpeningId(summary.id);
    setRunError(null);
    const result = await loadSavedBrief(summary.id);
    setOpeningId(null);
    if (!result.brief) {
      setRunError(result.error);
      return;
    }
    // Load the saved brief's own location, date and radius into the form, so "Get fresh data" reruns this brief.
    setMode('coordinates');
    setLatitude(String(summary.latitude));
    setLongitude(String(summary.longitude));
    setPlanningDate(summary.planning_date);
    setRadius(Number(summary.obstacle_radius_nm));
    setFormError(null);
    setLocationMessage(`Showing the location and settings of the saved brief${summary.matched_address ? ` for ${summary.matched_address}` : ''}.`);
    setShown({ brief: result.brief, snapshot: { id: summary.id, createdAt: summary.created_at, reused: true }, snapshotError: null, fromHistory: true });
  }

  const latestFreshness = job && history[0] ? briefFreshness(recordFromSummary(history[0]), job, Date.now()) : null;

  if (isLoadingJob) {
    return <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">Loading job…</section>;
  }
  if (!job) {
    return (
      <section className="space-y-4">
        <Link className="text-sm font-medium text-brand-700 hover:text-brand-900" to="/jobs">Back to jobs</Link>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <h1 className="text-base font-semibold text-red-800">Unable to load site brief</h1>
          <p className="mt-1 text-sm text-red-700">{jobError}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <Link className="text-sm font-medium text-brand-700 hover:text-brand-900" to={`/jobs/${job.id}`}>Back to job</Link>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <p className="text-sm font-medium text-slate-500">Site Brief</p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">{job.name}</h1>
        <p className="mt-2 text-sm text-slate-600">
          Airspace, LAANC grid, restrictions, obstacles, nearby airports, weather, sun times and Kp index for the job site, from public FAA, NWS and NOAA data.
          It is a planning aid, not an FAA authorization.
        </p>

        <form className="mt-4 space-y-4" onSubmit={handleSubmit} aria-label="Site brief request" noValidate>
          <fieldset>
            <legend className="text-sm font-medium text-slate-700">Site location</legend>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Location type">
              {(['address', 'coordinates'] as const).map((option) => (
                <label key={option} className={`inline-flex min-h-11 cursor-pointer items-center rounded-lg border px-3 text-sm sm:min-h-9 ${mode === option ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                  <input className="sr-only" type="radio" name="location-mode" value={option} checked={mode === option} onChange={() => setMode(option)} />
                  {option === 'address' ? 'Address' : 'Coordinates'}
                </label>
              ))}
              <button type="button" className={secondaryButton} onClick={requestMyLocation} disabled={isRunning}>Use my location</button>
            </div>
            {locationMessage ? <p className="mt-2 text-xs text-slate-600" role="status">{locationMessage}</p> : null}
          </fieldset>

          {mode === 'address' ? (
            <label className="block text-sm font-medium text-slate-700">
              Site address
              <input className={inputClass} type="text" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="650 Capitol Mall, Sacramento, CA 95814" autoComplete="street-address" disabled={isRunning} />
            </label>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-slate-700">
                Latitude
                <input className={inputClass} type="text" inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.target.value)} placeholder="38.578163" disabled={isRunning} />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Longitude
                <input className={inputClass} type="text" inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.target.value)} placeholder="-121.499555" disabled={isRunning} />
              </label>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">
                Planned flight date
                <input className={inputClass} type="date" value={planningDate} onChange={(event) => setPlanningDate(event.target.value)} disabled={isRunning} aria-describedby="site-brief-date-hint" />
              </label>
              <p id="site-brief-date-hint" className="mt-1 text-xs text-slate-500">Leave blank for today at the site. The hourly forecast reaches about seven days ahead.</p>
            </div>
            <label className="block text-sm font-medium text-slate-700">
              Obstacle search radius
              <select className={`${inputClass} bg-white`} value={radius} onChange={(event) => setRadius(Number(event.target.value))} disabled={isRunning}>
                {(RADIUS_OPTIONS.includes(radius) ? RADIUS_OPTIONS : [...RADIUS_OPTIONS, radius].sort((a, b) => a - b)).map((option) => <option key={option} value={option}>{option} nm</option>)}
              </select>
            </label>
          </div>

          {formError ? <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{formError}</p> : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="submit" className={primaryButton} disabled={isRunning}>{isRunning ? 'Running brief…' : 'Run site brief'}</button>
          </div>
        </form>
      </div>

      {latestFreshness?.stale ? (
        <div className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 sm:flex-row sm:items-start sm:justify-between" role="note" aria-label="Brief needs refresh">
          <div>
            <p className="font-semibold">The latest saved brief needs a refresh:</p>
            <ul className="mt-1 list-disc pl-5">{latestFreshness.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          </div>
          <button type="button" className={primaryButton} onClick={() => void refreshLatest()} disabled={isRunning}>{isRunning ? 'Refreshing…' : 'Refresh'}</button>
        </div>
      ) : null}

      {runError ? <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{runError}</p> : null}

      {shown ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-700 shadow-sm sm:flex-row sm:items-center sm:justify-between" role="status">
            <span>
              {shown.fromHistory
                ? `Saved brief from ${formatInZone(shown.snapshot?.createdAt, shown.brief.timeZone)}.`
                : shown.snapshot?.reused
                  ? `Showing the brief saved ${formatInZone(shown.snapshot.createdAt, shown.brief.timeZone)} for this request.`
                  : shown.snapshot
                    ? 'Brief saved to this job.'
                    : `Brief not saved: ${shown.snapshotError ?? 'it could not be saved to this job.'}`}
            </span>
            {shown.snapshot?.reused || shown.fromHistory ? (
              <button type="button" className={secondaryButton} onClick={() => void run(true)} disabled={isRunning}>Get fresh data</button>
            ) : null}
          </div>
          <SiteBriefView brief={shown.brief} />
        </div>
      ) : null}

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="Saved briefs">
        <h2 className="text-base font-semibold text-brand-900">Saved briefs for this job</h2>
        {historyError ? <p className="mt-2 text-sm text-red-700">{historyError}</p> : null}
        {!historyError && !history.length ? <p className="mt-2 text-sm text-slate-600">No briefs saved yet. Run a site brief to save one.</p> : null}
        {history.length ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {history.map((summary) => {
              const style = authorizationStyle(summary.authorization_status);
              return (
                <li key={summary.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-sm">
                    <p className="font-medium text-slate-800">{formatInZone(summary.created_at, summary.time_zone)}</p>
                    <p className="text-slate-600">
                      {summary.matched_address ?? formatCoordinates(summary.latitude, summary.longitude)} · for {formatPlanningDate(summary.planning_date)} · {summary.obstacle_radius_nm} nm
                    </p>
                    <span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${style.className}`}>{style.label}</span>
                  </div>
                  <button type="button" className={secondaryButton} onClick={() => void openSaved(summary)} disabled={openingId !== null}>
                    {openingId === summary.id ? 'Opening…' : 'View'}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
    </section>
  );
}
