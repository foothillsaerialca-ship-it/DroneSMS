/**
 * File purpose: Shows suggestions from the job's latest saved site brief inside the JHA Site Conditions and Airspace steps,
 * each with an Apply button, flags a brief that needs refreshing, and refreshes it with one button.
 * Fallback/error behavior: nothing is changed until the operator applies a suggestion; a refresh only replaces the
 * suggestions, marking the ones that changed; with no saved brief the panel links to the site brief page; a load or refresh
 * failure shows a short note and leaves the JHA usable.
 * Known issues: a refresh uses the job's current address and planned date, which may differ from the earlier brief.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadLatestBrief, runSiteBrief, type LatestBrief } from '../lib/site-brief-api';
import { briefFreshness, recordFromBrief, refreshRequest, type FreshnessJob } from '../lib/brief-freshness';
import { formatInZone, formatPlanningDate, localToday } from '../lib/site-brief-format';
import { jhaSuggestions, type SuggestionField, type SuggestionStep } from '../lib/jha-suggestions';

export type LatestBriefState =
  | { status: 'loading' }
  | { status: 'ready'; latest: LatestBrief | null; previous: LatestBrief | null }
  | { status: 'error'; message: string };

/** Loads the job's latest saved brief once, so switching JHA steps does not reload it; `replace` installs a refreshed brief. */
export function useLatestSiteBrief(jobId: string | null | undefined) {
  const [state, setState] = useState<LatestBriefState>({ status: 'loading' });
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    void loadLatestBrief(jobId).then((result) => {
      if (cancelled) return;
      setState(result.error ? { status: 'error', message: result.error } : { status: 'ready', latest: result.latest, previous: null });
    });
    return () => {
      cancelled = true;
    };
  }, [jobId]);
  const replace = useCallback((latest: LatestBrief) => {
    setState((current) => ({ status: 'ready', latest, previous: current.status === 'ready' ? current.latest : null }));
  }, []);
  return { state, replace };
}

type Props = {
  jobId: string;
  job: FreshnessJob;
  step: SuggestionStep;
  state: LatestBriefState;
  onRefreshed: (latest: LatestBrief) => void;
  values: Record<SuggestionField, string>;
  onApply: (field: SuggestionField, value: string) => void;
  disabled: boolean;
};

const buttonClass = 'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-brand-700 bg-white px-3 py-2 text-sm font-medium text-brand-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9';
const primaryButtonClass = 'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg bg-brand-700 px-3 py-2 text-sm font-medium text-white transition hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9';

export function JhaSiteBriefSuggestions({ jobId, job, step, state, onRefreshed, values, onApply, disabled }: Props) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const briefLink = <Link className="font-medium text-brand-700 underline" to={`/jobs/${jobId}/site-intel`}>site brief</Link>;
  if (state.status === 'loading') return null;
  if (state.status === 'error') return <p className="mb-4 text-xs text-slate-500">{state.message}</p>;
  if (!state.latest) {
    return (
      <p className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        Run a {briefLink} for this job to get suggested values for these fields from FAA and NWS data.
      </p>
    );
  }

  const latest = state.latest;
  const { brief } = latest;
  const record = recordFromBrief(brief, latest.createdAt, latest.requestedAddress, latest.obstacleRadiusNm);
  const freshness = briefFreshness(record, job, Date.now());
  const suggestions = jhaSuggestions(brief, step);
  const previousValues = state.previous ? new Map(jhaSuggestions(state.previous.brief, step).map((item) => [item.field, item.value])) : null;
  const pending = suggestions.filter((item) => values[item.field] !== item.value);

  async function refresh() {
    setIsRefreshing(true);
    setRefreshNote(null);
    const request = refreshRequest(record, job, localToday());
    const result = await runSiteBrief({ jobId, ...request, refresh: true });
    setIsRefreshing(false);
    if (!result.ok) {
      setRefreshNote({ tone: 'error', text: result.error });
      return;
    }
    onRefreshed({
      id: result.snapshot?.id ?? null,
      createdAt: result.snapshot?.createdAt ?? result.brief.generatedAt,
      brief: result.brief,
      requestedAddress: request.address ?? null,
      obstacleRadiusNm: request.obstacleRadiusNm
    });
    setRefreshNote(result.snapshot
      ? { tone: 'info', text: 'Brief refreshed. Review the suggestions; changed values are marked.' }
      : { tone: 'info', text: `Brief refreshed but not saved: ${result.snapshotError ?? 'it could not be saved to this job.'}` });
  }

  return (
    <section className="mb-5 rounded-lg border border-blue-200 bg-blue-50/40 p-3 sm:p-4" aria-label="Site brief suggestions">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-brand-900">Suggestions from the site brief</h3>
          <p className="mt-1 text-xs text-slate-600">
            Run {formatInZone(latest.createdAt, brief.timeZone)} for {formatPlanningDate(brief.planningDate)}. Review each value before applying it; nothing changes until you apply it and save the JHA. Open the {briefLink}.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" className={freshness.stale ? primaryButtonClass : buttonClass} disabled={disabled || isRefreshing} onClick={() => void refresh()}>
            {isRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          {pending.length > 1 ? (
            <button type="button" className={buttonClass} disabled={disabled || isRefreshing} onClick={() => pending.forEach((item) => onApply(item.field, item.value))}>Apply all ({pending.length})</button>
          ) : null}
        </div>
      </div>

      {freshness.stale ? (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" role="note" aria-label="Brief needs refresh">
          <p className="font-semibold">This brief needs a refresh before you rely on it:</p>
          <ul className="mt-1 list-disc pl-4">
            {freshness.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        </div>
      ) : null}

      {refreshNote ? (
        <p className={`mt-3 rounded-md border p-2 text-xs ${refreshNote.tone === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-blue-200 bg-white text-slate-700'}`} role={refreshNote.tone === 'error' ? 'alert' : 'status'}>
          {refreshNote.text}
        </p>
      ) : null}

      {suggestions.length ? (
        <ul className="mt-3 divide-y divide-blue-100">
          {suggestions.map((item) => {
            const applied = values[item.field] === item.value;
            const before = previousValues?.get(item.field);
            const changed = previousValues !== null && before !== item.value;
            return (
              <li key={item.field} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-start sm:justify-between" aria-label={`Suggestion for ${item.label}`}>
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-slate-800">
                    {item.label}: <span className="font-semibold text-brand-900">{item.value}</span>
                    {changed ? <span className="ml-2 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">Changed</span> : null}
                  </p>
                  <p className="text-xs text-slate-600">{item.note}</p>
                  {changed && before !== undefined ? <p className="text-xs text-amber-900">Previous brief: {before}</p> : null}
                  {!applied && values[item.field] ? <p className="text-xs text-slate-500">Current: {values[item.field]}</p> : null}
                </div>
                {applied ? (
                  <span className="inline-flex w-fit items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">Applied</span>
                ) : (
                  <button type="button" className={buttonClass} disabled={disabled || isRefreshing} onClick={() => onApply(item.field, item.value)} aria-label={`Apply ${item.label}: ${item.value}`}>Apply</button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-slate-600">The brief has no suggestions for this step{step === 'airspace' ? ' because it could not determine the airspace' : ' because weather data was unavailable'}. Fill these fields manually.</p>
      )}
    </section>
  );
}
