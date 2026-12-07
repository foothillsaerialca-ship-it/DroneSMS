/**
 * File purpose: The proposal's "Check site" panel. It runs a site brief for the proposal's site address and offers the
 * brief's airspace findings as suggested values for the Airspace Review fields, each with an Apply button.
 * Fallback/error behavior: nothing changes until the user applies a suggestion; a saved proposal keeps each check (the brief
 * is saved to it and carries over to the job); for a proposal not saved yet, the page saves the check with the proposal, and
 * if that fails it opens the saved proposal with the reason shown here.
 * A failed check shows the reason and leaves the fields as they are.
 * Known issues: a proposal has no flight date, so the check is for today; weather is left to the JHA, which refreshes the brief.
 */
import { useEffect, useState } from 'react';
import { loadLatestBrief, runSiteBrief, type LatestBrief } from '../lib/site-brief-api';
import { normalizeAddress } from '../lib/brief-freshness';
import { authorizationStyle, formatInZone } from '../lib/site-brief-format';
import { proposalSuggestions, type ProposalAirspaceField } from '../lib/proposal-suggestions';

/** The radius the proposal check uses for nearby obstacles; the JHA refresh keeps it. */
export const PROPOSAL_OBSTACLE_RADIUS_NM = 1;

type Props = {
  proposalId: string | null;
  address: string;
  values: Record<ProposalAirspaceField, string>;
  onApply: (field: ProposalAirspaceField, value: string) => void;
  /** Called after each check with the address it ran for, and whether it was saved to the proposal. */
  onChecked?: (check: { address: string; saved: boolean }) => void;
  /** Shown until the next check, for example when a check could not be saved with a new proposal. */
  initialWarning?: string | null;
  disabled: boolean;
};

const buttonClass = 'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-brand-700 bg-white px-3 py-2 text-sm font-medium text-brand-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9';
const primaryButtonClass = 'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg bg-brand-700 px-3 py-2 text-sm font-medium text-white transition hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9';

export function ProposalSiteCheck({ proposalId, address, values, onApply, onChecked, initialWarning, disabled }: Props) {
  const [latest, setLatest] = useState<LatestBrief | null>(null);
  const [saved, setSaved] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [note, setNote] = useState<{ tone: 'error' | 'info'; text: string } | null>(initialWarning ? { tone: 'error', text: initialWarning } : null);

  useEffect(() => {
    if (!proposalId) return;
    let cancelled = false;
    void loadLatestBrief(proposalId, 'proposal').then((result) => {
      if (cancelled) return;
      if (result.latest) {
        setLatest(result.latest);
        setSaved(true);
      }
      if (result.error) setNote((current) => current ?? { tone: 'error', text: result.error as string });
    });
    return () => {
      cancelled = true;
    };
  }, [proposalId]);

  const trimmedAddress = address.replace(/\s+/g, ' ').trim();
  const canCheck = trimmedAddress.length >= 5;

  async function check() {
    setIsChecking(true);
    setNote(null);
    const result = await runSiteBrief({ proposalId: proposalId ?? undefined, address: trimmedAddress, obstacleRadiusNm: PROPOSAL_OBSTACLE_RADIUS_NM, refresh: true });
    setIsChecking(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: result.error });
      return;
    }
    setLatest({ id: result.snapshot?.id ?? null, createdAt: result.snapshot?.createdAt ?? result.brief.generatedAt, brief: result.brief, requestedAddress: trimmedAddress, obstacleRadiusNm: PROPOSAL_OBSTACLE_RADIUS_NM });
    setSaved(Boolean(result.snapshot));
    onChecked?.({ address: trimmedAddress, saved: Boolean(result.snapshot) });
    if (proposalId && !result.snapshot) setNote({ tone: 'info', text: `Checked, but not saved: ${result.snapshotError ?? 'it could not be saved to this proposal.'}` });
  }

  const suggestions = latest ? proposalSuggestions(latest.brief) : [];
  const pending = suggestions.filter((item) => values[item.field] !== item.value);
  const addressChanged = latest?.requestedAddress != null && canCheck && normalizeAddress(latest.requestedAddress) !== normalizeAddress(trimmedAddress);
  const authorization = latest ? authorizationStyle(latest.brief.authorization.status) : null;

  return (
    <section className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 sm:col-span-2 sm:p-4" aria-label="Site check">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-brand-900">Check the site address</h3>
          <p className="mt-1 text-xs text-slate-600" id="site-check-help">
            Pulls the airspace, LAANC grid, nearby airports and restrictions for the site address from FAA data. Review each value and apply the ones you accept.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" className={primaryButtonClass} disabled={disabled || isChecking || !canCheck} onClick={() => void check()} aria-describedby="site-check-help">
            {isChecking ? 'Checking…' : 'Check site'}
          </button>
          {pending.length > 1 ? (
            <button type="button" className={buttonClass} disabled={disabled || isChecking} onClick={() => pending.forEach((item) => onApply(item.field, item.value))}>Apply all ({pending.length})</button>
          ) : null}
        </div>
      </div>

      {!canCheck && !latest ? <p className="mt-2 text-xs text-slate-500">Enter the site address above to check it.</p> : null}

      {note ? (
        <p className={`mt-3 rounded-md border p-2 text-xs ${note.tone === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-blue-200 bg-white text-slate-700'}`} role={note.tone === 'error' ? 'alert' : 'status'}>
          {note.text}
        </p>
      ) : null}

      {latest && authorization ? (
        <div className="mt-3 space-y-3">
          <div className={`rounded-md border p-3 text-sm ${authorization.className}`} aria-label="Site check result">
            <p className="text-xs font-semibold uppercase tracking-wide">{authorization.label}</p>
            <p className="mt-1 font-semibold">{latest.brief.authorization.headline}</p>
            <p className="mt-1 text-xs opacity-90">
              Checked {formatInZone(latest.createdAt, latest.brief.timeZone)} for {latest.brief.location.matchedAddress ?? latest.requestedAddress ?? 'the site'}.
              {' '}{saved ? 'Saved with this proposal; it carries over to the job.' : 'It will be saved with the proposal when you save it.'}
            </p>
          </div>

          {addressChanged ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" role="note" aria-label="Site check out of date">
              The site address has changed since this check. Check the site again before applying.
            </p>
          ) : null}

          {suggestions.length ? (
            <ul className="divide-y divide-blue-100">
              {suggestions.map((item) => {
                const applied = values[item.field] === item.value;
                return (
                  <li key={item.field} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-start sm:justify-between" aria-label={`Suggestion for ${item.label}`}>
                    <div className="min-w-0 text-sm">
                      <p className="font-medium text-slate-800">{item.label}: <span className="font-semibold text-brand-900">{item.value}</span></p>
                      <p className="text-xs text-slate-600">{item.note}</p>
                      {!applied && values[item.field] ? <p className="text-xs text-slate-500">Current: {values[item.field]}</p> : null}
                    </div>
                    {applied ? (
                      <span className="inline-flex w-fit items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">Applied</span>
                    ) : (
                      <button type="button" className={buttonClass} disabled={disabled || isChecking} onClick={() => onApply(item.field, item.value)} aria-label={`Apply ${item.label}: ${item.value}`}>Apply</button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-slate-600">The check could not determine the airspace for this address. Fill these fields manually.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
