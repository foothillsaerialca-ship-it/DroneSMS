/**
 * File purpose: Gives Safety Managers the queue of quick safety reports with acknowledge and close actions.
 * Fallback/error behavior: Members who are not reviewers see only their own named reports through RLS, so the queue explains where to report instead.
 * Known limitation: Investigation details and corrective actions are recorded separately (Phase 1 corrective-action work).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { contributingFactorOptions } from '../lib/corrective-actions';
import { excerpt, formatSafetyReportNumber, openSafetyReportStatuses } from '../lib/safety-reports';
import { CorrectiveActionsPanel } from './corrective-actions';

type SafetyReport = {
  id: string;
  report_number: number;
  report_type: string;
  what_happened: string;
  what_we_should_know: string;
  hazard_categories: string[];
  occurred_on: string | null;
  job_id: string | null;
  location_description: string | null;
  is_anonymous: boolean;
  reporter_user_id: string | null;
  status: string;
  acknowledgment_message: string | null;
  acknowledged_at: string | null;
  closure_summary: string | null;
  closed_at: string | null;
  root_cause: string | null;
  contributing_factors: string[];
  created_at: string;
  jobs: { name: string } | null;
};

const reportColumns = 'id,report_number,report_type,what_happened,what_we_should_know,hazard_categories,occurred_on,job_id,location_description,is_anonymous,reporter_user_id,status,acknowledgment_message,acknowledged_at,closure_summary,closed_at,root_cause,contributing_factors,created_at,jobs(name)';
const CLOSED_PAGE_SIZE = 100;

export function SafetyReportsArea({ organizationId, canReview }: { organizationId: string; canReview: boolean }) {
  const [openReports, setOpenReports] = useState<SafetyReport[]>([]);
  const [closedReports, setClosedReports] = useState<SafetyReport[]>([]);
  const [hasMoreClosed, setHasMoreClosed] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [response, setResponse] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [factors, setFactors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Problems with the open report's own buttons, shown beside them so they are not off screen. */
  const [detailError, setDetailError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Open reports are always loaded in full so none can fall out of the queue; closed history is paged.
  const load = useCallback(async () => {
    if (!organizationId || !canReview) return;
    const { data, error: loadError } = await supabase
      .from('safety_reports')
      .select(reportColumns)
      .eq('organization_id', organizationId)
      .in('status', [...openSafetyReportStatuses])
      .order('created_at', { ascending: false });
    if (loadError) return setError(loadError.message);
    setOpenReports((data || []) as unknown as SafetyReport[]);
  }, [organizationId, canReview]);

  const loadClosed = useCallback(async (offset: number) => {
    if (!organizationId || !canReview) return;
    const { data, error: loadError } = await supabase
      .from('safety_reports')
      .select(reportColumns)
      .eq('organization_id', organizationId)
      .eq('status', 'Closed')
      .order('closed_at', { ascending: false })
      .range(offset, offset + CLOSED_PAGE_SIZE - 1);
    if (loadError) return setError(loadError.message);
    const page = (data || []) as unknown as SafetyReport[];
    setClosedReports((current) => offset === 0 ? page : [...current, ...page]);
    setHasMoreClosed(page.length === CLOSED_PAGE_SIZE);
  }, [organizationId, canReview]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (showClosed) void loadClosed(0); }, [showClosed, loadClosed]);

  async function reload() {
    await load();
    if (showClosed) await loadClosed(0);
  }

  const visible = useMemo(() => showClosed ? [...openReports, ...closedReports] : openReports, [openReports, closedReports, showClosed]);
  const selected = visible.find((report) => report.id === selectedId) || null;
  const newCount = openReports.filter((report) => report.status === 'New').length;

  function select(report: SafetyReport) {
    setSelectedId(report.id === selectedId ? '' : report.id);
    setResponse('');
    setRootCause(report.root_cause || '');
    setFactors(report.contributing_factors || []);
    setError(null);
    setDetailError(null);
    setMessage(null);
  }

  async function act(kind: 'acknowledge' | 'close') {
    if (!selected) return;
    if (!response.trim()) return setDetailError(kind === 'acknowledge' ? 'Write an acknowledgment for the reporter.' : 'Summarize what was done before closing the report.');
    setBusy(true);
    setDetailError(null);
    const { error: actionError } = kind === 'acknowledge'
      ? await supabase.rpc('acknowledge_safety_report', { target_report_id: selected.id, message: response.trim() })
      : await supabase.rpc('close_safety_report', { target_report_id: selected.id, summary: response.trim() });
    setBusy(false);
    if (actionError) return setDetailError(actionError.message);
    setMessage(`${formatSafetyReportNumber(selected.report_number)} ${kind === 'acknowledge' ? 'acknowledged' : 'closed'}.`);
    setResponse('');
    await reload();
  }

  async function saveInvestigation() {
    if (!selected) return;
    setBusy(true);
    setDetailError(null);
    const { error: saveError } = await supabase.rpc('record_safety_report_investigation', {
      target_report_id: selected.id, root_cause_value: rootCause.trim() || undefined, contributing_factors_value: factors,
    });
    setBusy(false);
    if (saveError) return setDetailError(saveError.message);
    setMessage(`Investigation saved for ${formatSafetyReportNumber(selected.report_number)}.`);
    await reload();
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-brand-900">Safety Reports</h2>
          <p className="mt-1 text-sm text-slate-600">Near misses, hazards, and concerns reported by the team. Acknowledge each one so the reporter knows it was heard.</p>
        </div>
        <Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 text-sm font-semibold text-brand-700" to="/sms/report">Report a Safety Issue</Link>
      </div>

      {!canReview ? (
        <p className="mt-4 text-sm text-slate-600">The Safety Manager reviews reports. You can send a report and follow the ones you sent from the <Link className="font-semibold text-brand-700 underline" to="/sms/report">reporting page</Link>.</p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-slate-600">{newCount ? <b className="text-amber-800">{newCount} waiting for acknowledgment</b> : 'No reports waiting for acknowledgment.'}</p>
            <label className="inline-flex items-center gap-2 text-slate-700"><input type="checkbox" checked={showClosed} onChange={(event) => setShowClosed(event.target.checked)} /> Show closed</label>
          </div>
          {error ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
          {message ? <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}
          <ul className="mt-3 space-y-2">
            {visible.length ? visible.map((report) => (
              <li key={report.id} className="rounded-lg border border-slate-200">
                <button type="button" className="flex w-full flex-col gap-1 p-3 text-left text-sm" onClick={() => select(report)} aria-expanded={report.id === selectedId}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <b className="text-slate-900">{formatSafetyReportNumber(report.report_number)} · {report.report_type}</b>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${report.status === 'New' ? 'bg-amber-100 text-amber-900' : report.status === 'Closed' ? 'bg-slate-100 text-slate-600' : 'bg-brand-50 text-brand-800'}`}>{report.status}</span>
                  </span>
                  <span className="text-slate-700">{excerpt(report.what_happened)}</span>
                  <span className="text-xs text-slate-500">{new Date(report.created_at).toLocaleDateString()} · {report.is_anonymous ? 'Anonymous' : 'Named reporter'}{report.jobs?.name ? ` · ${report.jobs.name}` : ''}</span>
                </button>
                {report.id === selectedId ? (
                  <div className="space-y-3 border-t border-slate-200 p-3 text-sm">
                    <dl className="grid gap-2 sm:grid-cols-2">
                      <div className="sm:col-span-2"><dt className="font-semibold text-slate-800">What happened</dt><dd className="whitespace-pre-wrap text-slate-700">{report.what_happened}</dd></div>
                      <div className="sm:col-span-2"><dt className="font-semibold text-slate-800">What we should know</dt><dd className="whitespace-pre-wrap text-slate-700">{report.what_we_should_know}</dd></div>
                      <div><dt className="font-semibold text-slate-800">Categories</dt><dd className="text-slate-700">{report.hazard_categories.length ? report.hazard_categories.join(', ') : 'None selected'}</dd></div>
                      <div><dt className="font-semibold text-slate-800">Date</dt><dd className="text-slate-700">{report.occurred_on || 'Not given'}</dd></div>
                      <div><dt className="font-semibold text-slate-800">Job</dt><dd className="text-slate-700">{report.job_id ? <Link className="text-brand-700 underline" to={`/jobs/${report.job_id}/hub`}>{report.jobs?.name || 'Open job'}</Link> : 'Not tied to a job'}</dd></div>
                      <div><dt className="font-semibold text-slate-800">Location</dt><dd className="text-slate-700">{report.location_description || 'Not given'}</dd></div>
                    </dl>
                    {report.acknowledgment_message ? <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Acknowledgment:</b> {report.acknowledgment_message}</p> : null}
                    {report.closure_summary ? <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Closure summary:</b> {report.closure_summary}</p> : null}
                    {report.status === 'Acknowledged' || report.status === 'Investigating' ? (
                      <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3">
                        <legend className="px-1 font-semibold text-slate-800">Investigation</legend>
                        <label className="block font-medium text-slate-700">
                          Root cause
                          <span className="block text-xs font-normal text-slate-500">Why did this happen? Look past the individual to the conditions that allowed it.</span>
                          <textarea className="mt-1 min-h-16 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={rootCause} onChange={(event) => setRootCause(event.target.value)} />
                        </label>
                        <div className="flex flex-wrap gap-2" role="group" aria-label="Contributing factors">
                          {contributingFactorOptions.map((factor) => (
                            <label key={factor} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700">
                              <input type="checkbox" checked={factors.includes(factor)} onChange={() => setFactors(factors.includes(factor) ? factors.filter((item) => item !== factor) : [...factors, factor])} />
                              {factor}
                            </label>
                          ))}
                        </div>
                        <button type="button" className="min-h-11 rounded-lg border border-brand-700 px-4 py-2 text-sm font-semibold text-brand-700" disabled={busy} onClick={() => void saveInvestigation()}>Save Investigation</button>
                      </fieldset>
                    ) : report.root_cause || report.contributing_factors.length ? (
                      <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Root cause:</b> {report.root_cause || 'Not recorded'}{report.contributing_factors.length ? ` · Contributing factors: ${report.contributing_factors.join(', ')}` : ''}</p>
                    ) : null}
                    {report.status !== 'New' ? (
                      <CorrectiveActionsPanel sourceType="Safety Report" sourceRecordId={report.id} canReview={canReview} canAdd={report.status !== 'Closed'} onChanged={() => void reload()} />
                    ) : null}
                    {detailError ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{detailError}</p> : null}
                    {report.status !== 'Closed' ? (
                      <div className="space-y-2">
                        <label className="block font-medium text-slate-700">
                          {report.status === 'New' ? 'Acknowledgment to the reporter' : 'Closure summary — what was done'}
                          {report.status === 'New' && report.is_anonymous ? <span className="block text-xs font-normal text-slate-500">This report is anonymous; the acknowledgment is kept on the record but cannot reach the reporter.</span> : null}
                          <textarea className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={response} onChange={(event) => setResponse(event.target.value)} />
                        </label>
                        <button type="button" className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400" disabled={busy} onClick={() => void act(report.status === 'New' ? 'acknowledge' : 'close')}>
                          {busy ? 'Saving...' : report.status === 'New' ? 'Acknowledge' : 'Close Report'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            )) : <li className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">{showClosed ? 'No safety reports yet.' : 'No open safety reports.'}</li>}
          </ul>
          {showClosed && hasMoreClosed ? <button type="button" className="mt-3 min-h-11 rounded-lg border border-brand-700 px-4 py-2 text-sm font-semibold text-brand-700" onClick={() => void loadClosed(closedReports.length)}>Load more closed reports</button> : null}
        </>
      )}
    </article>
  );
}
