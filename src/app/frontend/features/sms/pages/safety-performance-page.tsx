/**
 * File purpose: Safety objectives and safety performance indicators: rates per 100 flight hours overall, by aircraft,
 * and by service type for a chosen period, and whether each objective's target is being met.
 * Fallback/error behavior: Load and save failures are shown inline; rates without flight hours show "No data".
 * Known limitation: Who may change objectives is enforced by the database; editing controls are hidden only as a convenience.
 */
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { getCurrentOrganizationId } from '../../../lib/organization';
import { useAuth } from '../../auth/components/use-auth';
import { localToday } from '../../compliance/lib/authorizations';
import {
  defaultComparison,
  formatIndicatorValue,
  indicatorValue,
  objectiveComparisons,
  type ObjectiveDraft,
  objectiveIndicators,
  objectivePeriod,
  objectiveReviewPeriods,
  objectiveStatus,
  type PerformanceData,
  type PerformanceRow,
  type PerformanceSummary,
  performancePeriods,
  type SafetyObjective,
  summarizePerformance,
  validateObjective,
} from '../lib/safety-performance';

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6';
const statusTone = { Met: 'bg-emerald-100 text-emerald-900', 'Not met': 'bg-red-100 text-red-800', 'No data': 'bg-slate-100 text-slate-600' } as const;

const blankObjective: ObjectiveDraft = { id: null, title: '', indicator: objectiveIndicators[0], comparison: 'At most', target: '', period: 'Quarter', description: '' };

function rate(value: number | null) {
  return value === null ? '—' : String(value);
}

function IndicatorTable({ title, rows, note }: { title: string; rows: PerformanceRow[]; note?: string }) {
  return (
    <article className={card}>
      <h2 className="text-lg font-semibold text-brand-900">{title}</h2>
      {note ? <p className="mt-1 text-sm text-slate-600">{note}</p> : null}
      {rows.length === 0 ? <p className="mt-3 text-sm text-slate-500">No flights or events in this period.</p> : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr><th className="py-2 pr-2">{title.replace('By ', '')}</th><th className="pr-2">Flight hours</th><th className="pr-2">Flights</th><th className="pr-2">Events / 100 h</th><th className="pr-2">Near misses / 100 h</th><th>Anomalies / 100 h</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-slate-100">
                  <th scope="row" className="py-2 pr-2 font-medium text-slate-800">{row.label}</th>
                  <td className="pr-2">{row.flightHours}</td>
                  <td className="pr-2">{row.flights}</td>
                  <td className="pr-2">{rate(row.eventsPer100)} <span className="text-xs text-slate-500">({row.safetyEvents})</span></td>
                  <td className="pr-2">{rate(row.nearMissesPer100)} <span className="text-xs text-slate-500">({row.nearMisses})</span></td>
                  <td>{rate(row.anomaliesPer100)} <span className="text-xs text-slate-500">({row.anomalies})</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}

export function SafetyPerformancePage() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const today = localToday();
  const periods = useMemo(() => performancePeriods(today), [today]);
  const [periodKey, setPeriodKey] = useState(periods[0].key);
  const [summary, setSummary] = useState<PerformanceSummary | null>(null);
  const [objectiveSummaries, setObjectiveSummaries] = useState<Record<string, PerformanceSummary>>({});
  const [objectives, setObjectives] = useState<SafetyObjective[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [draft, setDraft] = useState<ObjectiveDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const period = periods.find((entry) => entry.key === periodKey) ?? periods[0];

  const fetchSummary = useCallback(async (start: string, end: string) => {
    const { data, error: rpcError } = await supabase.rpc('safety_performance_data', { period_start: start, period_end: end });
    if (rpcError) throw new Error(rpcError.message);
    return summarizePerformance(data as unknown as PerformanceData);
  }, []);

  const loadObjectives = useCallback(async () => {
    const organizationId = userId ? await getCurrentOrganizationId(userId).catch(() => null) : null;
    const [objectiveResult, managerResult] = await Promise.all([
      supabase.from('safety_objectives').select('id,title,description,indicator,comparison,target_value,review_period,retired_at').is('retired_at', null).order('created_at'),
      organizationId ? supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId }) : Promise.resolve({ data: false, error: null }),
    ]);
    if (objectiveResult.error) return setError(objectiveResult.error.message);
    const rows = (objectiveResult.data || []) as SafetyObjective[];
    setObjectives(rows);
    setCanManage(managerResult.data === true);
    try {
      const needed = [...new Set(rows.map((row) => row.review_period))];
      const entries = await Promise.all(needed.map(async (reviewPeriod) => {
        const range = objectivePeriod(reviewPeriod, today);
        return [reviewPeriod, await fetchSummary(range.start, range.end)] as const;
      }));
      setObjectiveSummaries(Object.fromEntries(entries));
    } catch (caught) {
      setError((caught as Error).message);
    }
  }, [userId, today, fetchSummary]);

  useEffect(() => { void loadObjectives(); }, [loadObjectives]);

  useEffect(() => {
    let active = true;
    setSummary(null);
    fetchSummary(period.start, period.end)
      .then((result) => { if (active) setSummary(result); })
      .catch((caught: Error) => { if (active) setError(caught.message); });
    return () => { active = false; };
  }, [period.start, period.end, fetchSummary]);

  async function saveObjective(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const problem = validateObjective(draft);
    if (problem) return setFormError(problem);
    setBusy(true);
    setFormError(null);
    const { error: saveError } = await supabase.rpc('save_safety_objective', {
      target_objective_id: draft.id as string,
      title_value: draft.title.trim(),
      indicator_value: draft.indicator,
      comparison_value: draft.comparison,
      target_value_value: Number(draft.target),
      review_period_value: draft.period,
      description_value: draft.description.trim() || undefined,
    });
    setBusy(false);
    if (saveError) return setFormError(saveError.message);
    setDraft(null);
    await loadObjectives();
  }

  async function retire(objective: SafetyObjective) {
    setBusy(true);
    const { error: retireError } = await supabase.rpc('retire_safety_objective', { target_objective_id: objective.id });
    setBusy(false);
    if (retireError) return setError(retireError.message);
    await loadObjectives();
  }

  const overall = summary?.overall;
  const tiles: Array<[string, string, string?]> = overall && summary ? [
    ['Flight hours', String(overall.flightHours), `${overall.flights} flights`],
    ['Safety events', String(overall.safetyEvents), `${rate(overall.eventsPer100)} per 100 h`],
    ['Near misses', String(overall.nearMisses), `${rate(overall.nearMissesPer100)} per 100 h`],
    ['Flight anomalies', String(overall.anomalies), `${rate(overall.anomaliesPer100)} per 100 h`],
    ['Safety reports', String(overall.reports), 'submitted'],
    ['Overdue corrective actions', String(summary.correctiveActions.overdue_now), 'today'],
    ['Corrective actions on time', summary.correctiveActions.onTimePercent === null ? '—' : `${summary.correctiveActions.onTimePercent}%`, `${summary.correctiveActions.completed_on_time} of ${summary.correctiveActions.due_in_period} due`],
  ] : [];

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700"><Link to="/sms">SMS Program</Link></p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">Safety Performance</h1>
        <p className="mt-2 text-sm text-slate-600">Safety performance indicators from the flight log, safety events, safety reports, and corrective actions, measured against the organization’s safety objectives.</p>
      </header>
      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}

      <article className={card} aria-label="Safety objectives">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Safety Objectives</h2>
          {canManage && !draft ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => { setFormError(null); setDraft(blankObjective); }}>+ Add objective</button> : null}
        </div>
        {draft ? (
          <form aria-label="Safety objective" className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={saveObjective} noValidate>
            <label className="block font-medium text-slate-700 sm:col-span-2">Objective<input className={input} value={draft.title} maxLength={200} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Indicator
              <select className={input} value={draft.indicator} onChange={(event) => setDraft({ ...draft, indicator: event.target.value, comparison: defaultComparison(event.target.value) })}>
                {objectiveIndicators.map((indicator) => <option key={indicator}>{indicator}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Target
              <span className="mt-1 flex gap-2">
                <select aria-label="Comparison" className="rounded-lg border border-slate-300 bg-white px-2 py-2" value={draft.comparison} onChange={(event) => setDraft({ ...draft, comparison: event.target.value })}>
                  {objectiveComparisons.map((comparison) => <option key={comparison}>{comparison}</option>)}
                </select>
                <input aria-label="Target value" type="number" min="0" step="0.1" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2" value={draft.target} onChange={(event) => setDraft({ ...draft, target: event.target.value })} />
              </span>
            </label>
            <label className="block font-medium text-slate-700">Measured over
              <select className={input} value={draft.period} onChange={(event) => setDraft({ ...draft, period: event.target.value })}>
                {objectiveReviewPeriods.map((reviewPeriod) => <option key={reviewPeriod} value={reviewPeriod}>{reviewPeriod === 'Quarter' ? 'The current quarter' : 'The current year'}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Why it matters<textarea className={input} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
            {formError ? <p className="text-red-700 sm:col-span-2" role="alert">{formError}</p> : null}
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{busy ? 'Saving...' : 'Save Objective'}</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-slate-700" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}
        {objectives.length === 0 ? <p className="mt-3 text-sm text-slate-500">No safety objectives yet.{canManage ? ' Add measurable targets, such as no more than 2 safety events per 100 flight hours.' : ''}</p> : (
          <ul className="mt-3 space-y-2">
            {objectives.map((objective) => {
              const objectiveSummary = objectiveSummaries[objective.review_period];
              const value = objectiveSummary ? indicatorValue(objective.indicator, objectiveSummary) : null;
              const status = objectiveSummary ? objectiveStatus(objective, value) : 'No data';
              const range = objectivePeriod(objective.review_period, today);
              return (
                <li key={objective.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">{objective.title}</p>
                      <p className="text-slate-600">{objective.indicator}: {objective.comparison.toLowerCase()} {formatIndicatorValue(objective.indicator, Number(objective.target_value))} · {range.label}: <strong>{formatIndicatorValue(objective.indicator, value)}</strong></p>
                      {objective.description ? <p className="mt-1 text-slate-500">{objective.description}</p> : null}
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusTone[status]}`}>{status}</span>
                  </div>
                  {canManage ? (
                    <div className="mt-2 flex gap-3 text-xs font-semibold">
                      <button type="button" className="text-brand-700" onClick={() => { setFormError(null); setDraft({ id: objective.id, title: objective.title, indicator: objective.indicator, comparison: objective.comparison, target: String(objective.target_value), period: objective.review_period, description: objective.description ?? '' }); }}>Edit</button>
                      <button type="button" className="text-slate-600" disabled={busy} onClick={() => void retire(objective)}>Retire</button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </article>

      <article className={card} aria-label="Safety performance indicators">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Indicators</h2>
          <label className="text-sm font-medium text-slate-700">Period
            <select className={input} value={periodKey} onChange={(event) => setPeriodKey(event.target.value)}>
              {periods.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
            </select>
          </label>
        </div>
        {!summary ? <p className="mt-3 text-sm text-slate-500">Loading indicators...</p> : (
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tiles.map(([label, value, detail]) => (
              <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <dt className="text-xs font-semibold uppercase text-slate-500">{label}</dt>
                <dd className="mt-1 text-xl font-semibold text-slate-900">{value}</dd>
                {detail ? <dd className="text-xs text-slate-500">{detail}</dd> : null}
              </div>
            ))}
          </dl>
        )}
      </article>
      {summary ? <>
        <IndicatorTable title="By aircraft" rows={summary.byAircraft} note="Safety events and near misses on a job count against every aircraft that flew that job." />
        <IndicatorTable title="By service type" rows={summary.byServiceType} />
      </> : null}
    </section>
  );
}
