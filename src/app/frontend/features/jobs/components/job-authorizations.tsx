/**
 * File purpose: The job's authorizations and insurance: link register entries, preview Ready to Operate problems, and show coverage for the job date.
 * Fallback/error behavior: Load and save failures are shown inline; insurance is informational and never blocks.
 * Known limitation: The problems shown mirror the database check; the database remains the authority at Ready to Operate.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import {
  type AdditionalInsured,
  type Authorization,
  authorizationProblems,
  authorizationState,
  formatMoney,
  type InsurancePolicy,
  insuranceForJob,
  localToday,
  stateTone,
} from '../../compliance/lib/authorizations';

type AuthorizationRow = Authorization & {
  operating_authorization_pilots: { personnel_id: string }[];
  operating_authorization_aircraft: { equipment_id: string }[];
};

export function JobAuthorizations({ jobId, clientName, plannedDate, onLinksChanged }: { jobId: string; clientName: string | null; plannedDate: string | null; onLinksChanged?: () => void }) {
  const [register, setRegister] = useState<AuthorizationRow[]>([]);
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [rpicId, setRpicId] = useState<string | null>(null);
  const [drones, setDrones] = useState<{ id: string; name: string }[]>([]);
  const [authorizationRequired, setAuthorizationRequired] = useState(false);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [insureds, setInsureds] = useState<AdditionalInsured[]>([]);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [registerResult, linkResult, crewResult, equipmentResult, jhaResult, policyResult, insuredResult] = await Promise.all([
      supabase.from('operating_authorizations')
        .select('id,register_number,authorization_type,reference_number,title,issued_by,waived_regulations,conditions,effective_on,expires_on,revoked_at,revoke_reason,operating_authorization_pilots(personnel_id),operating_authorization_aircraft(equipment_id)')
        .order('reference_number'),
      supabase.from('job_authorizations').select('authorization_id').eq('job_id', jobId),
      supabase.from('job_personnel').select('personnel_id,assigned_role').eq('job_id', jobId).eq('assigned_role', 'RPIC'),
      supabase.from('job_equipment').select('equipment_id,equipment(id,name,equipment_type)').eq('job_id', jobId),
      supabase.from('jha_assessments').select('additional_authorization_required').eq('job_id', jobId).maybeSingle(),
      supabase.from('insurance_policies').select('id,coverage_type,carrier,policy_number,per_occurrence_limit,aggregate_limit,effective_on,expires_on,notes,archived_at'),
      supabase.from('insurance_additional_insureds').select('id,policy_id,client_name,endorsement_reference,removed_at'),
    ]);
    const loadError = registerResult.error || linkResult.error || crewResult.error || equipmentResult.error;
    if (loadError) return setError(loadError.message);
    setRegister((registerResult.data || []) as unknown as AuthorizationRow[]);
    setLinkedIds(((linkResult.data || []) as { authorization_id: string }[]).map((row) => row.authorization_id));
    setRpicId(((crewResult.data || []) as { personnel_id: string }[])[0]?.personnel_id ?? null);
    setDrones(((equipmentResult.data || []) as unknown as { equipment: { id: string; name: string; equipment_type: string } | null }[])
      .flatMap((row) => (row.equipment?.equipment_type === 'Drone' ? [{ id: row.equipment.id, name: row.equipment.name }] : [])));
    setAuthorizationRequired((jhaResult.data as { additional_authorization_required: string | null } | null)?.additional_authorization_required === 'Yes');
    setPolicies(policyResult.error ? [] : (policyResult.data || []) as InsurancePolicy[]);
    setInsureds(insuredResult.error ? [] : (insuredResult.data || []) as AdditionalInsured[]);
  }, [jobId]);

  useEffect(() => { void load(); }, [load]);

  async function setLinked(authorizationId: string, linked: boolean) {
    if (!authorizationId) return setError('Choose an authorization from the register.');
    setBusy(true);
    setError(null);
    const { error: linkError } = await supabase.rpc('set_job_authorization', { target_job_id: jobId, target_authorization_id: authorizationId, linked });
    setBusy(false);
    if (linkError) return setError(linkError.message);
    setChoice('');
    // Linking or unlinking marks an approved Ready to Operate stale; let the page show that.
    onLinksChanged?.();
    await load();
  }

  const today = localToday();
  const linked = register.filter((item) => linkedIds.includes(item.id));
  const available = register.filter((item) => !linkedIds.includes(item.id) && !item.revoked_at && authorizationState(item, today) !== 'Expired');
  const coverageDate = plannedDate && plannedDate > today ? plannedDate : today;
  const insurance = insuranceForJob(policies, insureds, clientName, coverageDate);

  return (
    <div id="authorizations" className="scroll-mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="text-base font-semibold text-brand-900">Authorizations &amp; Insurance</h2>
      <p className="mt-1 text-sm text-slate-600">
        Link the waivers, airspace authorizations, or permits this job relies on. Ready to Operate checks that each is in effect and approves the RPIC and aircraft.
        Manage the register in <Link className="font-semibold text-brand-700 underline" to="/compliance">Authorizations</Link>.
      </p>
      {error ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      {authorizationRequired && !linked.length ? (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">The JHA says additional authorization is required, but none is linked to this job.</p>
      ) : null}

      <ul className="mt-3 space-y-2">
        {linked.map((item) => {
          const state = authorizationState(item, today);
          const problems = authorizationProblems(item, item.operating_authorization_pilots.map((row) => row.personnel_id),
            item.operating_authorization_aircraft.map((row) => row.equipment_id), rpicId, drones, today);
          return (
            <li key={item.id} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-slate-900">{item.reference_number} · {item.title}</b>
                <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${stateTone[state]}`}>{state}</span>
              </div>
              <p className="mt-1 text-xs text-slate-600">{item.authorization_type} · {item.effective_on} to {item.expires_on || 'no expiry'}</p>
              {item.conditions ? <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700"><b>Conditions:</b> {item.conditions}</p> : null}
              {problems.length ? (
                <ul className="mt-2 list-disc pl-5 text-xs text-red-700">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
              ) : null}
              <button type="button" className="mt-2 text-xs font-semibold text-slate-600" disabled={busy} onClick={() => void setLinked(item.id, false)}>Unlink</button>
            </li>
          );
        })}
      </ul>
      {available.length ? (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <select className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm" aria-label="Authorization to link" value={choice} onChange={(event) => setChoice(event.target.value)}>
            <option value="">Link an authorization…</option>
            {available.map((item) => <option key={item.id} value={item.id}>{item.reference_number} · {item.title}</option>)}
          </select>
          <button type="button" className="min-h-11 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700" disabled={busy} onClick={() => void setLinked(choice, true)}>Link</button>
        </div>
      ) : !linked.length ? <p className="mt-3 text-sm text-slate-500">No authorizations in the register yet.</p> : null}

      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
        <p className="font-semibold text-slate-800">Insurance on {coverageDate}</p>
        {insurance.active.length ? (
          <ul className="mt-1 space-y-1 text-slate-700">
            {insurance.active.map((policy) => <li key={policy.id}>{policy.coverage_type}: {policy.carrier} {policy.policy_number} · {formatMoney(policy.per_occurrence_limit)} per occurrence · expires {policy.expires_on}</li>)}
          </ul>
        ) : <p className="mt-1 text-amber-800">No insurance policy is in force on this date.</p>}
        {clientName ? (
          insurance.endorsements.length
            ? <p className="mt-1 text-emerald-800">{clientName} is named as additional insured{insurance.endorsements[0].endorsement_reference ? ` (${insurance.endorsements[0].endorsement_reference})` : ''}.</p>
            : <p className="mt-1 text-slate-600">{clientName} is not named as additional insured. Add the endorsement in Authorizations if the client requires it.</p>
        ) : null}
      </div>
    </div>
  );
}
