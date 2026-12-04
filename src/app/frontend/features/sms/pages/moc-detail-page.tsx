/**
 * File purpose: Renders and manages an individual management-of-change review record.
 * Fallback/error behavior: Missing records, service errors, and locked records are shown with safe action states.
 * Known limitation: Record transitions and exports depend on current user authorization and server-side workflow rules.
 */
import { type FormEvent, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Database } from "@backend/integrations/supabase/database.types";
import { supabase } from "../../../lib/supabase";
import { downloadXlsx } from "../../../lib/xlsx-writer";
import {
  canApproveMoc,
  displayUserIdentity,
  formatMocName,
  mocImpactQuestions,
} from "../lib/management-of-change";
import { buildMocWorkbook, mocExportFileName } from "../lib/moc-export";
import { loadMocExportData } from "../lib/moc-export-data";

type Action = {
  id: string;
  description: string;
  owner_id: string | null;
  due_date: string | null;
  required_before_operational_use: boolean;
  status: string;
  completion_date: string | null;
  notes_or_evidence: string | null;
};
type Moc = {
  id: string;
  moc_number: number;
  title: string;
  description: string | null;
  source: string;
  change_type: string;
  status: string;
  created_at: string;
  initiated_by: string;
  impact_review: Record<string, string>;
  external_documents_reviewed: boolean | null;
  external_document_notes: string | null;
  external_document_reference: string | null;
  people_informed: string | null;
  safety_review_decision: string | null;
  safety_reviewed_at: string | null;
  safety_review_comments: string | null;
  operational_acceptance_role: string | null;
  operational_accepted_at: string | null;
  follow_up_required: boolean | null;
  follow_up_date: string | null;
  follow_up_responsible_id: string | null;
  follow_up_unnecessary_reason: string | null;
  change_worked_as_intended: string | null;
  controls_effective: string | null;
  unexpected_hazards_or_events: string | null;
  additional_corrective_actions: string | null;
  final_closure_decision: string | null;
  operational_capabilities: { name: string; status: string } | null;
  equipment: { name: string } | null;
  job_safety_events: { category: string } | null;
  management_of_change_actions: Action[];
  management_of_change_activity: {
    id: string;
    action: string;
    details: Record<string, string>;
    created_at: string;
    performed_by: string | null;
  }[];
};
export function MocDetailPage() {
  const { mocId } = useParams();
  const [moc, setMoc] = useState<Moc | null>(null);
  const [personnel, setPersonnel] = useState<
    { id: string; full_name: string }[]
  >([]);
  const [initiatorName, setInitiatorName] = useState("Loading user…");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [action, setAction] = useState({
    description: "",
    owner_id: "",
    due_date: "",
    required: false,
    notes: "",
  });
  async function load() {
    const [m, p] = await Promise.all([
      supabase
        .from("management_of_change")
        .select(
          "id,moc_number,title,description,source,change_type,status,created_at,initiated_by,impact_review,external_documents_reviewed,external_document_notes,external_document_reference,people_informed,safety_review_decision,safety_reviewed_at,safety_review_comments,operational_acceptance_role,operational_accepted_at,follow_up_required,follow_up_date,follow_up_responsible_id,follow_up_unnecessary_reason,change_worked_as_intended,controls_effective,unexpected_hazards_or_events,additional_corrective_actions,final_closure_decision,operational_capabilities(name,status),equipment(name),job_safety_events(category),management_of_change_actions(id,description,owner_id,due_date,required_before_operational_use,status,completion_date,notes_or_evidence),management_of_change_activity(id,action,details,created_at,performed_by)",
        )
        .eq("id", mocId || "")
        .single(),
      supabase
        .from("personnel")
        .select("id,full_name")
        .eq("status", "Active")
        .order("full_name"),
    ]);
    if (m.error || p.error) {
      setError(
        m.error?.message || p.error?.message || "Unable to load review.",
      );
      return;
    }
    const loadedMoc = m.data as unknown as Moc;
    setMoc(loadedMoc);
    setPersonnel(p.data || []);
    setInitiatorName("Loading user…");
    const [identityResult, userResult] = await Promise.all([
      supabase
        .from("personnel")
        .select("full_name,email")
        .eq("user_id", loadedMoc.initiated_by)
        .maybeSingle(),
      supabase.auth.getUser(),
    ]);
    const currentUser = userResult.data.user;
    const fallbackEmail =
      currentUser?.id === loadedMoc.initiated_by ? currentUser.email : null;
    setInitiatorName(
      displayUserIdentity(
        identityResult.error ? null : identityResult.data,
        fallbackEmail,
      ),
    );
  }
  useEffect(() => {
    void load();
  }, [mocId]);
  async function save(
    fields: Database["public"]["Tables"]["management_of_change"]["Update"],
    success = "Review saved.",
  ) {
    if (!moc) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase
      .from("management_of_change")
      .update(fields)
      .eq("id", moc.id);
    setBusy(false);
    if (error) setError(error.message);
    else {
      setMessage(success);
      await load();
    }
  }
  async function transition(
    requestedStatus: string,
    success: string,
    note: string | null = null,
  ) {
    if (!moc) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("transition_management_of_change", {
      target_moc_id: moc.id,
      requested_status: requestedStatus,
      transition_note: note ?? undefined,
    });
    setBusy(false);
    if (error) setError(error.message);
    else {
      setMessage(success);
      await load();
    }
  }
  async function addAction(e: FormEvent) {
    e.preventDefault();
    if (!moc || !action.description.trim()) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase
      .from("management_of_change_actions")
      .insert({
        moc_id: moc.id,
        description: action.description.trim(),
        owner_id: action.owner_id || null,
        due_date: action.due_date || null,
        required_before_operational_use: action.required,
        notes_or_evidence: action.notes || null,
      });
    setBusy(false);
    if (error) setError(error.message);
    else {
      setAction({
        description: "",
        owner_id: "",
        due_date: "",
        required: false,
        notes: "",
      });
      await load();
    }
  }
  async function completeAction(actionId: string) {
    if (!moc || busy) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase
      .from("management_of_change_actions")
      .update({ status: "Complete", completion_date: new Date().toISOString().slice(0, 10) })
      .eq("id", actionId)
      .eq("moc_id", moc.id);
    setBusy(false);
    if (error) setError(error.message);
    else await load();
  }
  async function approve() {
    if (!moc) return;
    if (!canApproveMoc(moc.management_of_change_actions, moc.impact_review, moc.safety_review_comments || "")) {
      setError("Complete the impact review, add reviewer comments for any No or Unsure answer, and complete all required actions before approval.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc("approve_management_of_change", {
      target_moc_id: moc.id,
      acceptance_role: "Safety Manager",
      review_comments: moc.safety_review_comments || undefined,
    });
    setBusy(false);
    if (error) setError(error.message);
    else {
      setMessage(
        "Approved for Operational Use. The linked capability is now Established.",
      );
      await load();
    }
  }
  async function exportRecord() {
    if (!moc) return;
    setExporting(true);
    setError(null);
    try {
      const generatedAt = new Date();
      const scope = { kind: "single" } as const;
      const data = await loadMocExportData(moc.id);
      downloadXlsx(buildMocWorkbook(data, scope, generatedAt), mocExportFileName(scope, moc.moc_number, generatedAt));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to export this MOC record.");
    } finally {
      setExporting(false);
    }
  }
  if (!moc)
    return (
      <p className="rounded-xl border bg-white p-4">
        {error || "Loading change review…"}
      </p>
    );
  const locked = ["Complete", "Cancelled"].includes(moc.status);
  return (
    <section className="space-y-4">
      <header>
        <Link to="/sms/moc" className="text-sm font-semibold text-brand-700">
          Back to MOC register
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-brand-900">
              {formatMocName(moc.moc_number, moc.title)}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {moc.source} · opened{" "}
              {new Date(moc.created_at).toLocaleDateString()} · {moc.status}
            </p>
          </div>
          <button
            onClick={() => void exportRecord()}
            disabled={exporting}
            className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-60"
          >
            {exporting ? "Exporting…" : "Export MOC record (Excel)"}
          </button>
        </div>
      </header>
      {error ? (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
      ) : null}
      {message ? (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          {message}
        </p>
      ) : null}
      {locked ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          This permanent organizational safety record is locked. Administrative
          corrections require an attributed database correction and remain in
          activity history.
        </p>
      ) : null}
      <Card title="Change identification">
        <div className="grid gap-3 sm:grid-cols-2">
          <Read
            label="MOC ID"
            value={`MOC-${String(moc.moc_number).padStart(3, "0")}`}
          />
          <Field
            label="Editable change title"
            value={moc.title}
            disabled={locked}
            blur={(title) => void save({ title })}
          />
          <Read label="Organization" value="Current organization" />
          <Read label="Source" value={moc.source} />
          <Read label="Change type" value={moc.change_type} />
          <Read label="Initiated by" value={initiatorName} />
          <Read
            label="Affected capability"
            value={
              moc.operational_capabilities
                ? `${moc.operational_capabilities.name} (${moc.operational_capabilities.status})`
                : "Not linked"
            }
          />
          <Read
            label="Linked equipment or aircraft"
            value={moc.equipment?.name || "Not linked"}
          />
          <Read
            label="Linked safety event"
            value={moc.job_safety_events?.category || "Not linked"}
          />
          <label className="sm:col-span-2 text-sm font-medium">
            Change description
            <textarea
              disabled={locked}
              className="mt-1 min-h-24 w-full rounded-lg border p-2 disabled:bg-slate-100"
              defaultValue={moc.description || ""}
              onBlur={(e) => void save({ description: e.target.value })}
            />
          </label>
        </div>
      </Card>
      <Card title="Impact review">
        <p className="mb-3 text-sm text-slate-600">
          Answer in plain language. This review records whether external
          instructions were reviewed; it does not create a procedure library.
        </p>
        <div className="space-y-3">
          {mocImpactQuestions.map((q, i) => (
            <label
              key={q}
              className="grid gap-1 text-sm font-medium sm:grid-cols-[1fr_12rem]"
            >
              <span>{q}</span>
              <select
                disabled={locked}
                className="rounded-lg border p-2 disabled:bg-slate-100"
                value={moc.impact_review[String(i)] || ""}
                onChange={(e) =>
                  void save({
                    impact_review: {
                      ...moc.impact_review,
                      [String(i)]: e.target.value,
                    },
                  })
                }
              >
                <option value="">Not answered</option>
                <option>Yes</option>
                <option>No</option>
                <option>Unsure</option>
              </select>
            </label>
          ))}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            External instructions/manuals/checklists reviewed or updated?
            <select
              disabled={locked}
              className="mt-1 w-full rounded-lg border p-2"
              value={
                moc.external_documents_reviewed === null
                  ? ""
                  : String(moc.external_documents_reviewed)
              }
              onChange={(e) =>
                void save({
                  external_documents_reviewed: e.target.value === "true",
                })
              }
            >
              <option value="">Not applicable / unanswered</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          </label>
          <Field
            label="Who was informed"
            value={moc.people_informed || ""}
            disabled={locked}
            blur={(people_informed) => void save({ people_informed })}
          />
          <Field
            label="Optional notes"
            value={moc.external_document_notes || ""}
            disabled={locked}
            blur={(external_document_notes) =>
              void save({ external_document_notes })
            }
          />
          <Field
            label="Optional reference or attachment URL"
            value={moc.external_document_reference || ""}
            disabled={locked}
            blur={(external_document_reference) =>
              void save({ external_document_reference })
            }
          />
        </div>
      </Card>
      <Card title="Hazards and controls">
        <p className="text-sm text-slate-600">
          Hazards and controls remain in DroneSMS’s Hazard Library. This MOC
          stores links only; candidate hazards continue through Safety Manager
          hazard review.
        </p>
        <Link
          className="mt-3 inline-block text-sm font-semibold text-brand-700"
          to="/sms"
        >
          Open hazard review workflow
        </Link>
      </Card>
      <Card title="Required actions">
        <div className="space-y-2">
          {moc.management_of_change_actions.map((a) => (
            <div key={a.id} className="rounded-lg border bg-slate-50 p-3">
              <div className="flex flex-wrap justify-between gap-2">
                <b>{a.description}</b>
                <span>
                  {a.status}
                  {a.required_before_operational_use
                    ? " · Required before use"
                    : ""}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Due {a.due_date || "not set"} · completion{" "}
                {a.completion_date || "not complete"}
              </p>
              {!locked && a.status !== "Complete" ? (
                <button
                  disabled={busy}
                  className="mt-2 text-sm font-semibold text-brand-700"
                  onClick={() => void completeAction(a.id)}
                >
                  Mark complete
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {!locked ? (
          <form
            onSubmit={addAction}
            className="mt-4 grid gap-2 rounded-lg border border-dashed p-3 sm:grid-cols-2"
          >
            <Field
              label="Action description"
              value={action.description}
              change={(description) => setAction({ ...action, description })}
            />
            <label className="text-sm font-medium">
              Owner
              <select
                className="mt-1 w-full rounded-lg border p-2"
                value={action.owner_id}
                onChange={(e) =>
                  setAction({ ...action, owner_id: e.target.value })
                }
              >
                <option value="">Unassigned</option>
                {personnel.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium">
              Due date
              <input
                type="date"
                className="mt-1 w-full rounded-lg border p-2"
                value={action.due_date}
                onChange={(e) =>
                  setAction({ ...action, due_date: e.target.value })
                }
              />
            </label>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={action.required}
                onChange={(e) =>
                  setAction({ ...action, required: e.target.checked })
                }
              />
              Required before operational use
            </label>
            <Field
              label="Notes or supporting evidence"
              value={action.notes}
              change={(notes) => setAction({ ...action, notes })}
            />
            <button
              disabled={!action.description.trim() || busy}
              className="self-end rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white"
            >
              Add action
            </button>
          </form>
        ) : null}
      </Card>
      <Card title="Safety Manager Review and Operational Acceptance">
        <label className="block text-sm font-medium">
          Reviewer comments
          <textarea
            disabled={locked}
            className="mt-1 min-h-20 w-full rounded-lg border p-2"
            value={moc.safety_review_comments || ""}
            onChange={(e) =>
              setMoc({ ...moc, safety_review_comments: e.target.value })
            }
            onBlur={(e) =>
              void save({ safety_review_comments: e.target.value })
            }
          />
        </label>
        <blockquote className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">
          This change has been reviewed, and the required training, equipment,
          hazards, controls, communications, and other actions have been
          addressed for operational use.
        </blockquote>
        <div className="mt-3 flex flex-wrap gap-2">
          {!locked ? (
            <button
              disabled={
                busy || !canApproveMoc(moc.management_of_change_actions, moc.impact_review, moc.safety_review_comments || "")
              }
              onClick={() => void approve()}
              className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400"
            >
              Approve for Operational Use
            </button>
          ) : null}
          {!locked ? (
            <button
              onClick={() =>
                void transition(
                  "Actions Required",
                  "Returned for changes.",
                  moc.safety_review_comments,
                )
              }
              className="rounded-lg border px-4 py-2 text-sm font-semibold"
            >
              Return for changes
            </button>
          ) : null}
          {!locked ? (
            <button
              onClick={() => void transition("Cancelled", "MOC cancelled.")}
              className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700"
            >
              Cancel
            </button>
          ) : null}
        </div>
        {!canApproveMoc(moc.management_of_change_actions, moc.impact_review, moc.safety_review_comments || "") ? (
          <p className="mt-2 text-sm text-amber-700">
            Answer every impact question; add reviewer comments for any No or Unsure answer; and complete every action required before operational use.
          </p>
        ) : null}
      </Card>
      <Card title="Effectiveness follow-up">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            Follow-up required
            <select
              disabled={locked}
              className="mt-1 w-full rounded-lg border p-2"
              value={
                moc.follow_up_required === null
                  ? ""
                  : moc.follow_up_required
                    ? "Yes"
                    : "No"
              }
              onChange={(e) =>
                void save({ follow_up_required: e.target.value === "Yes" })
              }
            >
              <option value="">Not decided</option>
              <option>Yes</option>
              <option>No</option>
            </select>
          </label>
          <label className="text-sm font-medium">
            Follow-up date
            <input
              disabled={locked}
              type="date"
              className="mt-1 w-full rounded-lg border p-2"
              value={moc.follow_up_date || ""}
              onChange={(e) =>
                void save({ follow_up_date: e.target.value || null })
              }
            />
          </label>
          <Field
            label="Why follow-up is unnecessary"
            value={moc.follow_up_unnecessary_reason || ""}
            disabled={locked}
            blur={(follow_up_unnecessary_reason) =>
              void save({ follow_up_unnecessary_reason })
            }
          />
          <Field
            label="Did the change work as intended?"
            value={moc.change_worked_as_intended || ""}
            disabled={locked}
            blur={(change_worked_as_intended) =>
              void save({ change_worked_as_intended })
            }
          />
          <Field
            label="Were controls effective?"
            value={moc.controls_effective || ""}
            disabled={locked}
            blur={(controls_effective) => void save({ controls_effective })}
          />
          <Field
            label="Unexpected hazards or events"
            value={moc.unexpected_hazards_or_events || ""}
            disabled={locked}
            blur={(unexpected_hazards_or_events) =>
              void save({ unexpected_hazards_or_events })
            }
          />
          <Field
            label="Additional corrective actions"
            value={moc.additional_corrective_actions || ""}
            disabled={locked}
            blur={(additional_corrective_actions) =>
              void save({ additional_corrective_actions })
            }
          />
          <Field
            label="Final closure decision"
            value={moc.final_closure_decision || ""}
            disabled={locked}
            blur={(final_closure_decision) =>
              void save({ final_closure_decision })
            }
          />
        </div>
        {!locked && moc.status === "Approved for Operational Use" ? (
          <button
            onClick={() =>
              void transition(
                moc.follow_up_required ? "Monitoring" : "Complete",
                moc.follow_up_required
                  ? "Monitoring started."
                  : "MOC completed.",
              )
            }
            className="mt-3 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white"
          >
            {moc.follow_up_required ? "Begin Monitoring" : "Complete MOC"}
          </button>
        ) : null}
        {!locked && moc.status === "Monitoring" ? (
          <button
            onClick={() =>
              void transition("Complete", "Follow-up recorded and MOC closed.")
            }
            className="mt-3 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white"
          >
            Record follow-up and close
          </button>
        ) : null}
      </Card>
      <Card title="Activity history">
        <ol className="space-y-2">
          {moc.management_of_change_activity
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map((a) => (
              <li key={a.id} className="border-l-2 pl-3 text-sm">
                <b>{a.action}</b>
                <span className="block text-xs text-slate-500">
                  {new Date(a.created_at).toLocaleString()} ·{" "}
                  {a.performed_by || "System"}
                </span>
              </li>
            ))}
        </ol>
      </Card>
    </section>
  );
}
function Card({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <article className="rounded-xl border bg-white p-4 shadow-sm sm:p-6">
      <h2 className="mb-4 text-lg font-semibold text-brand-900">{title}</h2>
      {children}
    </article>
  );
}
function Read({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase text-slate-500">{label}</p>
      <p className="mt-1 text-sm">{value}</p>
    </div>
  );
}
function Field({
  label,
  value,
  change,
  blur,
  disabled = false,
}: {
  label: string;
  value: string;
  change?: (v: string) => void;
  blur?: (v: string) => void;
  disabled?: boolean;
}) {
  const props = change
    ? {
        value,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
          change(e.target.value),
      }
    : { defaultValue: value };
  return (
    <label className="text-sm font-medium">
      {label}
      <input
        disabled={disabled}
        className="mt-1 w-full rounded-lg border p-2 disabled:bg-slate-100"
        {...props}
        onBlur={(e) => blur?.(e.target.value)}
      />
    </label>
  );
}
