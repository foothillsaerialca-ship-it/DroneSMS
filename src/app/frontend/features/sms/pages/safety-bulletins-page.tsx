/**
 * File purpose: Quarterly safety bulletins: members read published bulletins and print them; a Safety Manager prepares
 * one from the quarter's closed reports and completed corrective actions, leaves out or rewrites lessons, and publishes.
 * Fallback/error behavior: Load, draft, and publish failures are shown inline; the draft keeps its choices on failure.
 * Known limitation: De-identification happens in the database when publishing; the preview shows lessons as they stand.
 */
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { formatIsoDate } from '../../../lib/date-utils';
import { getCurrentOrganizationId } from '../../../lib/organization';
import { useAuth } from '../../auth/components/use-auth';
import { localToday } from '../../compliance/lib/authorizations';
import {
  type BulletinChoices,
  type BulletinContent,
  type BulletinDraft,
  bulletinProblem,
  defaultBulletinTitle,
  hazardCategoryCounts,
  publishBulletinArgs,
  type SafetyBulletin,
} from '../lib/safety-bulletins';
import { previousQuarter, quarterOf } from '../lib/safety-performance';

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm';
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6';
const noChoices: BulletinChoices = { excludedReports: [], excludedActions: [], rewrites: {} };

function BulletinBody({ content, introduction }: { content: BulletinContent; introduction: string | null }) {
  const totals = content.totals;
  const categories = hazardCategoryCounts(content.lessons);
  return (
    <div className="space-y-4 text-sm text-slate-700">
      {introduction ? <p className="whitespace-pre-line">{introduction}</p> : null}
      <section>
        <h3 className="font-semibold text-brand-900">The quarter in numbers</h3>
        <p className="mt-1">{totals.flights} flights · {totals.flight_hours} flight hours · {totals.safety_events} safety events · {totals.reports} safety reports ({totals.near_misses} near misses) · {totals.reports_closed} reports closed · {totals.actions_completed} corrective actions completed</p>
        {categories.length ? <p className="mt-1 text-slate-600">Hazards reported: {categories.map((entry) => `${entry.category} (${entry.count})`).join(', ')}</p> : null}
      </section>
      <section>
        <h3 className="font-semibold text-brand-900">What we learned</h3>
        {content.lessons.length === 0 ? <p className="mt-1 text-slate-500">No lessons this quarter.</p> : (
          <ol className="mt-1 list-decimal space-y-2 pl-5">
            {content.lessons.map((lesson, index) => (
              <li key={index}>
                <p><span className="font-semibold">{lesson.report_type}{lesson.hazard_categories.length ? ` · ${lesson.hazard_categories.join(', ')}` : ''}.</span> {lesson.lesson}</p>
                {lesson.contributing_factors.length ? <p className="text-slate-500">Contributing factors: {lesson.contributing_factors.join(', ')}</p> : null}
                {lesson.actions.length ? <p className="text-slate-500">What changed: {lesson.actions.map((action) => `${action.title} (${action.status.toLowerCase()})`).join('; ')}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
      <section>
        <h3 className="font-semibold text-brand-900">Other improvements</h3>
        {content.improvements.length === 0 ? <p className="mt-1 text-slate-500">None this quarter.</p> : (
          <ul className="mt-1 list-disc space-y-1 pl-5">{content.improvements.map((item, index) => <li key={index}>{item.title} <span className="text-slate-500">({item.action_type}; from {item.source_type === 'Other' ? 'another source' : item.source_type.toLowerCase()})</span></li>)}</ul>
        )}
      </section>
    </div>
  );
}

export function SafetyBulletinsPage() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const today = localToday();
  const quarters = useMemo(() => {
    const current = quarterOf(today);
    const list = [current];
    for (let i = 0; i < 4; i += 1) list.push(previousQuarter(list[list.length - 1]));
    return list;
  }, [today]);
  const [bulletins, setBulletins] = useState<SafetyBulletin[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [openId, setOpenId] = useState('');
  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [quarterStart, setQuarterStart] = useState(quarters[1].start);
  const [draft, setDraft] = useState<BulletinDraft | null>(null);
  const [choices, setChoices] = useState<BulletinChoices>(noChoices);
  const [title, setTitle] = useState('');
  const [introduction, setIntroduction] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState('');
  const [withdrawReason, setWithdrawReason] = useState('');

  const load = useCallback(async () => {
    const organizationId = userId ? await getCurrentOrganizationId(userId).catch(() => null) : null;
    const [bulletinResult, managerResult] = await Promise.all([
      supabase.from('safety_bulletins').select('id,period_start,period_end,title,introduction,content,published_at,withdrawn_at,withdraw_reason').order('period_start', { ascending: false }),
      organizationId ? supabase.rpc('is_organization_safety_manager', { target_organization_id: organizationId }) : Promise.resolve({ data: false, error: null }),
    ]);
    if (bulletinResult.error) return setError(bulletinResult.error.message);
    setBulletins((bulletinResult.data || []) as unknown as SafetyBulletin[]);
    setCanManage(managerResult.data === true);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  async function loadDraft() {
    setBusy(true);
    setFormError(null);
    const { data, error: draftError } = await supabase.rpc('safety_bulletin_draft', { target_period_start: quarterStart });
    setBusy(false);
    if (draftError) return setFormError(draftError.message);
    const quarter = quarters.find((entry) => entry.start === quarterStart) ?? quarterOf(quarterStart);
    setDraft(data as unknown as BulletinDraft);
    setChoices(noChoices);
    setTitle(defaultBulletinTitle(quarter.label));
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (!title.trim()) return setFormError('Give the bulletin a title.');
    const problem = bulletinProblem(draft, choices);
    if (problem) return setFormError(problem);
    setBusy(true);
    setFormError(null);
    const { error: publishError } = await supabase.rpc('publish_safety_bulletin', publishBulletinArgs(quarterStart, title, introduction, draft, choices));
    setBusy(false);
    if (publishError) return setFormError(publishError.message);
    setPreparing(false);
    setDraft(null);
    setIntroduction('');
    setMessage('Safety bulletin published to all members.');
    await load();
  }

  async function withdraw(bulletin: SafetyBulletin) {
    if (!withdrawReason.trim()) return setError('Say why the bulletin is being withdrawn.');
    setBusy(true);
    setError(null);
    const { error: withdrawError } = await supabase.rpc('withdraw_safety_bulletin', { target_bulletin_id: bulletin.id, reason: withdrawReason.trim() });
    setBusy(false);
    if (withdrawError) return setError(withdrawError.message);
    setWithdrawingId('');
    setWithdrawReason('');
    await load();
  }

  function toggle(list: string[], id: string) {
    return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
  }

  const visible = bulletins.filter((bulletin) => showWithdrawn || !bulletin.withdrawn_at);

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header className="print:hidden">
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700"><Link to="/sms">SMS Program</Link></p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">Safety Bulletins</h1>
        <p className="mt-2 text-sm text-slate-600">Each quarter, the Safety Manager shares what the organization learned from closed safety reports and completed corrective actions. Bulletins never say who reported what.</p>
      </header>
      {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 print:hidden" role="alert">{error}</p> : null}
      {message ? <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 print:hidden" role="status">{message}</p> : null}

      {canManage ? (
        <article className={`${card} print:hidden`} aria-label="Prepare a bulletin">
          {!preparing ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => { setPreparing(true); setMessage(null); }}>+ Prepare a bulletin</button> : (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-end gap-2">
                <label className="font-medium text-slate-700">Quarter
                  <select className={input} value={quarterStart} onChange={(event) => { setQuarterStart(event.target.value); setDraft(null); }}>
                    {quarters.map((quarter) => <option key={quarter.start} value={quarter.start}>{quarter.label}</option>)}
                  </select>
                </label>
                <button type="button" className="min-h-11 rounded-lg border border-brand-700 px-4 py-2 font-semibold text-brand-700" disabled={busy} onClick={() => void loadDraft()}>Build Draft</button>
                <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-slate-700" onClick={() => { setPreparing(false); setDraft(null); }}>Cancel</button>
              </div>
              {draft ? (
                <form aria-label="Bulletin draft" className="space-y-3" onSubmit={publish} noValidate>
                  <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Lessons use your closure summaries, never the reporter’s own words. Before publishing, rewrite any lesson that names a person, client, or place, or leave it out, and untick any corrective action whose title does.</p>
                  <label className="block font-medium text-slate-700">Title<input className={input} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></label>
                  <label className="block font-medium text-slate-700">Introduction<textarea className={`${input} min-h-20`} value={introduction} onChange={(event) => setIntroduction(event.target.value)} /></label>
                  <fieldset>
                    <legend className="font-semibold text-slate-800">Lessons from closed reports ({draft.lessons.length})</legend>
                    {draft.lessons.length === 0 ? <p className="text-slate-500">No reports were closed this quarter.</p> : null}
                    <ul className="mt-2 space-y-2">
                      {draft.lessons.map((lesson, index) => {
                        const id = lesson.report_id ?? String(index);
                        const included = !choices.excludedReports.includes(id);
                        return (
                          <li key={id} className="rounded-lg border border-slate-200 p-3">
                            <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={included} onChange={() => setChoices({ ...choices, excludedReports: toggle(choices.excludedReports, id) })} />Include lesson {index + 1}: {lesson.report_type}{lesson.hazard_categories.length ? ` · ${lesson.hazard_categories.join(', ')}` : ''}</label>
                            {included ? <label className="mt-2 block text-slate-700">Lesson as published<textarea aria-label={`Lesson ${index + 1}`} className={input} value={choices.rewrites[id] ?? lesson.lesson} onChange={(event) => setChoices({ ...choices, rewrites: { ...choices.rewrites, [id]: event.target.value } })} /></label> : null}
                            {included && lesson.actions.length ? (
                              <fieldset className="mt-2">
                                <legend className="text-slate-700">What changed (published with this lesson)</legend>
                                <ul className="mt-1 space-y-1">
                                  {lesson.actions.map((action, actionIndex) => {
                                    const actionId = action.action_id ?? `${id}-${actionIndex}`;
                                    return <li key={actionId}><label className="flex items-center gap-2"><input type="checkbox" checked={!choices.excludedActions.includes(actionId)} onChange={() => setChoices({ ...choices, excludedActions: toggle(choices.excludedActions, actionId) })} />{action.title} <span className="text-slate-500">({action.status.toLowerCase()})</span></label></li>;
                                  })}
                                </ul>
                              </fieldset>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                  <fieldset>
                    <legend className="font-semibold text-slate-800">Other completed improvements ({draft.improvements.length})</legend>
                    <ul className="mt-2 space-y-1">
                      {draft.improvements.map((item, index) => {
                        const id = item.action_id ?? String(index);
                        return <li key={id}><label className="flex items-center gap-2"><input type="checkbox" checked={!choices.excludedActions.includes(id)} onChange={() => setChoices({ ...choices, excludedActions: toggle(choices.excludedActions, id) })} />{item.title} <span className="text-slate-500">({item.action_type})</span></label></li>;
                      })}
                    </ul>
                  </fieldset>
                  {formError ? <p className="text-red-700" role="alert">{formError}</p> : null}
                  <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{busy ? 'Publishing...' : 'Publish Bulletin'}</button>
                </form>
              ) : formError ? <p className="text-red-700" role="alert">{formError}</p> : null}
            </div>
          )}
        </article>
      ) : null}

      <article className={`${card} print:border-0 print:shadow-none`} aria-label="Published bulletins">
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <h2 className="text-lg font-semibold text-brand-900">Published Bulletins</h2>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showWithdrawn} onChange={(event) => setShowWithdrawn(event.target.checked)} />Show withdrawn</label>
        </div>
        {visible.length === 0 ? <p className="mt-3 text-sm text-slate-500">No bulletins published yet.</p> : (
          <ul className="mt-3 space-y-2">
            {visible.map((bulletin) => {
              const open = openId === bulletin.id;
              return (
                <li key={bulletin.id} className={`rounded-lg border border-slate-200 ${open ? '' : 'print:hidden'}`}>
                  <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left text-sm print:hidden" aria-expanded={open} onClick={() => setOpenId(open ? '' : bulletin.id)}>
                    <span className="font-semibold text-slate-900">{bulletin.title}</span>
                    <span className="text-slate-500">{bulletin.withdrawn_at ? `Withdrawn: ${bulletin.withdraw_reason}` : `Published ${formatIsoDate(bulletin.published_at.slice(0, 10))}`}</span>
                  </button>
                  {open ? (
                    <div className="border-t border-slate-100 p-4 print:border-0 print:p-0">
                      <h2 className="hidden text-xl font-semibold text-brand-900 print:block">{bulletin.title}</h2>
                      <p className="mb-3 text-xs text-slate-500">{formatIsoDate(bulletin.period_start)} to {formatIsoDate(bulletin.period_end)}</p>
                      <BulletinBody content={bulletin.content} introduction={bulletin.introduction} />
                      <div className="mt-4 flex flex-wrap gap-3 text-sm print:hidden">
                        <button type="button" className="min-h-11 rounded-lg border border-brand-700 px-4 py-2 font-semibold text-brand-700" onClick={() => window.print()}>Print or Save as PDF</button>
                        {canManage && !bulletin.withdrawn_at ? (withdrawingId === bulletin.id ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <input aria-label="Reason for withdrawing" className="rounded-lg border border-slate-300 px-3 py-2" value={withdrawReason} onChange={(event) => setWithdrawReason(event.target.value)} />
                            <button type="button" className="font-semibold text-red-700" disabled={busy} onClick={() => void withdraw(bulletin)}>Confirm Withdraw</button>
                          </span>
                        ) : <button type="button" className="font-semibold text-slate-600" onClick={() => setWithdrawingId(bulletin.id)}>Withdraw</button>) : null}
                      </div>
                    </div>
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
