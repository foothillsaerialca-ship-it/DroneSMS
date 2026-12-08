/**
 * File purpose: Post-incident checklist fields for new Safety Events, and an editor on recorded events that saves through the database function.
 * Fallback/error behavior: Save failures are shown inline and the unsaved answers are kept.
 * Known limitation: The database refuses changes from read-only members; the editor shows that refusal rather than hiding itself.
 */
import { useState } from 'react';
import { supabase } from '../../../lib/supabase';
import {
  type PostIncidentAnswer,
  postIncidentChecklistItems,
  postIncidentProgress,
  type PostIncidentStates,
  setPostIncidentAnswer,
} from '../lib/post-incident-checklist';

const answers: { value: PostIncidentAnswer | ''; label: string }[] = [
  { value: '', label: 'Outstanding' },
  { value: 'done', label: 'Done' },
  { value: 'not_applicable', label: 'N/A' },
];

export function PostIncidentChecklistFields({ states, onChange, disabled = false, idPrefix }: {
  states: PostIncidentStates;
  onChange: (states: PostIncidentStates) => void;
  disabled?: boolean;
  idPrefix: string;
}) {
  return (
    <ul className="space-y-2">
      {postIncidentChecklistItems.map((item) => (
        <li key={item.key} className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <p className="font-medium text-slate-800" id={`${idPrefix}-${item.key}`}>{item.label}</p>
            <p className="text-xs text-slate-500">{item.help}</p>
          </div>
          <div className="flex shrink-0 gap-1" role="radiogroup" aria-labelledby={`${idPrefix}-${item.key}`}>
            {answers.map((answer) => {
              const selected = (states[item.key] || '') === answer.value;
              return (
                <button key={answer.label} type="button" role="radio" aria-checked={selected} disabled={disabled}
                  className={`min-h-9 rounded-md border px-2 py-1 text-xs font-semibold ${selected
                    ? answer.value === 'done' ? 'border-emerald-700 bg-emerald-700 text-white' : answer.value ? 'border-slate-600 bg-slate-600 text-white' : 'border-amber-500 bg-amber-50 text-amber-900'
                    : 'border-slate-300 bg-white text-slate-600'}`}
                  onClick={() => onChange(setPostIncidentAnswer(states, item.key, answer.value))}>
                  {answer.label}
                </button>
              );
            })}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PostIncidentChecklistSummary({ eventId, initialStates, initialNotes, onSaved }: {
  eventId: string;
  initialStates: PostIncidentStates;
  initialNotes: string | null;
  onSaved: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [states, setStates] = useState(initialStates);
  const [notes, setNotes] = useState(initialNotes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = postIncidentProgress(initialStates);

  async function save() {
    setBusy(true);
    setError(null);
    const { error: saveError } = await supabase.rpc('save_post_incident_checklist', {
      target_event_id: eventId, states, notes: notes.trim() || undefined,
    });
    setBusy(false);
    if (saveError) return setError(saveError.message);
    setOpen(false);
    await onSaved();
  }

  return (
    <div className={`rounded-md border p-2 text-sm ${saved.complete ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={saved.complete ? 'text-emerald-900' : 'text-amber-900'}>
          <span className="font-medium">Post-incident checklist:</span> {saved.addressed} of {saved.total} addressed
        </p>
        <button type="button" className="text-sm font-semibold text-brand-700" aria-expanded={open}
          onClick={() => { setOpen(!open); setStates(initialStates); setNotes(initialNotes || ''); setError(null); }}>
          {open ? 'Close' : saved.complete ? 'View' : 'Update'}
        </button>
      </div>
      {initialNotes && !open ? <p className="mt-1 text-slate-700">{initialNotes}</p> : null}
      {open ? (
        <div className="mt-2 space-y-2">
          <PostIncidentChecklistFields states={states} onChange={setStates} disabled={busy} idPrefix={`pic-${eventId}`} />
          <label className="block text-sm font-medium text-slate-700">
            Notes
            <textarea className="mt-1 min-h-16 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm" value={notes} maxLength={4000}
              onChange={(event) => setNotes(event.target.value)} placeholder="Where photos and logs are kept, who was notified, and when." />
          </label>
          {error ? <p className="text-sm font-medium text-red-700" role="alert">{error}</p> : null}
          <button type="button" className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save Checklist'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
