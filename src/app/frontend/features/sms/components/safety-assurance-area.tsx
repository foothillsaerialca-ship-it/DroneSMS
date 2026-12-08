/**
 * File purpose: Displays safety-assurance follow-up reviews and related operational action links.
 * Fallback/error behavior: Loading and persistence errors are surfaced in the component’s review state.
 * Known limitation: Review availability and visibility depend on Supabase RLS and current organization membership.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../../lib/supabase";
import { CorrectiveActionsPanel } from "./corrective-actions";

type AssuranceReview = {
  id: string;
  job_id: string;
  job_name_snapshot: string;
  service_type_snapshot: string | null;
  control_effectiveness: string;
  unexpected_issue: boolean;
  effectiveness_narrative: string | null;
  operational_action: string | null;
  unexpected_issue_narrative: string | null;
  follow_up_areas: string[];
  review_status: string;
  created_at: string;
  review_notes: string | null;
  reviewed_at: string | null;
  related_safety_event_ids: string[];
  resulting_action_links: Array<{ type: string; id?: string; note?: string }>;
};

export function SafetyAssuranceArea({
  organizationId,
  canReview = false,
}: {
  organizationId: string;
  canReview?: boolean;
}) {
  const [records, setRecords] = useState<AssuranceReview[]>([]),
    [selectedId, setSelectedId] = useState(""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("All"),
    [result, setResult] = useState("All"),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [notes, setNotes] = useState(""),
    [actionType, setActionType] = useState("No further action"),
    [actionReference, setActionReference] = useState(""),
    [error, setError] = useState<string | null>(null),
    [message, setMessage] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [hasMore, setHasMore] = useState(false);
  function resetActionState(review?: AssuranceReview) {
    setNotes(review?.review_notes || "");
    setActionType("No further action");
    setActionReference("");
  }
  async function load(offset = 0) {
    if (!organizationId) return;
    const { data, error } = await supabase
      .from("safety_assurance_reviews")
      .select(
        "id,job_id,job_name_snapshot,service_type_snapshot,control_effectiveness,unexpected_issue,effectiveness_narrative,operational_action,unexpected_issue_narrative,follow_up_areas,review_status,created_at,review_notes,reviewed_at,related_safety_event_ids,resulting_action_links",
      )
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .range(offset, offset + 99);
    if (error) setError(error.message);
    else {
      const page = (data || []) as AssuranceReview[];
      setRecords((current) => offset === 0 ? page : [...current, ...page]);
      setHasMore(page.length === 100);
    }
  }
  useEffect(() => {
    void load();
  }, [organizationId]);
  const visible = useMemo(
    () =>
      records.filter(
        (record) =>
          (status === "All" || record.review_status === status) &&
          (result === "All" || record.control_effectiveness === result) &&
          (!from || record.created_at.slice(0, 10) >= from) &&
          (!to || record.created_at.slice(0, 10) <= to) &&
          (!query ||
            `${record.job_name_snapshot} ${record.service_type_snapshot || ""}`
              .toLowerCase()
              .includes(query.toLowerCase())),
      ),
    [records, status, result, from, to, query],
  );
  const open = visible.filter((record) => record.review_status === "Open"),
    completed = visible.filter((record) => record.review_status !== "Open"),
    selected = records.find((record) => record.id === selectedId);
  async function complete() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    const actions =
      actionType === "No further action"
        ? []
        : [{ type: actionType, note: actionReference.trim() || undefined }];
    const { error } = await supabase.rpc("complete_safety_assurance_review", {
      target_review_id: selected.id,
      notes,
      action_links: actions,
    });
    setBusy(false);
    if (error) return setError(error.message);
    setMessage("Safety Assurance review completed and retained in history.");
    setSelectedId("");
    resetActionState();
    await load();
  }
  const list = (title: string, items: AssuranceReview[]) => (
    <section>
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-brand-900">{title}</h3>
        <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-bold">
          {items.length}
        </span>
      </div>
      <div className="mt-2 space-y-2">
        {items.map((record) => (
          <button
            type="button"
            key={record.id}
            onClick={() => {
              setSelectedId(record.id);
              resetActionState(record);
            }}
            className="w-full rounded-lg border bg-white p-3 text-left"
          >
            <b>{record.job_name_snapshot}</b>
            <span className="ml-2 text-sm text-slate-600">
              {record.control_effectiveness}
              {record.unexpected_issue ? " · Unexpected issue" : ""}
            </span>
            <p className="mt-1 text-xs text-slate-500">
              {record.service_type_snapshot || "Service not recorded"} ·{" "}
              {new Date(record.created_at).toLocaleDateString()} ·{" "}
              {record.review_status}
            </p>
          </button>
        ))}
        {!items.length ? (
          <p className="rounded-lg border border-dashed p-3 text-sm text-slate-500">
            No matching records.
          </p>
        ) : null}
      </div>
    </section>
  );
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700">
          Safety Assurance
        </p>
        <h2 className="text-lg font-semibold text-brand-900">
          Control-effectiveness reviews
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Internal post-operation records and permanent review history. These
          details are not included in client completion packets.
        </p>
      </div>
      {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}
      {message ? (
        <p className="mt-3 text-sm text-emerald-700">{message}</p>
      ) : null}
      <div className="mt-4 grid gap-2 sm:grid-cols-5">
        <input
          aria-label="Search job or service"
          className="rounded-lg border p-2 text-sm"
          type="search"
          placeholder="Search job or service"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <input
          aria-label="From date"
          className="rounded-lg border p-2 text-sm"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <input
          aria-label="To date"
          className="rounded-lg border p-2 text-sm"
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <select
          aria-label="Effectiveness result"
          className="rounded-lg border p-2 text-sm"
          value={result}
          onChange={(e) => setResult(e.target.value)}
        >
          <option>All</option>
          {["Yes", "Partially", "No", "Not Applicable"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="Review status"
          className="rounded-lg border p-2 text-sm"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option>All</option>
          <option>Open</option>
          <option>Completed</option>
          <option>Superseded</option>
          <option>Not Required</option>
        </select>
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        {list("Open Reviews", open)}
        {list("Completed Reviews & History", completed)}
      </div>
      {selected ? (
        <section className="mt-5 rounded-lg border border-brand-200 bg-brand-50 p-4">
          <div className="flex justify-between">
            <h3 className="font-semibold">
              Review: {selected.job_name_snapshot}
            </h3>
            <Link
              className="text-sm font-semibold text-brand-700"
              to={`/jobs/${selected.job_id}/hub`}
            >
              Open job
            </Link>
          </div>
          <dl className="mt-3 grid gap-2 text-sm">
            <div>
              <dt className="font-semibold">Control effectiveness</dt>
              <dd>{selected.control_effectiveness}</dd>
            </div>
            {selected.effectiveness_narrative ? (
              <div>
                <dt className="font-semibold">Operator explanation</dt>
                <dd>{selected.effectiveness_narrative}</dd>
              </div>
            ) : null}
            {selected.operational_action ? (
              <div>
                <dt className="font-semibold">Action during operation</dt>
                <dd>{selected.operational_action}</dd>
              </div>
            ) : null}
            {selected.unexpected_issue_narrative ? (
              <div>
                <dt className="font-semibold">Unexpected issue</dt>
                <dd>{selected.unexpected_issue_narrative}</dd>
              </div>
            ) : null}
            <div>
              <dt className="font-semibold">Follow-up areas</dt>
              <dd>{selected.follow_up_areas.join(", ") || "None"}</dd>
            </div>
          </dl>
          <div className="mt-4">
            <CorrectiveActionsPanel
              sourceType="Safety Assurance Review"
              sourceRecordId={selected.id}
              canReview={canReview}
            />
          </div>
          {selected.review_status === "Open" ? (
            <div className="mt-4 space-y-3">
              <label className="block text-sm font-medium">
                Review notes
                <textarea
                  className="mt-1 min-h-20 w-full rounded-lg border p-2"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
              <label className="block text-sm font-medium">
                Resulting action
                <select
                  className="mt-1 w-full rounded-lg border p-2"
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value)}
                >
                  {[
                    "No further action",
                    "Link or update hazard/control",
                    "Route to hazard-library review",
                    "Link safety event",
                    "Training follow-up",
                    "Procedure follow-up",
                    "Equipment follow-up",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {actionType !== "No further action" ? (
                <label className="block text-sm font-medium">
                  Action link or routing note
                  <input
                    className="mt-1 w-full rounded-lg border p-2"
                    value={actionReference}
                    onChange={(e) => setActionReference(e.target.value)}
                  />
                </label>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void complete()}
                className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white"
              >
                Complete review
              </button>
              <p className="text-xs text-slate-500">
                Hazard candidates continue through the existing Hazard Library
                review; this record stores the routing link and does not create
                a competing hazard system.
              </p>
            </div>
          ) : (
            <p className="mt-3 text-sm">
              <b>Review notes:</b> {selected.review_notes || "No notes"} ·
              completed{" "}
              {selected.reviewed_at
                ? new Date(selected.reviewed_at).toLocaleString()
                : "previously"}
            </p>
          )}
        </section>
      ) : null}
      {hasMore ? <button className="mt-4 rounded-lg border border-brand-700 px-4 py-2 text-sm font-semibold text-brand-700" type="button" onClick={() => void load(records.length)}>Load more assurance reviews</button> : null}
    </article>
  );
}
