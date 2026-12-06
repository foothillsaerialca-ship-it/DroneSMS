/**
 * File purpose: On the job page, says when the job's latest saved site brief needs a refresh and links to the site brief page.
 * Fallback/error behavior: renders nothing while loading, when no brief is saved, when the brief is current, or if loading fails.
 * Known issues: re-evaluated when the job's date or address changes on the page; the brief list is loaded once per visit.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listSavedBriefs, type SavedBriefSummary } from '../lib/site-brief-api';
import { briefFreshness, recordFromSummary, type FreshnessJob } from '../lib/brief-freshness';

export function SiteBriefStatusNote({ jobId, job }: { jobId: string; job: FreshnessJob }) {
  const [latest, setLatest] = useState<SavedBriefSummary | null>(null);
  useEffect(() => {
    let cancelled = false;
    void listSavedBriefs(jobId).then((result) => {
      if (!cancelled) setLatest(result.briefs[0] ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  if (!latest) return null;
  const freshness = briefFreshness(recordFromSummary(latest), job, Date.now());
  if (!freshness.stale) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 sm:flex-row sm:items-start sm:justify-between" role="note" aria-label="Site brief needs refresh">
      <div>
        <p className="font-semibold">The site brief for this job needs a refresh:</p>
        <ul className="mt-1 list-disc pl-5">{freshness.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      </div>
      <Link to={`/jobs/${jobId}/site-intel`} className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-900 sm:min-h-9">
        Refresh site brief
      </Link>
    </div>
  );
}
