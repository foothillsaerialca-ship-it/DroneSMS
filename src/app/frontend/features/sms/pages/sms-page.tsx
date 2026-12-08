/**
 * File purpose: Implements the sms page application page, including its presentation, state, validation, and service interactions.
 * Fallback/error behavior: optional data uses module-defined defaults; service and browser failures are surfaced to callers or page error state.
 * Known issues: see docs/documentation.md for audit findings that affect this module or its verification path.
 */
import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../auth/components/use-auth';
import { SafetyReviewArea } from '../components/safety-review-area';
import { SafetyAssuranceArea } from '../components/safety-assurance-area';
import { SafetyReportsArea } from '../components/safety-reports-area';

type Member = { id: string; full_name: string };
const pillars: { title: string; items: { label: string; to?: string; note?: string }[] }[] = [
  { title: 'Safety Policy & Objectives', items: [{ label: 'Safety Policy Statement', note: 'On this page' }, { label: 'Safety Objectives', to: '/sms/performance' }] },
  { title: 'Safety Risk Management', items: [{ label: 'Hazard Identification & Control Planning', to: '/jobs', note: 'Job JHAs' }, { label: 'Controls-in-Place Verification', note: 'On this page' }] },
  { title: 'Safety Assurance', items: [{ label: 'Safety Performance Indicators', to: '/sms/performance' }, { label: 'Internal Audit Program', to: '/sms/audits' }, { label: 'Corrective Action Process', to: '/sms/actions' }] },
  { title: 'Safety Promotion', items: [{ label: 'Training Program Summary', to: '/personnel' }, { label: 'Safety Meetings', to: '/sms/meetings' }, { label: 'Safety Bulletins', to: '/sms/bulletins' }] }
];

export function SmsPage() {
  const { session } = useAuth();
  const [organizationId, setOrganizationId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [smsLanguage, setSmsLanguage] = useState({ stopWork: '', hazardReporting: '', justCulture: '', emergencyProcedures: '' });
  const [canManage, setCanManage] = useState(false);
  const [canReview, setCanReview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    /**
     * Performs load for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function load() {
      if (!session?.user.id) return;
      setLoading(true);
      const { data: profile, error: profileError } = await supabase.from('profiles').select('organization_id').eq('id', session.user.id).single();
      if (profileError || !profile?.organization_id) { if (mounted) { setError(profileError?.message || 'Organization setup is required.'); setLoading(false); } return; }
      const organizationId = String(profile.organization_id);
      const [organizationResult, membersResult, designationResult, reviewerResult] = await Promise.all([
        supabase.from('organizations').select('owner_user_id, stop_work_authority_statement, hazard_reporting_statement, just_culture_statement, emergency_procedures_summary').eq('id', organizationId).single(),
        supabase.from('personnel').select('id, full_name').eq('organization_id', organizationId).eq('status', 'Active').order('full_name'),
        supabase.from('organization_safety_designations').select('personnel_id').eq('organization_id', organizationId).maybeSingle(),
        supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId })
      ]);
      const loadError = organizationResult.error || membersResult.error || designationResult.error;
      if (mounted) {
        setOrganizationId(organizationId);
        setCanManage(organizationResult.data?.owner_user_id === session.user.id);
        setCanReview(reviewerResult.data === true);
        setSmsLanguage({
          stopWork: String(organizationResult.data?.stop_work_authority_statement || ''),
          hazardReporting: String(organizationResult.data?.hazard_reporting_statement || ''),
          justCulture: String(organizationResult.data?.just_culture_statement || ''),
          emergencyProcedures: String(organizationResult.data?.emergency_procedures_summary || '')
        });
        setMembers((membersResult.data || []) as Member[]);
        setSelectedId(String(designationResult.data?.personnel_id || ''));
        setError(loadError?.message || null);
        setLoading(false);
      }
    }
    void load();
    return () => { mounted = false; };
  }, [session?.user.id]);

  /**
   * Performs save designation for the surrounding workflow.
   * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
   */
  async function saveDesignation(event: FormEvent) {
    event.preventDefault();
    if (!organizationId || !selectedId || !session?.user.id) return setError('Select an active organization member.');
    setSaving(true); setError(null); setMessage(null);
    const { error } = await supabase.from('organization_safety_designations').upsert({ organization_id: organizationId, personnel_id: selectedId, designated_by: session.user.id, designated_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'organization_id' });
    setSaving(false);
    if (error) return setError(error.message);
    setMessage('Safety Manager saved.');
  }

  /**
   * Performs save program language for the surrounding workflow.
   * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
   */
  async function saveProgramLanguage(event: FormEvent) {
    event.preventDefault();
    if (!organizationId) return;
    setSaving(true); setError(null); setMessage(null);
    const { error } = await supabase.from('organizations').update({
      stop_work_authority_statement: smsLanguage.stopWork.trim() || null,
      hazard_reporting_statement: smsLanguage.hazardReporting.trim() || null,
      just_culture_statement: smsLanguage.justCulture.trim() || null,
      emergency_procedures_summary: smsLanguage.emergencyProcedures.trim() || null,
      updated_at: new Date().toISOString()
    }).eq('id', organizationId);
    setSaving(false);
    if (error) return setError(error.message);
    setMessage('SMS program language saved.');
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header><p className="text-sm font-medium uppercase tracking-wide text-brand-700">Safety Management System</p><h1 className="mt-1 text-2xl font-semibold text-brand-900">SMS Program</h1><p className="mt-2 text-sm text-slate-600">Manage the organization’s safety responsibilities and program across the four SMS pillars.</p><nav className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="SMS registers"><Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" to="/sms/actions">Corrective Actions</Link><Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" to="/sms/moc">Management of Change</Link><Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" to="/sms/performance">Safety Performance</Link><Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" to="/sms/audits">Internal Audits</Link><Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" to="/sms/meetings">Safety Meetings</Link><Link className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" to="/sms/bulletins">Safety Bulletins</Link></nav></header>
      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      {message ? <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}
      {organizationId ? <SafetyReportsArea organizationId={organizationId} canReview={canReview} /> : null}
      <SafetyReviewArea organizationId={organizationId} canReview={canReview} />
      <SafetyAssuranceArea organizationId={organizationId} canReview={canReview} />
      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-brand-900">Safety Manager Configuration</h2><p className="mt-1 text-sm text-slate-600">Designate an active organization member responsible for SMS review and safety oversight. Safety Manager review remains separate from RPIC acceptance; the same person cannot satisfy both roles on a JHA. A solo operator must add a second active organization member with a Personnel record.</p>
        {loading ? <p className="mt-4 text-sm text-slate-500">Loading Safety Manager...</p> : <form className="mt-4 space-y-3" onSubmit={saveDesignation}><label className="block text-sm font-medium text-slate-700">Safety Manager<select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base sm:py-2 sm:text-sm" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} disabled={!canManage || saving}><option value="">Select an active member</option>{members.map((member) => <option key={member.id} value={member.id}>{member.full_name} — Safety Manager</option>)}</select></label>{canManage ? <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400" disabled={saving || !selectedId}>{saving ? 'Saving...' : 'Save Designation'}</button> : <p className="text-sm text-slate-500">Only the organization owner can change this designation.</p>}</form>}
      </article>
      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-brand-900">Safety Policy &amp; Objectives</h2><p className="mt-1 text-sm text-slate-600">Existing organization SMS language remains connected to the organization record.</p>
        <form className="mt-4 space-y-4" onSubmit={saveProgramLanguage}>{[
          ['stopWork', 'Stop-Work Authority Statement'],
          ['hazardReporting', 'Hazard Reporting Statement'],
          ['justCulture', 'Just Culture Statement'],
          ['emergencyProcedures', 'Emergency Procedures Summary']
        ].map(([key, label]) => <label key={key} className="block text-sm font-medium text-slate-700">{label}<textarea className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100" value={smsLanguage[key as keyof typeof smsLanguage]} onChange={(event) => setSmsLanguage((current) => ({ ...current, [key]: event.target.value }))} disabled={!canManage || saving} /></label>)}
          {canManage ? <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400" disabled={saving}>{saving ? 'Saving...' : 'Save SMS Language'}</button> : <p className="text-sm text-slate-500">Only the organization owner can edit SMS program language.</p>}
        </form>
      </article>
      <div className="grid gap-4 sm:grid-cols-2">{pillars.map((pillar) => <article key={pillar.title} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="font-semibold text-brand-900">{pillar.title}</h2><div className="mt-3 space-y-2">{pillar.items.map((item) => item.to ? <Link key={item.label} to={item.to} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 hover:border-brand-700"><span className="text-sm font-medium text-brand-800">{item.label}</span><span className="shrink-0 text-xs font-semibold uppercase text-brand-700">{item.note ?? 'Open'}</span></Link> : <div key={item.label} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"><span className="text-sm text-slate-700">{item.label}</span><span className="shrink-0 text-xs font-semibold uppercase text-slate-500">{item.note}</span></div>)}</div></article>)}</div>
    </section>
  );
}
