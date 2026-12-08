/**
 * File purpose: Shared corrective action UI: a list with owner and Safety Manager steps, and a panel that adds actions to one source record.
 * Fallback/error behavior: Load and RPC failures are shown inline; the list keeps its last loaded state.
 * Known limitation: Owner detection relies on the owner's personnel record being linked to their user account.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { todayIsoDate } from '../../../lib/date-utils';
import { useAuth } from '../../auth/components/use-auth';
import {
  blankCorrectiveAction,
  type CorrectiveActionDraft,
  auditFindingActionRpcArgs,
  correctiveActionRpcArgs,
  type CorrectiveActionSourceType,
  correctiveActionTypes,
  formatCorrectiveActionNumber,
  isCorrectiveActionOverdue,
  nextCorrectiveActionStep,
  validateCorrectiveAction,
} from '../lib/corrective-actions';

export type CorrectiveAction = {
  id: string;
  action_number: number;
  source_type: string;
  safety_report_id: string | null;
  safety_event_id: string | null;
  assurance_review_id: string | null;
  audit_finding_id?: string | null;
  job_id: string | null;
  title: string;
  description: string | null;
  action_type: string;
  owner_personnel_id: string | null;
  due_date: string | null;
  status: string;
  completion_notes: string | null;
  completed_at: string | null;
  verification_notes: string | null;
  verified_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
  jobs?: { name: string } | null;
  safety_reports?: { report_number: number } | null;
};

export type PersonnelOption = { id: string; full_name: string; user_id: string | null; archived_at: string | null };

export const correctiveActionColumns =
  'id,action_number,source_type,safety_report_id,safety_event_id,assurance_review_id,audit_finding_id,job_id,title,description,action_type,owner_personnel_id,due_date,status,completion_notes,completed_at,verification_notes,verified_at,cancellation_reason,created_at,jobs(name),safety_reports(report_number)';

type Activity = { id: string; activity: string; note: string | null; created_at: string };

export function usePersonnelOptions() {
  const [personnel, setPersonnel] = useState<PersonnelOption[]>([]);
  useEffect(() => {
    let active = true;
    void supabase.from('personnel').select('id,full_name,user_id,archived_at').order('full_name').then(({ data }) => {
      if (active) setPersonnel((data || []) as PersonnelOption[]);
    });
    return () => { active = false; };
  }, []);
  return personnel;
}

function sourceLabel(action: CorrectiveAction) {
  if (action.source_type === 'Safety Report') {
    return action.safety_reports ? `Safety report SR-${String(action.safety_reports.report_number).padStart(3, '0')}` : 'Safety report';
  }
  return action.source_type === 'Other' ? 'Other source' : action.source_type;
}

const statusStyle: Record<string, string> = {
  Open: 'bg-amber-100 text-amber-900',
  'In Progress': 'bg-brand-50 text-brand-800',
  Complete: 'bg-sky-100 text-sky-900',
  Verified: 'bg-emerald-100 text-emerald-900',
  Cancelled: 'bg-slate-100 text-slate-600',
};

function ActionRow({ action, personnel, canReview, onChanged, showSource }: {
  action: CorrectiveAction;
  personnel: PersonnelOption[];
  canReview: boolean;
  onChanged: () => Promise<void> | void;
  showSource: boolean;
}) {
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const owner = personnel.find((person) => person.id === action.owner_personnel_id);
  const isOwner = Boolean(owner?.user_id && owner.user_id === session?.user.id);
  const canWork = (isOwner || canReview) && (action.status === 'Open' || action.status === 'In Progress');
  const overdue = isCorrectiveActionOverdue(action, todayIsoDate());

  useEffect(() => {
    if (!open) return;
    let active = true;
    void supabase.from('corrective_action_activity').select('id,activity,note,created_at')
      .eq('corrective_action_id', action.id).order('created_at').then(({ data }) => {
        if (active) setActivity((data || []) as Activity[]);
      });
    return () => { active = false; };
  }, [open, action.id, action.status]);

  async function run(step: 'start' | 'complete' | 'verify' | 'return' | 'cancel') {
    const needsNote = step !== 'start';
    if (needsNote && !note.trim()) {
      return setError(step === 'complete' ? 'Describe what was done as completion evidence.'
        : step === 'cancel' ? 'Give a reason for cancelling.' : 'Explain how effectiveness was checked.');
    }
    setBusy(true);
    setError(null);
    const { error: stepError } = step === 'start' || step === 'complete'
      ? await supabase.rpc('update_corrective_action_progress', { target_action_id: action.id, new_status: step === 'start' ? 'In Progress' : 'Complete', notes: note.trim() || undefined })
      : step === 'cancel'
        ? await supabase.rpc('cancel_corrective_action', { target_action_id: action.id, reason: note.trim() })
        : await supabase.rpc('verify_corrective_action', { target_action_id: action.id, effective: step === 'verify', notes: note.trim() });
    setBusy(false);
    if (stepError) return setError(stepError.message);
    setNote('');
    await onChanged();
  }

  return (
    <li className="rounded-lg border border-slate-200 bg-white">
      <button type="button" className="flex w-full flex-col gap-1 p-3 text-left text-sm" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="flex flex-wrap items-center justify-between gap-2">
          <b className="text-slate-900">{formatCorrectiveActionNumber(action.action_number)} · {action.title}</b>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusStyle[action.status] || 'bg-slate-100'}`}>{action.status}</span>
        </span>
        <span className="text-xs text-slate-500">
          {action.action_type} · Owner: {owner?.full_name || 'Unassigned'}
          {action.due_date ? <> · Due {action.due_date}{overdue ? <b className="text-red-700"> (overdue)</b> : null}</> : null}
          {showSource ? ` · ${sourceLabel(action)}${action.jobs?.name ? ` · ${action.jobs.name}` : ''}` : ''}
        </span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-slate-200 p-3 text-sm">
          <p className="text-slate-600">{nextCorrectiveActionStep(action.status)}</p>
          {action.description ? <p className="whitespace-pre-wrap text-slate-700">{action.description}</p> : null}
          {action.job_id ? <Link className="text-brand-700 underline" to={`/jobs/${action.job_id}/hub`}>Open {action.jobs?.name || 'job'}</Link> : null}
          {action.completion_notes ? <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Completion evidence:</b> {action.completion_notes}</p> : null}
          {action.verification_notes ? <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Verification:</b> {action.verification_notes}</p> : null}
          {action.cancellation_reason ? <p className="rounded bg-slate-50 p-2 text-slate-700"><b>Cancelled:</b> {action.cancellation_reason}</p> : null}

          {canWork || (canReview && action.status !== 'Verified' && action.status !== 'Cancelled') ? (
            <div className="space-y-2">
              <label className="block font-medium text-slate-700">
                Notes
                <span className="block text-xs font-normal text-slate-500">Completion evidence, how effectiveness was checked, or a reason for cancelling.</span>
                <textarea className="mt-1 min-h-16 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={note} onChange={(event) => setNote(event.target.value)} />
              </label>
              {error ? <p className="text-red-700" role="alert">{error}</p> : null}
              <div className="flex flex-wrap gap-2">
                {canWork && action.status === 'Open' ? <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-brand-700 px-3 py-2 font-semibold text-brand-700" onClick={() => void run('start')}>Start</button> : null}
                {canWork ? <button type="button" disabled={busy} className="min-h-11 rounded-lg bg-brand-700 px-3 py-2 font-semibold text-white" onClick={() => void run('complete')}>Mark Complete</button> : null}
                {canReview && action.status === 'Complete' ? (
                  <>
                    <button type="button" disabled={busy} className="min-h-11 rounded-lg bg-emerald-700 px-3 py-2 font-semibold text-white" onClick={() => void run('verify')}>Verify Effective</button>
                    <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700" onClick={() => void run('return')}>Return for More Work</button>
                  </>
                ) : null}
                {canReview && action.status !== 'Verified' && action.status !== 'Cancelled' ? <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-red-300 px-3 py-2 font-semibold text-red-700" onClick={() => void run('cancel')}>Cancel Action</button> : null}
              </div>
            </div>
          ) : null}

          {activity.length ? (
            <ol className="space-y-1 border-l-2 border-slate-200 pl-3 text-xs text-slate-600">
              {activity.map((entry) => (
                <li key={entry.id}><b>{entry.activity}</b> · {new Date(entry.created_at).toLocaleString()}{entry.note ? ` — ${entry.note}` : ''}</li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function CorrectiveActionList({ actions, personnel, canReview, onChanged, showSource = false, emptyText }: {
  actions: CorrectiveAction[];
  personnel: PersonnelOption[];
  canReview: boolean;
  onChanged: () => Promise<void> | void;
  showSource?: boolean;
  emptyText: string;
}) {
  if (!actions.length) return <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">{emptyText}</p>;
  return (
    <ul className="space-y-2">
      {actions.map((action) => <ActionRow key={action.id} action={action} personnel={personnel} canReview={canReview} onChanged={onChanged} showSource={showSource} />)}
    </ul>
  );
}

const sourceColumn: Record<Exclude<CorrectiveActionSourceType, 'Other'>, string> = {
  'Safety Report': 'safety_report_id',
  'Safety Event': 'safety_event_id',
  'Safety Assurance Review': 'assurance_review_id',
  'Internal Audit': 'audit_finding_id',
};

/** Form for a new corrective action. onSave returns an error message, or null on success. */
export function CorrectiveActionForm({ personnel, onSave, onCancel, intro }: {
  personnel: PersonnelOption[];
  onSave: (draft: CorrectiveActionDraft) => Promise<string | null>;
  onCancel: () => void;
  intro?: string;
}) {
  const [draft, setDraft] = useState<CorrectiveActionDraft>(blankCorrectiveAction);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validateCorrectiveAction(draft);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const saveError = await onSave(draft);
    setBusy(false);
    if (saveError) return setError(saveError);
    setDraft(blankCorrectiveAction);
  }

  return (
    <form className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm sm:grid-cols-2" onSubmit={submit} noValidate>
      {intro ? <p className="text-slate-600 sm:col-span-2">{intro}</p> : null}
      <label className="block font-medium text-slate-700 sm:col-span-2">What will change? <span className="text-red-700">*</span>
        <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.title} maxLength={200} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
      </label>
      <label className="block font-medium text-slate-700">Type
        <select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.actionType} onChange={(event) => setDraft({ ...draft, actionType: event.target.value })}>
          {correctiveActionTypes.map((type) => <option key={type}>{type}</option>)}
        </select>
      </label>
      <label className="block font-medium text-slate-700">Owner
        <select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.ownerPersonnelId} onChange={(event) => setDraft({ ...draft, ownerPersonnelId: event.target.value })}>
          <option value="">Unassigned</option>
          {personnel.filter((person) => !person.archived_at).map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
        </select>
      </label>
      <label className="block font-medium text-slate-700">Due date
        <input type="date" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.dueDate} onChange={(event) => setDraft({ ...draft, dueDate: event.target.value })} />
      </label>
      <label className="block font-medium text-slate-700 sm:col-span-2">Details
        <textarea className="mt-1 min-h-16 w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </label>
      {error ? <p className="text-red-700 sm:col-span-2" role="alert">{error}</p> : null}
      <div className="flex gap-2 sm:col-span-2">
        <button className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white disabled:bg-slate-400" disabled={busy}>{busy ? 'Saving...' : 'Add Action'}</button>
        <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-slate-700" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Corrective actions for one source record, with a form for Safety Managers to add more. */
export function CorrectiveActionsPanel({ sourceType, sourceRecordId, canReview, canAdd = true, onChanged }: {
  sourceType: Exclude<CorrectiveActionSourceType, 'Other'>;
  sourceRecordId: string;
  canReview: boolean;
  canAdd?: boolean;
  onChanged?: () => void;
}) {
  const personnel = usePersonnelOptions();
  const [actions, setActions] = useState<CorrectiveAction[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.from('corrective_actions').select(correctiveActionColumns)
      .eq(sourceColumn[sourceType], sourceRecordId).order('created_at');
    if (loadError) return setError(loadError.message);
    setError(null);
    setActions((data || []) as unknown as CorrectiveAction[]);
  }, [sourceType, sourceRecordId]);

  useEffect(() => { void load(); }, [load]);

  async function changed() {
    await load();
    onChanged?.();
  }

  async function save(draft: CorrectiveActionDraft) {
    const { error: createError } = sourceType === 'Internal Audit'
      ? await supabase.rpc('raise_audit_finding_action', auditFindingActionRpcArgs(sourceRecordId, draft))
      : await supabase.rpc('create_corrective_action', correctiveActionRpcArgs(sourceType, sourceRecordId, draft));
    if (createError) return createError.message;
    setAdding(false);
    await changed();
    return null;
  }

  return (
    <section className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3" aria-label="Corrective actions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-800">Corrective Actions</h4>
        {canReview && canAdd && !adding ? <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => setAdding(true)}>+ Add corrective action</button> : null}
      </div>
      {adding ? <CorrectiveActionForm personnel={personnel} onSave={save} onCancel={() => setAdding(false)} /> : null}
      {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      <CorrectiveActionList actions={actions} personnel={personnel} canReview={canReview} onChanged={changed} emptyText="No corrective actions yet." />
    </section>
  );
}
