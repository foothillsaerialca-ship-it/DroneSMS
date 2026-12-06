/**
 * File purpose: Shows suggestions from the job's latest saved site brief inside the JHA Site Conditions and Airspace steps,
 * each with an Apply button.
 * Fallback/error behavior: nothing is changed until the operator applies a suggestion; with no saved brief the panel links to
 * the site brief page; a load failure shows a short note and leaves the JHA usable.
 * Known issues: suggestions reflect the brief's planning date, which the panel flags when it differs from the job's date.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadLatestBrief, type LatestBrief } from '../lib/site-brief-api';
import { formatInZone, formatPlanningDate } from '../lib/site-brief-format';
import { jhaSuggestions, type SuggestionField, type SuggestionStep } from '../lib/jha-suggestions';

export type LatestBriefState = { status: 'loading' } | { status: 'ready'; latest: LatestBrief | null } | { status: 'error'; message: string };

/** Loads the job's latest saved brief once, so switching JHA steps does not reload it. */
export function useLatestSiteBrief(jobId: string | null | undefined): LatestBriefState {
  const [state, setState] = useState<LatestBriefState>({ status: 'loading' });
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    void loadLatestBrief(jobId).then((result) => {
      if (cancelled) return;
      setState(result.error ? { status: 'error', message: result.error } : { status: 'ready', latest: result.latest });
    });
    return () => {
      cancelled = true;
    };
  }, [jobId]);
  return state;
}

type Props = {
  jobId: string;
  plannedDate: string | null | undefined;
  step: SuggestionStep;
  state: LatestBriefState;
  values: Record<SuggestionField, string>;
  onApply: (field: SuggestionField, value: string) => void;
  disabled: boolean;
};

const buttonClass = 'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-brand-700 bg-white px-3 py-2 text-sm font-medium text-brand-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9';

export function JhaSiteBriefSuggestions({ jobId, plannedDate, step, state, values, onApply, disabled }: Props) {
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

  const { brief, createdAt } = state.latest;
  const suggestions = jhaSuggestions(brief, step);
  const pending = suggestions.filter((item) => values[item.field] !== item.value);
  const dateMismatch = Boolean(plannedDate && plannedDate !== brief.planningDate);

  return (
    <section className="mb-5 rounded-lg border border-blue-200 bg-blue-50/40 p-3 sm:p-4" aria-label="Site brief suggestions">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-brand-900">Suggestions from the site brief</h3>
          <p className="mt-1 text-xs text-slate-600">
            Saved {formatInZone(createdAt, brief.timeZone)} for {formatPlanningDate(brief.planningDate)}. Review each value before applying it; nothing changes until you apply it and save the JHA. Open the {briefLink}.
          </p>
        </div>
        {pending.length > 1 ? (
          <button type="button" className={buttonClass} disabled={disabled} onClick={() => pending.forEach((item) => onApply(item.field, item.value))}>Apply all ({pending.length})</button>
        ) : null}
      </div>

      {dateMismatch ? (
        <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" role="note">
          This brief is for {formatPlanningDate(brief.planningDate)}, but the job is planned for {formatPlanningDate(plannedDate ?? '')}. Run a new site brief for the flight date before relying on weather values.
        </p>
      ) : null}

      {suggestions.length ? (
        <ul className="mt-3 divide-y divide-blue-100">
          {suggestions.map((item) => {
            const applied = values[item.field] === item.value;
            return (
              <li key={item.field} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-start sm:justify-between" aria-label={`Suggestion for ${item.label}`}>
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-slate-800">{item.label}: <span className="font-semibold text-brand-900">{item.value}</span></p>
                  <p className="text-xs text-slate-600">{item.note}</p>
                  {!applied && values[item.field] ? <p className="text-xs text-slate-500">Current: {values[item.field]}</p> : null}
                </div>
                {applied ? (
                  <span className="inline-flex w-fit items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">Applied</span>
                ) : (
                  <button type="button" className={buttonClass} disabled={disabled} onClick={() => onApply(item.field, item.value)} aria-label={`Apply ${item.label}: ${item.value}`}>Apply</button>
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
