/**
 * File purpose: Lets any organization member quickly report a near miss, hazard, or safety concern, optionally anonymously, and follow their own named reports.
 * Fallback/error behavior: Validation and database errors are shown inline without clearing the draft; list failures leave the form usable.
 * Known limitation: Anonymous reports cannot be followed after submission because no reporter identity is stored.
 */
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../auth/components/use-auth';
import {
  blankSafetyReport,
  describeStatusForReporter,
  excerpt,
  formatSafetyReportNumber,
  safetyReportCategories,
  safetyReportRpcArgs,
  safetyReportTypes,
  type SafetyReportDraft,
  validateSafetyReport,
} from '../lib/safety-reports';

type JobOption = { id: string; name: string; planned_date: string | null };
type OwnReport = {
  id: string;
  report_number: number;
  report_type: string;
  what_happened: string;
  status: string;
  acknowledgment_message: string | null;
  closure_summary: string | null;
  created_at: string;
};
type Submitted = { reportNumber: number; anonymous: boolean };

const typeHelp: Record<string, string> = {
  'Near Miss': 'Something almost went wrong.',
  Hazard: 'A condition that could cause harm.',
  'Safety Concern': 'A procedure, habit, or situation that worries you.',
};

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function SafetyReportPage() {
  const { session } = useAuth();
  const [searchParams] = useSearchParams();
  const [draft, setDraft] = useState<SafetyReportDraft>({ ...blankSafetyReport, jobId: searchParams.get('job') || '' });
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [ownReports, setOwnReports] = useState<OwnReport[]>([]);
  const [justCulture, setJustCulture] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const userId = session?.user.id;

  async function loadOwnReports(currentUserId: string) {
    const { data, error: loadError } = await supabase
      .from('safety_reports')
      .select('id,report_number,report_type,what_happened,status,acknowledgment_message,closure_summary,created_at')
      .eq('reporter_user_id', currentUserId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (loadError) return setListError(loadError.message);
    setListError(null);
    setOwnReports((data || []) as unknown as OwnReport[]);
  }

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      const [jobResult, organizationResult] = await Promise.all([
        supabase.from('jobs').select('id,name,planned_date').is('archived_at', null).is('deleted_at', null)
          .order('planned_date', { ascending: false, nullsFirst: false }).limit(100),
        supabase.from('organizations').select('just_culture_statement').limit(1).maybeSingle(),
      ]);
      if (!active) return;
      if (!jobResult.error) setJobs((jobResult.data || []) as JobOption[]);
      if (!organizationResult.error) setJustCulture(String(organizationResult.data?.just_culture_statement || ''));
      await loadOwnReports(userId);
    })();
    return () => { active = false; };
  }, [userId]);

  function update<K extends keyof SafetyReportDraft>(key: K, value: SafetyReportDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function toggleCategory(category: string) {
    setDraft((current) => ({
      ...current,
      categories: current.categories.includes(category)
        ? current.categories.filter((item) => item !== category)
        : [...current.categories, category],
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validateSafetyReport(draft, localToday());
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const { data, error: submitError } = await supabase.rpc('submit_safety_report', safetyReportRpcArgs(draft));
    setBusy(false);
    if (submitError) return setError(submitError.message);
    const result = data as { report_number: number; is_anonymous: boolean };
    setSubmitted({ reportNumber: Number(result.report_number), anonymous: Boolean(result.is_anonymous) });
    setDraft({ ...blankSafetyReport });
    if (userId) await loadOwnReports(userId);
  }

  const selectedJob = jobs.find((job) => job.id === draft.jobId);

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700">Safety Reporting</p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">Report a Safety Issue</h1>
        <p className="mt-2 text-sm text-slate-600">
          Report near misses, hazards, and concerns, even small ones. Reports help the team fix problems before anyone gets hurt.
        </p>
      </header>

      {justCulture ? (
        <details className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <summary className="cursor-pointer font-semibold">Reports are for learning, not blame</summary>
          <p className="mt-2">{justCulture}</p>
        </details>
      ) : null}

      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Was someone hurt, or was property damaged? Record a <b>Safety Event</b> on the job instead, so the Part 107
        reporting deadline is tracked.
        {selectedJob ? <> <Link className="font-semibold underline" to={`/jobs/${selectedJob.id}/hub#safety-events`}>Open {selectedJob.name}</Link></> : null}
      </p>

      {submitted ? (
        <div className="rounded-xl border border-brand-200 bg-brand-50 p-4" role="status">
          <h2 className="font-semibold text-brand-900">Thank you — report {formatSafetyReportNumber(submitted.reportNumber)} was sent</h2>
          <p className="mt-1 text-sm text-slate-700">
            {submitted.anonymous
              ? 'It was sent anonymously. It does not record who you are, so it will not appear in your reports below and the Safety Manager cannot reply to you directly.'
              : 'The Safety Manager will review it. You can follow its status below.'}
          </p>
          <button type="button" className="mt-3 text-sm font-semibold text-brand-700" onClick={() => setSubmitted(null)}>Send another report</button>
        </div>
      ) : (
        <form className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6" onSubmit={submit} noValidate>
          <fieldset>
            <legend className="text-sm font-semibold text-slate-800">What are you reporting?</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {safetyReportTypes.map((type) => (
                <label key={type} className={`flex min-h-11 cursor-pointer flex-col rounded-lg border px-3 py-2 text-sm ${draft.reportType === type ? 'border-brand-700 bg-brand-50 text-brand-900' : 'border-slate-300 text-slate-700'}`}>
                  <span className="flex items-center gap-2 font-semibold">
                    <input type="radio" name="report-type" value={type} checked={draft.reportType === type} onChange={() => update('reportType', type)} />
                    {type}
                  </span>
                  <span className="mt-0.5 text-xs text-slate-500">{typeHelp[type]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="block text-sm font-semibold text-slate-800">
            What happened? <span className="text-red-700">*</span>
            <textarea className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-normal sm:text-sm" value={draft.whatHappened} onChange={(event) => update('whatHappened', event.target.value)} required />
          </label>
          <label className="block text-sm font-semibold text-slate-800">
            What should we know? <span className="text-red-700">*</span>
            <span className="block text-xs font-normal text-slate-500">Why it matters, what could have happened, or what would help.</span>
            <textarea className="mt-1 min-h-24 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-normal sm:text-sm" value={draft.whatWeShouldKnow} onChange={(event) => update('whatWeShouldKnow', event.target.value)} required />
          </label>

          <fieldset>
            <legend className="text-sm font-semibold text-slate-800">Categories <span className="font-normal text-slate-500">(optional)</span></legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {safetyReportCategories.map((category) => {
                const checked = draft.categories.includes(category);
                return (
                  <label key={category} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm ${checked ? 'border-brand-700 bg-brand-50 text-brand-900' : 'border-slate-300 text-slate-700'}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggleCategory(category)} />
                    {category}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <details className="rounded-lg border border-slate-200 px-3 py-2" open={Boolean(draft.jobId)}>
            <summary className="cursor-pointer text-sm font-semibold text-slate-800">More details <span className="font-normal text-slate-500">(optional)</span></summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-slate-700">
                Date
                <input type="date" max={localToday()} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.occurredOn} onChange={(event) => update('occurredOn', event.target.value)} />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Job
                <select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.jobId} onChange={(event) => update('jobId', event.target.value)}>
                  <option value="">Not tied to a job</option>
                  {draft.jobId && !selectedJob ? <option value={draft.jobId}>Selected job</option> : null}
                  {jobs.map((job) => <option key={job.id} value={job.id}>{job.name}{job.planned_date ? ` (${job.planned_date})` : ''}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                Location
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.location} maxLength={500} onChange={(event) => update('location', event.target.value)} placeholder="Where it happened" />
              </label>
            </div>
          </details>

          <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            <input type="checkbox" className="mt-1" checked={draft.anonymous} onChange={(event) => update('anonymous', event.target.checked)} />
            <span>
              <b>Send anonymously</b>
              <span className="block text-xs text-slate-500">
                The report will not record who sent it. You won't be able to follow it, and the Safety Manager can't reply to you.
                Details you write, or the job you pick, may still identify you.
              </span>
            </span>
          </label>

          {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
          <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400" disabled={busy}>
            {busy ? 'Sending...' : 'Send Report'}
          </button>
        </form>
      )}

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-brand-900">Your Reports</h2>
        <p className="mt-1 text-sm text-slate-600">Reports you sent with your name. Anonymous reports are not listed.</p>
        {listError ? <p className="mt-3 text-sm text-red-700" role="alert">{listError}</p> : null}
        <div className="mt-3 space-y-2">
          {ownReports.length ? ownReports.map((report) => (
            <div key={report.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-slate-900">{formatSafetyReportNumber(report.report_number)} · {report.report_type}</b>
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-600">{report.status}</span>
              </div>
              <p className="mt-1 text-slate-700">{excerpt(report.what_happened)}</p>
              <p className="mt-1 text-xs text-slate-500">{new Date(report.created_at).toLocaleDateString()} · {describeStatusForReporter(report.status)}</p>
              {report.acknowledgment_message ? <p className="mt-2 rounded bg-white p-2 text-slate-700"><b>Safety Manager:</b> {report.acknowledgment_message}</p> : null}
              {report.closure_summary ? <p className="mt-2 rounded bg-white p-2 text-slate-700"><b>Outcome:</b> {report.closure_summary}</p> : null}
            </div>
          )) : <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">You haven't sent any named reports yet.</p>}
        </div>
      </article>
    </section>
  );
}
