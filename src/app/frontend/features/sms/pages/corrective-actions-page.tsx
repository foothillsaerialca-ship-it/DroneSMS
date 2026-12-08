/**
 * File purpose: The organization's corrective action register: open, overdue, and awaiting-verification actions, plus the caller's own actions.
 * Fallback/error behavior: Load failures are shown inline; filters work on the records already loaded.
 * Known limitation: Loads the 500 most recent actions; older verified or cancelled actions are not listed.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { todayIsoDate } from '../../../lib/date-utils';
import { useAuth } from '../../auth/components/use-auth';
import {
  type CorrectiveAction,
  correctiveActionColumns,
  CorrectiveActionForm,
  CorrectiveActionList,
  usePersonnelOptions,
} from '../components/corrective-actions';
import {
  type CorrectiveActionDraft,
  correctiveActionRpcArgs,
  isCorrectiveActionOpen,
  isCorrectiveActionOverdue,
} from '../lib/corrective-actions';

type View = 'open' | 'mine' | 'overdue' | 'verify' | 'all';

const views: { id: View; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'mine', label: 'Assigned to me' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'verify', label: 'Awaiting verification' },
  { id: 'all', label: 'All' },
];

export function CorrectiveActionsPage() {
  const { session } = useAuth();
  const personnel = usePersonnelOptions();
  const [actions, setActions] = useState<CorrectiveAction[]>([]);
  const [canReview, setCanReview] = useState(false);
  const [view, setView] = useState<View>('open');
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.from('corrective_actions').select(correctiveActionColumns)
      .order('created_at', { ascending: false }).limit(500);
    if (loadError) return setError(loadError.message);
    setError(null);
    setActions((data || []) as unknown as CorrectiveAction[]);
  }, []);

  useEffect(() => {
    if (!session?.user.id) return;
    void load();
    void supabase.from('profiles').select('organization_id').eq('id', session.user.id).single().then(async ({ data }) => {
      if (!data?.organization_id) return;
      const { data: reviewer } = await supabase.rpc('is_organization_safety_manager', { target_organization_id: String(data.organization_id) });
      setCanReview(reviewer === true);
    });
  }, [session?.user.id, load]);

  const myPersonnelIds = useMemo(
    () => new Set(personnel.filter((person) => person.user_id && person.user_id === session?.user.id).map((person) => person.id)),
    [personnel, session?.user.id],
  );
  const today = todayIsoDate();
  const counts = useMemo(() => ({
    open: actions.filter((action) => isCorrectiveActionOpen(action.status)).length,
    overdue: actions.filter((action) => isCorrectiveActionOverdue(action, today)).length,
    verify: actions.filter((action) => action.status === 'Complete').length,
  }), [actions, today]);
  const visible = actions.filter((action) => {
    switch (view) {
      case 'open': return isCorrectiveActionOpen(action.status);
      case 'mine': return Boolean(action.owner_personnel_id && myPersonnelIds.has(action.owner_personnel_id)) && isCorrectiveActionOpen(action.status);
      case 'overdue': return isCorrectiveActionOverdue(action, today);
      case 'verify': return action.status === 'Complete';
      default: return true;
    }
  });

  async function addOther(draft: CorrectiveActionDraft) {
    const { error: createError } = await supabase.rpc('create_corrective_action', correctiveActionRpcArgs('Other', null, draft));
    if (createError) return createError.message;
    setAdding(false);
    await load();
    return null;
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700">Safety Assurance</p>
        <h1 className="mt-1 text-2xl font-semibold text-brand-900">Corrective Actions</h1>
        <p className="mt-2 text-sm text-slate-600">
          Every action from a safety report, safety event, or Safety Assurance review, from assignment through verified effectiveness.
          {' '}<Link className="font-semibold text-brand-700 underline" to="/sms">Back to SMS</Link>
        </p>
      </header>

      <div className="grid gap-2 sm:grid-cols-3">
        <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm"><b className="block text-2xl text-brand-900">{counts.open}</b>Open</p>
        <p className={`rounded-xl border p-3 text-sm ${counts.overdue ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-white'}`}><b className="block text-2xl text-brand-900">{counts.overdue}</b>Overdue</p>
        <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm"><b className="block text-2xl text-brand-900">{counts.verify}</b>Awaiting verification</p>
      </div>

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter corrective actions">
            {views.map((option) => (
              <button key={option.id} type="button" aria-pressed={view === option.id}
                className={`min-h-11 rounded-lg px-3 py-2 text-sm font-medium ${view === option.id ? 'bg-brand-700 text-white' : 'border border-slate-300 text-slate-700'}`}
                onClick={() => setView(option.id)}>{option.label}</button>
            ))}
          </div>
          {canReview && !adding ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => setAdding(true)}>+ Add action from another source</button> : null}
        </div>
        {adding ? (
          <div className="mt-3">
            <CorrectiveActionForm personnel={personnel} onSave={addOther} onCancel={() => setAdding(false)}
              intro="For findings from audits, meetings, or anything not already in DroneSMS. Add actions for reports, events, and assurance reviews from those records so they stay linked." />
          </div>
        ) : null}
        {error ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
        <div className="mt-4">
          <CorrectiveActionList actions={visible} personnel={personnel} canReview={canReview} onChanged={load} showSource
            emptyText={view === 'all' ? 'No corrective actions yet.' : 'Nothing here right now.'} />
        </div>
      </article>
    </section>
  );
}
