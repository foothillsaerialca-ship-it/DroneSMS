/**
 * File purpose: The internal audit program: the yearly audit reminder, the audit register, findings, and corrective
 * actions raised from nonconformities and observations.
 * Fallback/error behavior: Load and save failures are shown inline; forms keep their values when saving fails.
 * Known limitation: Who may run audits is enforced by the database; editing controls are hidden only as a convenience.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { formatIsoDate } from '../../../lib/date-utils';
import { getCurrentOrganizationId } from '../../../lib/organization';
import { useAuth } from '../../auth/components/use-auth';
import { localToday } from '../../compliance/lib/authorizations';
import { CorrectiveActionsPanel } from '../components/corrective-actions';
import {
  auditAreas,
  auditCadence,
  type AuditFinding,
  type FindingAction,
  findingTypes,
  formatAuditNumber,
  type InternalAudit,
  isAuditOpen,
  unresolvedNonconformities,
} from '../lib/internal-audits';

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6';
type Person = { id: string; full_name: string; status?: string | null };
type AuditDraft = { id: string | null; title: string; plannedOn: string; scope: string; areas: string[]; auditorId: string };

const statusTone: Record<string, string> = {
  Planned: 'bg-slate-100 text-slate-700', 'In Progress': 'bg-brand-50 text-brand-800', Complete: 'bg-emerald-100 text-emerald-900', Cancelled: 'bg-slate-100 text-slate-500',
};
const findingTone: Record<string, string> = {
  Nonconformity: 'bg-red-100 text-red-800', Observation: 'bg-amber-100 text-amber-900', 'Good practice': 'bg-emerald-100 text-emerald-900',
};
const cadenceText = {
  'Never done': 'No internal audit has been completed yet. Plan one to review how the SMS is working.',
  Current: 'The yearly internal audit is up to date.',
  'Due soon': 'The yearly internal audit is due soon.',
  Overdue: 'The yearly internal audit is overdue.',
} as const;

function AuditDetail({ audit, people, canManage, onChanged }: { audit: InternalAudit; people: Person[]; canManage: boolean; onChanged: () => Promise<void> }) {
  const [findings, setFindings] = useState<AuditFinding[]>([]);
  const [actions, setActions] = useState<FindingAction[]>([]);
  const [finding, setFinding] = useState({ type: findingTypes[0] as string, area: audit.areas[0] ?? auditAreas[0], description: '' });
  const [summary, setSummary] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = isAuditOpen(audit.status);

  const load = useCallback(async () => {
    const findingResult = await supabase.from('internal_audit_findings').select('id,audit_id,finding_type,area,description,created_at').eq('audit_id', audit.id).order('created_at');
    if (findingResult.error) return setError(findingResult.error.message);
    const loaded = (findingResult.data || []) as AuditFinding[];
    // Only this audit's findings' actions, so the organization's action history never crowds them out of the row limit.
    const findingIds = loaded.map((entry) => entry.id);
    const actionResult = findingIds.length
      ? await supabase.from('corrective_actions').select('audit_finding_id,status').in('audit_finding_id', findingIds)
      : { data: [], error: null };
    if (actionResult.error) return setError(actionResult.error.message);
    setFindings(loaded);
    setActions((actionResult.data || []) as FindingAction[]);
  }, [audit.id]);

  useEffect(() => { void load(); }, [load]);

  async function run(call: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setError(null);
    const { error: callError } = await call();
    setBusy(false);
    if (callError) { setError(callError.message); return false; }
    return true;
  }

  async function addFinding(event: FormEvent) {
    event.preventDefault();
    if (!finding.description.trim()) return setError('Describe the finding.');
    const ok = await run(() => supabase.rpc('record_audit_finding', { target_audit_id: audit.id, finding_type_value: finding.type, area_value: finding.area, description_value: finding.description.trim() }));
    if (!ok) return;
    setFinding({ ...finding, description: '' });
    await load();
    await onChanged();
  }

  async function complete() {
    if (!summary.trim()) return setError('Summarize the audit results.');
    if (await run(() => supabase.rpc('complete_internal_audit', { target_audit_id: audit.id, summary_value: summary.trim() }))) await onChanged();
  }

  async function cancel() {
    if (!cancelReason.trim()) return setError('Say why the audit is cancelled.');
    if (await run(() => supabase.rpc('cancel_internal_audit', { target_audit_id: audit.id, reason: cancelReason.trim() }))) await onChanged();
  }

  const unresolved = unresolvedNonconformities(findings, actions);
  const auditor = people.find((person) => person.id === audit.auditor_personnel_id);

  return (
    <div className="space-y-3 border-t border-slate-100 p-3 text-sm">
      <p className="text-slate-600">{auditor ? `Auditor: ${auditor.full_name}. ` : ''}{audit.areas.length ? `Areas: ${audit.areas.join(', ')}.` : ''}</p>
      {audit.scope ? <p className="whitespace-pre-line text-slate-700">{audit.scope}</p> : null}
      {audit.summary ? <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">Result ({formatIsoDate(audit.completed_on)}): {audit.summary}</p> : null}
      {audit.cancel_reason ? <p className="text-slate-500">Cancelled: {audit.cancel_reason}</p> : null}

      <h3 className="font-semibold text-slate-800">Findings ({findings.length})</h3>
      {findings.length === 0 ? <p className="text-slate-500">No findings recorded.</p> : (
        <ul className="space-y-2">
          {findings.map((entry) => (
            <li key={entry.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
              <p><span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${findingTone[entry.finding_type]}`}>{entry.finding_type}</span><span className="text-slate-500">{entry.area}</span></p>
              <p className="text-slate-800">{entry.description}</p>
              {entry.finding_type !== 'Good practice' ? (
                <CorrectiveActionsPanel sourceType="Internal Audit" sourceRecordId={entry.id} canReview={canManage} canAdd={audit.status !== 'Cancelled'} onChanged={() => void load()} />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canManage && open ? (
        <>
          <form aria-label="Audit finding" className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" onSubmit={addFinding} noValidate>
            <label className="block font-medium text-slate-700">Finding
              <select className={input} value={finding.type} onChange={(event) => setFinding({ ...finding, type: event.target.value })}>{findingTypes.map((type) => <option key={type}>{type}</option>)}</select>
            </label>
            <label className="block font-medium text-slate-700">Area
              <select className={input} value={finding.area} onChange={(event) => setFinding({ ...finding, area: event.target.value })}>{auditAreas.map((area) => <option key={area}>{area}</option>)}</select>
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">What was found<textarea className={input} value={finding.description} onChange={(event) => setFinding({ ...finding, description: event.target.value })} /></label>
            <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400 sm:col-span-2 sm:justify-self-start" disabled={busy}>Record Finding</button>
          </form>
          <div className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
            <label className="block font-medium text-slate-700">Audit result summary<textarea className={input} value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
            <div className="space-y-2">
              {unresolved.length ? <p className="text-amber-800">{unresolved.length} nonconformit{unresolved.length === 1 ? 'y needs' : 'ies need'} a corrective action before the audit can be completed.</p> : null}
              <button type="button" className="min-h-11 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy || unresolved.length > 0} onClick={() => void complete()}>Complete Audit</button>
              {findings.length === 0 ? (
                <span className="flex flex-wrap items-center gap-2">
                  <input aria-label="Reason for cancelling" className="rounded-lg border border-slate-300 px-3 py-2" value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} />
                  <button type="button" className="font-semibold text-slate-600" disabled={busy} onClick={() => void cancel()}>Cancel Audit</button>
                </span>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
      {error ? <p className="text-red-700" role="alert">{error}</p> : null}
    </div>
  );
}

export function InternalAuditsPage() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const today = localToday();
  const [audits, setAudits] = useState<InternalAudit[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [openId, setOpenId] = useState('');
  const [draft, setDraft] = useState<AuditDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const organizationId = userId ? await getCurrentOrganizationId(userId).catch(() => null) : null;
    const [auditResult, peopleResult, managerResult] = await Promise.all([
      supabase.from('internal_audits').select('id,audit_number,title,scope,areas,planned_on,auditor_personnel_id,status,summary,completed_on,cancel_reason').order('planned_on', { ascending: false }),
      // Everyone, so a former auditor keeps their name on past audits; only active people can be chosen.
      supabase.from('personnel').select('id,full_name,status').order('full_name'),
      organizationId ? supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId }) : Promise.resolve({ data: false, error: null }),
    ]);
    if (auditResult.error || peopleResult.error) return setError((auditResult.error || peopleResult.error)!.message);
    setAudits((auditResult.data || []) as InternalAudit[]);
    setPeople((peopleResult.data || []) as Person[]);
    setCanManage(managerResult.data === true);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (!draft.title.trim()) return setFormError('Name the audit.');
    if (!draft.plannedOn) return setFormError('Choose the audit date.');
    setBusy(true);
    setFormError(null);
    const { error: saveError } = await supabase.rpc('save_internal_audit', {
      target_audit_id: draft.id as string,
      title_value: draft.title.trim(),
      planned_on_value: draft.plannedOn,
      areas_value: draft.areas,
      scope_value: draft.scope.trim() || undefined,
      auditor_personnel_id_value: draft.auditorId || undefined,
    });
    setBusy(false);
    if (saveError) return setFormError(saveError.message);
    setDraft(null);
    await load();
  }

  const cadence = auditCadence(audits, today);

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700"><Link to="/sms">SMS Program</Link></p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">Internal Audits</h1>
        <p className="mt-2 text-sm text-slate-600">Check how the safety program is working in practice. Every nonconformity becomes a tracked corrective action.</p>
      </header>
      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      <p className={`rounded-lg border px-3 py-2 text-sm ${cadence.state === 'Current' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`} role="status">
        {cadenceText[cadence.state]}{cadence.lastCompleted ? ` Last completed ${formatIsoDate(cadence.lastCompleted)}; next due ${formatIsoDate(cadence.nextDue)}.` : ''}
      </p>

      <article className={card} aria-label="Audit register">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Audit Register</h2>
          {canManage && !draft ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => { setFormError(null); setDraft({ id: null, title: '', plannedOn: today, scope: '', areas: [], auditorId: '' }); }}>+ Plan an audit</button> : null}
        </div>
        {draft ? (
          <form aria-label="Internal audit" className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={save} noValidate>
            <label className="block font-medium text-slate-700 sm:col-span-2">Audit<input className={input} value={draft.title} maxLength={200} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
            <label className="block font-medium text-slate-700">Date<input type="date" className={input} value={draft.plannedOn} onChange={(event) => setDraft({ ...draft, plannedOn: event.target.value })} /></label>
            <label className="block font-medium text-slate-700">Auditor
              <select className={input} value={draft.auditorId} onChange={(event) => setDraft({ ...draft, auditorId: event.target.value })}>
                <option value="">Not assigned</option>
                {people.filter((person) => person.status === 'Active' || person.id === draft.auditorId).map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
              </select>
            </label>
            <fieldset className="sm:col-span-2">
              <legend className="font-medium text-slate-700">Areas</legend>
              <div className="mt-1 grid gap-1 sm:grid-cols-2">
                {auditAreas.map((area) => (
                  <label key={area} className="flex items-center gap-2"><input type="checkbox" checked={draft.areas.includes(area)} onChange={() => setDraft({ ...draft, areas: draft.areas.includes(area) ? draft.areas.filter((item) => item !== area) : [...draft.areas, area] })} />{area}</label>
                ))}
              </div>
            </fieldset>
            <label className="block font-medium text-slate-700 sm:col-span-2">Scope and method<textarea className={input} value={draft.scope} onChange={(event) => setDraft({ ...draft, scope: event.target.value })} /></label>
            {formError ? <p className="text-red-700 sm:col-span-2" role="alert">{formError}</p> : null}
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{busy ? 'Saving...' : 'Save Audit'}</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-slate-700" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}
        {audits.length === 0 ? <p className="mt-3 text-sm text-slate-500">No internal audits yet.</p> : (
          <ul className="mt-3 space-y-2">
            {audits.map((audit) => {
              const open = openId === audit.id;
              return (
                <li key={audit.id} className="rounded-lg border border-slate-200">
                  <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left text-sm" aria-expanded={open} onClick={() => setOpenId(open ? '' : audit.id)}>
                    <span><span className="font-semibold text-slate-900">{formatAuditNumber(audit.audit_number)} · {audit.title}</span> <span className="text-slate-500">· {formatIsoDate(audit.planned_on)}</span></span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusTone[audit.status] ?? ''}`}>{audit.status}</span>
                  </button>
                  {open ? (
                    <>
                      {canManage && isAuditOpen(audit.status) ? <button type="button" className="px-3 text-xs font-semibold text-brand-700" onClick={() => { setFormError(null); setDraft({ id: audit.id, title: audit.title, plannedOn: audit.planned_on, scope: audit.scope ?? '', areas: audit.areas, auditorId: audit.auditor_personnel_id ?? '' }); }}>Edit audit details</button> : null}
                      <AuditDetail audit={audit} people={people} canManage={canManage} onChanged={load} />
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </article>
    </section>
  );
}
