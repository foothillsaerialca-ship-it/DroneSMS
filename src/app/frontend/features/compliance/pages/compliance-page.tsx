/**
 * File purpose: The authorization register (waivers, airspace authorizations, COAs, permits) and insurance policies with additional insureds.
 * Fallback/error behavior: Load and save failures are shown inline; forms keep their values when saving fails.
 * Known limitation: Who may change the register is enforced by the database; editing controls are hidden only as a convenience.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../auth/components/use-auth';
import { getCurrentOrganizationId } from '../../../lib/organization';
import { validateReferenceDocument } from '../../../lib/file-validation';
import {
  type AdditionalInsured,
  type Authorization,
  authorizationState,
  authorizationTypes,
  certificateStoragePath,
  coverageTypes,
  formatMoney,
  INSURANCE_CERTIFICATE_BUCKET,
  type InsurancePolicy,
  policyState,
  stateTone,
} from '../lib/authorizations';

type Option = { id: string; name: string };
type AuthorizationRow = Authorization & {
  operating_authorization_pilots: { personnel_id: string }[];
  operating_authorization_aircraft: { equipment_id: string }[];
};
type AuthorizationDraft = {
  id: string | null; type: string; reference: string; title: string; issuedBy: string; waived: string; conditions: string;
  effectiveOn: string; expiresOn: string; pilotIds: string[]; aircraftIds: string[];
};
type PolicyDraft = { id: string | null; coverage: string; carrier: string; policyNumber: string; perOccurrence: string; aggregate: string; effectiveOn: string; expiresOn: string; notes: string };

const blankAuthorization: AuthorizationDraft = { id: null, type: authorizationTypes[0], reference: '', title: '', issuedBy: 'FAA', waived: '', conditions: '', effectiveOn: '', expiresOn: '', pilotIds: [], aircraftIds: [] };
const blankPolicy: PolicyDraft = { id: null, coverage: coverageTypes[0], carrier: '', policyNumber: '', perOccurrence: '', aggregate: '', effectiveOn: '', expiresOn: '', notes: '' };
const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

export function CompliancePage() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [authorizations, setAuthorizations] = useState<AuthorizationRow[]>([]);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [insureds, setInsureds] = useState<AdditionalInsured[]>([]);
  const [pilots, setPilots] = useState<Option[]>([]);
  const [drones, setDrones] = useState<Option[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [authorizationDraft, setAuthorizationDraft] = useState<AuthorizationDraft | null>(null);
  const [policyDraft, setPolicyDraft] = useState<PolicyDraft | null>(null);
  const [revokingId, setRevokingId] = useState('');
  const [revokeReason, setRevokeReason] = useState('');
  const [insuredDraft, setInsuredDraft] = useState({ policyId: '', client: '', endorsement: '' });
  const [showPast, setShowPast] = useState(false);
  const [organizationId, setOrganizationId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const organizationId = userId ? await getCurrentOrganizationId(userId).catch(() => null) : null;
    setOrganizationId(organizationId);
    const [authorizationResult, policyResult, insuredResult, pilotResult, droneResult, managerResult] = await Promise.all([
      supabase.from('operating_authorizations')
        .select('id,register_number,authorization_type,reference_number,title,issued_by,waived_regulations,conditions,effective_on,expires_on,revoked_at,revoke_reason,operating_authorization_pilots(personnel_id),operating_authorization_aircraft(equipment_id)')
        .order('expires_on', { ascending: true, nullsFirst: false }),
      supabase.from('insurance_policies').select('id,coverage_type,carrier,policy_number,per_occurrence_limit,aggregate_limit,effective_on,expires_on,notes,archived_at,certificate_path,certificate_file_name,certificate_mime_type,certificate_uploaded_at').order('expires_on'),
      supabase.from('insurance_additional_insureds').select('id,policy_id,client_name,endorsement_reference,removed_at').is('removed_at', null).order('client_name'),
      supabase.from('personnel').select('id,full_name').eq('role', 'Remote Pilot in Command').is('archived_at', null).order('full_name'),
      supabase.from('equipment').select('id,name').eq('equipment_type', 'Drone').order('name'),
      organizationId ? supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId }) : Promise.resolve({ data: false, error: null }),
    ]);
    const loadError = authorizationResult.error || policyResult.error || insuredResult.error || pilotResult.error || droneResult.error;
    if (loadError) return setError(loadError.message);
    setAuthorizations((authorizationResult.data || []) as unknown as AuthorizationRow[]);
    setPolicies((policyResult.data || []) as InsurancePolicy[]);
    setInsureds((insuredResult.data || []) as AdditionalInsured[]);
    setPilots(((pilotResult.data || []) as { id: string; full_name: string }[]).map((row) => ({ id: row.id, name: row.full_name })));
    setDrones((droneResult.data || []) as Option[]);
    setCanManage(managerResult.data === true);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  async function run(action: () => PromiseLike<{ error: { message: string } | null }>, success: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    const { error: actionError } = await action();
    setBusy(false);
    if (actionError) { setError(actionError.message); return false; }
    setMessage(success);
    await load();
    return true;
  }

  function editAuthorization(item: AuthorizationRow) {
    setAuthorizationDraft({
      id: item.id, type: item.authorization_type, reference: item.reference_number, title: item.title, issuedBy: item.issued_by || '',
      waived: item.waived_regulations || '', conditions: item.conditions || '', effectiveOn: item.effective_on, expiresOn: item.expires_on || '',
      pilotIds: item.operating_authorization_pilots.map((row) => row.personnel_id), aircraftIds: item.operating_authorization_aircraft.map((row) => row.equipment_id),
    });
    setError(null);
  }

  async function saveAuthorization(event: FormEvent) {
    event.preventDefault();
    const draft = authorizationDraft;
    if (!draft) return;
    if (!draft.reference.trim()) return setError('Enter the authorization or waiver number.');
    if (!draft.title.trim()) return setError('Give the authorization a short title.');
    if (!draft.effectiveOn) return setError('Enter the date the authorization takes effect.');
    if (draft.expiresOn && draft.expiresOn < draft.effectiveOn) return setError('The expiry date must be on or after the effective date.');
    const ok = await run(() => supabase.rpc('save_operating_authorization', {
      target_authorization_id: draft.id as string,
      authorization_type_value: draft.type,
      reference_number_value: draft.reference.trim(),
      title_value: draft.title.trim(),
      effective_on_value: draft.effectiveOn,
      expires_on_value: draft.expiresOn || undefined,
      issued_by_value: draft.issuedBy.trim() || undefined,
      waived_regulations_value: draft.waived.trim() || undefined,
      conditions_value: draft.conditions.trim() || undefined,
      pilot_ids: draft.pilotIds,
      aircraft_ids: draft.aircraftIds,
    }), draft.id ? `${draft.reference.trim()} updated. Jobs that rely on it need Ready to Operate again.` : `${draft.reference.trim()} added to the register.`);
    if (ok) setAuthorizationDraft(null);
  }

  async function revoke(item: AuthorizationRow) {
    if (!revokeReason.trim()) return setError('Give a reason, such as surrendered, superseded, or entered in error.');
    const ok = await run(() => supabase.rpc('revoke_operating_authorization', { target_authorization_id: item.id, reason: revokeReason.trim() }), `${item.reference_number} revoked.`);
    if (ok) { setRevokingId(''); setRevokeReason(''); }
  }

  async function savePolicy(event: FormEvent) {
    event.preventDefault();
    const draft = policyDraft;
    if (!draft) return;
    if (!draft.carrier.trim()) return setError('Enter the insurance carrier.');
    if (!draft.policyNumber.trim()) return setError('Enter the policy number.');
    if (!draft.effectiveOn || !draft.expiresOn) return setError('Enter the policy period.');
    if (draft.expiresOn < draft.effectiveOn) return setError('The expiry date must be on or after the effective date.');
    const limit = (value: string) => (value.trim() ? Number(value.replace(/[$,\s]/g, '')) : undefined);
    const perOccurrence = limit(draft.perOccurrence);
    const aggregate = limit(draft.aggregate);
    if ([perOccurrence, aggregate].some((value) => value !== undefined && (!Number.isFinite(value) || value < 0))) return setError('Enter limits as dollar amounts.');
    const ok = await run(() => supabase.rpc('save_insurance_policy', {
      target_policy_id: draft.id as string,
      coverage_type_value: draft.coverage,
      carrier_value: draft.carrier.trim(),
      policy_number_value: draft.policyNumber.trim(),
      effective_on_value: draft.effectiveOn,
      expires_on_value: draft.expiresOn,
      per_occurrence_limit_value: perOccurrence,
      aggregate_limit_value: aggregate,
      notes_value: draft.notes.trim() || undefined,
    }), draft.id ? 'Policy updated.' : 'Policy added.');
    if (ok) setPolicyDraft(null);
  }

  /** Uploads a certificate of insurance and attaches it to the policy, replacing any earlier one. */
  async function uploadCertificate(policy: InsurancePolicy, file: File | undefined) {
    if (!file) return;
    if (!organizationId) return setError('Your organization could not be found. Reload the page and try again.');
    setBusy(true);
    setError(null);
    setMessage(null);
    let mimeType: string;
    try {
      mimeType = (await validateReferenceDocument(file)).mimeType;
    } catch (validationError) {
      setBusy(false);
      return setError(validationError instanceof Error ? validationError.message : 'Upload the certificate as a PDF, JPEG, PNG, or WebP file.');
    }
    const path = certificateStoragePath(organizationId, policy.id, file.name, crypto.randomUUID());
    const bucket = supabase.storage.from(INSURANCE_CERTIFICATE_BUCKET);
    const { error: uploadError } = await bucket.upload(path, file, { contentType: mimeType, upsert: false });
    if (uploadError) { setBusy(false); return setError(`The certificate could not be uploaded: ${uploadError.message}`); }
    const { error: attachError } = await supabase.rpc('set_insurance_certificate', {
      target_policy_id: policy.id, storage_path_value: path, file_name_value: file.name, mime_type_value: mimeType,
    });
    if (attachError) {
      await bucket.remove([path]);
      setBusy(false);
      return setError(attachError.message);
    }
    setBusy(false);
    setMessage(`Certificate attached to ${policy.carrier} ${policy.policy_number}.`);
    await load();
  }

  async function viewCertificate(policy: InsurancePolicy) {
    if (!policy.certificate_path) return;
    setError(null);
    const { data, error: urlError } = await supabase.storage.from(INSURANCE_CERTIFICATE_BUCKET).createSignedUrl(policy.certificate_path, 300);
    if (urlError || !data?.signedUrl) return setError(urlError?.message || 'The certificate could not be opened.');
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  async function addInsured(event: FormEvent) {
    event.preventDefault();
    if (!insuredDraft.client.trim()) return setError('Enter the client named as additional insured.');
    const ok = await run(() => supabase.rpc('set_additional_insured', {
      target_policy_id: insuredDraft.policyId,
      client_name_value: insuredDraft.client.trim(),
      endorsement_reference_value: insuredDraft.endorsement.trim() || undefined,
    }), `${insuredDraft.client.trim()} added as additional insured.`);
    if (ok) setInsuredDraft({ policyId: '', client: '', endorsement: '' });
  }

  const visibleAuthorizations = authorizations.filter((item) => showPast || !['Revoked', 'Expired'].includes(authorizationState(item)));
  const visiblePolicies = policies.filter((item) => showPast || !['Revoked', 'Expired'].includes(policyState(item)));
  const pilotName = (id: string) => pilots.find((item) => item.id === id)?.name || 'Former pilot';
  const droneName = (id: string) => drones.find((item) => item.id === id)?.name || 'Former aircraft';

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <header>
        <h1 className="text-2xl font-semibold text-brand-900">Authorizations &amp; Insurance</h1>
        <p className="mt-1 text-sm text-slate-600">
          Waivers, airspace authorizations, COAs, and permits your operations rely on, and the insurance behind them. Link an authorization to a job
          in the job hub; Ready to Operate then checks that it is in effect and that the RPIC and aircraft are approved on it.
        </p>
        <label className="mt-2 inline-flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={showPast} onChange={(event) => setShowPast(event.target.checked)} /> Show expired, revoked, and archived records
        </label>
      </header>

      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      {message ? <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Authorization Register</h2>
          {canManage && !authorizationDraft ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => { setAuthorizationDraft(blankAuthorization); setError(null); }}>+ Add authorization</button> : null}
        </div>

        {authorizationDraft ? (
          <form className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={saveAuthorization} noValidate aria-label="Authorization">
            <label className="block font-medium text-slate-700">Type
              <select className={input} value={authorizationDraft.type} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, type: event.target.value })}>
                {authorizationTypes.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Number
              <input className={input} value={authorizationDraft.reference} maxLength={120} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, reference: event.target.value })} placeholder="e.g. 107W-2026-01234" />
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Title
              <input className={input} value={authorizationDraft.title} maxLength={200} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, title: event.target.value })} placeholder="e.g. Operations over people, Category 2" />
            </label>
            <label className="block font-medium text-slate-700">Issued by
              <input className={input} value={authorizationDraft.issuedBy} maxLength={200} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, issuedBy: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Regulations waived <span className="font-normal text-slate-500">(if any)</span>
              <input className={input} value={authorizationDraft.waived} maxLength={500} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, waived: event.target.value })} placeholder="e.g. 107.39, 107.145" />
            </label>
            <label className="block font-medium text-slate-700">Effective
              <input type="date" className={input} value={authorizationDraft.effectiveOn} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, effectiveOn: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Expires <span className="font-normal text-slate-500">(blank if open-ended)</span>
              <input type="date" className={input} value={authorizationDraft.expiresOn} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, expiresOn: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Conditions and limitations
              <textarea className={`${input} min-h-20`} value={authorizationDraft.conditions} maxLength={4000} onChange={(event) => setAuthorizationDraft({ ...authorizationDraft, conditions: event.target.value })} />
            </label>
            <fieldset className="rounded-lg border border-slate-200 bg-white p-2">
              <legend className="px-1 font-medium text-slate-700">Approved pilots</legend>
              <p className="text-xs text-slate-500">Leave all unchecked if the authorization does not name pilots.</p>
              {pilots.map((item) => (
                <label key={item.id} className="mt-1 flex items-center gap-2"><input type="checkbox" checked={authorizationDraft.pilotIds.includes(item.id)} onChange={() => setAuthorizationDraft({ ...authorizationDraft, pilotIds: toggle(authorizationDraft.pilotIds, item.id) })} />{item.name}</label>
              ))}
            </fieldset>
            <fieldset className="rounded-lg border border-slate-200 bg-white p-2">
              <legend className="px-1 font-medium text-slate-700">Approved aircraft</legend>
              <p className="text-xs text-slate-500">Leave all unchecked if the authorization does not name aircraft.</p>
              {drones.map((item) => (
                <label key={item.id} className="mt-1 flex items-center gap-2"><input type="checkbox" checked={authorizationDraft.aircraftIds.includes(item.id)} onChange={() => setAuthorizationDraft({ ...authorizationDraft, aircraftIds: toggle(authorizationDraft.aircraftIds, item.id) })} />{item.name}</label>
              ))}
            </fieldset>
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{authorizationDraft.id ? 'Save Changes' : 'Add to Register'}</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2" onClick={() => setAuthorizationDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}

        <ul className="mt-3 space-y-2">
          {visibleAuthorizations.length ? visibleAuthorizations.map((item) => {
            const state = authorizationState(item);
            const pilotIds = item.operating_authorization_pilots.map((row) => row.personnel_id);
            const aircraftIds = item.operating_authorization_aircraft.map((row) => row.equipment_id);
            return (
              <li key={item.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-slate-900">{item.reference_number} · {item.title}</b>
                  <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${stateTone[state]}`}>{state}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {item.authorization_type}{item.issued_by ? ` · ${item.issued_by}` : ''}{item.waived_regulations ? ` · waives ${item.waived_regulations}` : ''}
                  {` · ${item.effective_on} to ${item.expires_on || 'no expiry'}`}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Pilots: {pilotIds.length ? pilotIds.map(pilotName).join(', ') : 'any'} · Aircraft: {aircraftIds.length ? aircraftIds.map(droneName).join(', ') : 'any'}
                </p>
                {item.conditions ? <p className="mt-1 whitespace-pre-wrap text-slate-700">{item.conditions}</p> : null}
                {item.revoked_at ? <p className="mt-1 text-xs text-slate-500">Revoked: {item.revoke_reason}</p> : null}
                {canManage && !item.revoked_at ? (revokingId === item.id ? (
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" aria-label="Reason for revoking" value={revokeReason} onChange={(event) => setRevokeReason(event.target.value)} />
                    <button type="button" className="min-h-10 rounded-lg border border-red-300 px-3 py-2 font-semibold text-red-700" disabled={busy} onClick={() => void revoke(item)}>Revoke</button>
                    <button type="button" className="min-h-10 rounded-lg border border-slate-300 px-3 py-2" onClick={() => setRevokingId('')}>Keep</button>
                  </div>
                ) : (
                  <div className="mt-2 flex gap-3 text-xs font-semibold">
                    <button type="button" className="text-brand-700" onClick={() => editAuthorization(item)}>Edit</button>
                    <button type="button" className="text-red-700" onClick={() => { setRevokingId(item.id); setRevokeReason(''); }}>Revoke</button>
                  </div>
                )) : null}
              </li>
            );
          }) : <li className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">No authorizations recorded.</li>}
        </ul>
      </article>

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-brand-900">Insurance</h2>
          {canManage && !policyDraft ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => { setPolicyDraft(blankPolicy); setError(null); }}>+ Add policy</button> : null}
        </div>
        <p className="mt-1 text-sm text-slate-600">Jobs show whether a policy is in force on the job date and whether the client is named as additional insured.</p>

        {policyDraft ? (
          <form className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" onSubmit={savePolicy} noValidate aria-label="Insurance policy">
            <label className="block font-medium text-slate-700">Coverage
              <select className={input} value={policyDraft.coverage} onChange={(event) => setPolicyDraft({ ...policyDraft, coverage: event.target.value })}>
                {coverageTypes.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">Carrier
              <input className={input} value={policyDraft.carrier} maxLength={200} onChange={(event) => setPolicyDraft({ ...policyDraft, carrier: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Policy number
              <input className={input} value={policyDraft.policyNumber} maxLength={120} onChange={(event) => setPolicyDraft({ ...policyDraft, policyNumber: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Per-occurrence limit ($)
              <input inputMode="numeric" className={input} value={policyDraft.perOccurrence} onChange={(event) => setPolicyDraft({ ...policyDraft, perOccurrence: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Aggregate limit ($)
              <input inputMode="numeric" className={input} value={policyDraft.aggregate} onChange={(event) => setPolicyDraft({ ...policyDraft, aggregate: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Effective
              <input type="date" className={input} value={policyDraft.effectiveOn} onChange={(event) => setPolicyDraft({ ...policyDraft, effectiveOn: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700">Expires
              <input type="date" className={input} value={policyDraft.expiresOn} onChange={(event) => setPolicyDraft({ ...policyDraft, expiresOn: event.target.value })} />
            </label>
            <label className="block font-medium text-slate-700 sm:col-span-2">Notes
              <input className={input} value={policyDraft.notes} maxLength={2000} onChange={(event) => setPolicyDraft({ ...policyDraft, notes: event.target.value })} placeholder="Broker, exclusions" />
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{policyDraft.id ? 'Save Changes' : 'Add Policy'}</button>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2" onClick={() => setPolicyDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : null}

        <ul className="mt-3 space-y-2">
          {visiblePolicies.length ? visiblePolicies.map((policy) => {
            const state = policyState(policy);
            const named = insureds.filter((entry) => entry.policy_id === policy.id);
            return (
              <li key={policy.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-slate-900">{policy.coverage_type} · {policy.carrier} · {policy.policy_number}</b>
                  <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${stateTone[state]}`}>{policy.archived_at ? 'Archived' : state}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {policy.effective_on} to {policy.expires_on} · {formatMoney(policy.per_occurrence_limit)} per occurrence · {formatMoney(policy.aggregate_limit)} aggregate
                </p>
                {policy.notes ? <p className="mt-1 text-slate-700">{policy.notes}</p> : null}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label={`Certificate of insurance for ${policy.policy_number}`} role="group">
                  <span className="font-semibold text-slate-700">Certificate of insurance:</span>
                  {policy.certificate_path ? (
                    <>
                      <span className="text-slate-700">{policy.certificate_file_name}{policy.certificate_uploaded_at ? ` (uploaded ${policy.certificate_uploaded_at.slice(0, 10)})` : ''}</span>
                      <button type="button" className="font-semibold text-brand-700" onClick={() => void viewCertificate(policy)}>View</button>
                    </>
                  ) : <span className="text-amber-800">Not uploaded. Proposals that include insurance list the policy without the certificate.</span>}
                  {canManage && !policy.archived_at ? (
                    <>
                      <label className="cursor-pointer font-semibold text-brand-700">
                        {policy.certificate_path ? 'Replace' : 'Upload certificate'}
                        <input type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={busy}
                          aria-label={`${policy.certificate_path ? 'Replace' : 'Upload'} certificate for ${policy.policy_number}`}
                          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void uploadCertificate(policy, file); }} />
                      </label>
                      {policy.certificate_path ? (
                        <button type="button" className="font-semibold text-red-700" disabled={busy}
                          onClick={() => void run(() => supabase.rpc('set_insurance_certificate', { target_policy_id: policy.id }), 'Certificate removed.')}>
                          Remove
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
                <div className="mt-2">
                  <p className="text-xs font-semibold text-slate-700">Additional insureds</p>
                  {named.length ? (
                    <ul className="mt-1 space-y-1">
                      {named.map((entry) => (
                        <li key={entry.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                          {entry.client_name}{entry.endorsement_reference ? ` (${entry.endorsement_reference})` : ''}
                          {canManage && !policy.archived_at ? (
                            <button type="button" className="font-semibold text-red-700" disabled={busy}
                              onClick={() => void run(() => supabase.rpc('set_additional_insured', { target_policy_id: policy.id, client_name_value: entry.client_name, target_entry_id: entry.id }), `${entry.client_name} removed.`)}>
                              Remove
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-xs text-slate-500">None named.</p>}
                </div>
                {canManage && !policy.archived_at ? (
                  insuredDraft.policyId === policy.id ? (
                    <form className="mt-2 flex flex-col gap-2 sm:flex-row" onSubmit={addInsured} noValidate>
                      <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" aria-label="Client name" placeholder="Client, as named on the endorsement" value={insuredDraft.client} onChange={(event) => setInsuredDraft({ ...insuredDraft, client: event.target.value })} />
                      <input className="rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" aria-label="Endorsement" placeholder="Endorsement form or number" value={insuredDraft.endorsement} onChange={(event) => setInsuredDraft({ ...insuredDraft, endorsement: event.target.value })} />
                      <button className="min-h-10 rounded-lg bg-brand-700 px-3 py-2 font-semibold text-white" disabled={busy}>Add</button>
                      <button type="button" className="min-h-10 rounded-lg border border-slate-300 px-3 py-2" onClick={() => setInsuredDraft({ policyId: '', client: '', endorsement: '' })}>Cancel</button>
                    </form>
                  ) : (
                    <div className="mt-2 flex gap-3 text-xs font-semibold">
                      <button type="button" className="text-brand-700" onClick={() => setInsuredDraft({ policyId: policy.id, client: '', endorsement: '' })}>+ Additional insured</button>
                      <button type="button" className="text-brand-700" onClick={() => setPolicyDraft({
                        id: policy.id, coverage: policy.coverage_type, carrier: policy.carrier, policyNumber: policy.policy_number,
                        perOccurrence: policy.per_occurrence_limit === null ? '' : String(Number(policy.per_occurrence_limit)),
                        aggregate: policy.aggregate_limit === null ? '' : String(Number(policy.aggregate_limit)),
                        effectiveOn: policy.effective_on, expiresOn: policy.expires_on, notes: policy.notes || '',
                      })}>Edit</button>
                      <button type="button" className="text-red-700" disabled={busy} onClick={() => void run(() => supabase.rpc('archive_insurance_policy', { target_policy_id: policy.id }), 'Policy archived.')}>Archive</button>
                    </div>
                  )
                ) : null}
              </li>
            );
          }) : <li className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">No insurance policies recorded.</li>}
        </ul>
      </article>
    </section>
  );
}
