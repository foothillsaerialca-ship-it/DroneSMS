/**
 * File purpose: Provides the safety-manager review surface for hazards, events, and management-of-change records.
 * Fallback/error behavior: Missing review data and service failures render as actionable page messages.
 * Known limitation: Approval and completion actions remain subject to server-side authorization and workflow rules.
 */
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../../lib/supabase";
import { HazardLibrarySelector } from "../../safety/components/hazard-library-selector";
import { type HazardLibraryRecord } from "../../safety/lib/hazard-library";
import { loadHazardLibrary } from "../../safety/lib/hazard-library-service";
import { contributingFactorOptions } from "../lib/corrective-actions";
import { CorrectiveActionsPanel } from "./corrective-actions";
import {
  eventReviewRoute,
  formatMocName,
  pendingMocStatuses,
} from "../lib/management-of-change";

type Review = {
  id: string;
  source_type: "Custom Hazard" | "Safety Event";
  source_job_id: string;
  safety_event_id: string | null;
  hazard_name_snapshot: string | null;
  description_snapshot: string | null;
  category_snapshot: string | null;
  mitigations_snapshot: string[];
  rpic_name_snapshot: string | null;
  created_at: string;
  status: "Pending" | "Reviewed";
  resolution: string | null;
  known_hazard_answer: string | null;
  existing_control_answer: string | null;
  control_result: string | null;
  new_hazard_or_control: string | null;
  change_needed: string | null;
  investigation_notes: string | null;
  root_cause: string | null;
  contributing_factors: string[];
  jobs: { name: string } | null;
  job_safety_events: {
    category: string;
    description: string;
    immediate_actions_taken: string | null;
    outcome: string;
  } | null;
};
type Mode = "create" | "link" | "none";
type MocQueueItem = {
  id: string;
  moc_number: number;
  title: string;
  source: string;
  created_at: string;
  status: string;
};

const blankForm = {
  name: "",
  description: "",
  category: "",
  mitigations: [""],
};

export function SafetyReviewArea({
  organizationId,
  canReview = false,
}: {
  organizationId: string;
  canReview?: boolean;
}) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [library, setLibrary] = useState<HazardLibraryRecord[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [mode, setMode] = useState<Mode>("create");
  const [form, setForm] = useState(blankForm);
  const [linkedHazardId, setLinkedHazardId] = useState("");
  const [newMitigation, setNewMitigation] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mocs, setMocs] = useState<MocQueueItem[]>([]);
  const [hasMoreReviews, setHasMoreReviews] = useState(false);
  const [eventAnswers, setEventAnswers] = useState({
    knownHazard: "",
    existingControl: "",
    controlResult: "",
    newHazardOrControl: "",
    changeNeeded: "",
    investigationNotes: "",
    rootCause: "",
    contributingFactors: [] as string[],
  });

  async function load(offset = 0) {
    if (!organizationId) return;
    const [reviewResult, libraryResult, mocResult] = await Promise.all([
      supabase
        .from("hazard_library_reviews")
        .select(
          "id,source_type,source_job_id,safety_event_id,hazard_name_snapshot,description_snapshot,category_snapshot,mitigations_snapshot,rpic_name_snapshot,created_at,status,resolution,known_hazard_answer,existing_control_answer,control_result,new_hazard_or_control,change_needed,investigation_notes,root_cause,contributing_factors,jobs(name),job_safety_events(category,description,immediate_actions_taken,outcome)",
        )
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .range(offset, offset + 99),
      loadHazardLibrary(),
      supabase
        .from("management_of_change")
        .select("id,moc_number,title,source,created_at,status")
        .eq("organization_id", organizationId)
        .in("status", Array.from(pendingMocStatuses))
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (reviewResult.error || libraryResult.error || mocResult.error)
      return setError(
        reviewResult.error?.message ||
          libraryResult.error?.message ||
          mocResult.error?.message ||
          "Unable to load reviews.",
      );
    const page = (reviewResult.data || []) as unknown as Review[];
    setReviews((current) => offset === 0 ? page : [...current, ...page]);
    setHasMoreReviews(page.length === 100);
    setLibrary((libraryResult.data || []) as HazardLibraryRecord[]);
    setMocs((mocResult.data || []) as MocQueueItem[]);
  }

  useEffect(() => {
    void load();
  }, [organizationId]);
  const selected = reviews.find((review) => review.id === selectedId) ?? null;
  const pendingCustom = reviews.filter(
    (review) =>
      review.status === "Pending" && review.source_type === "Custom Hazard",
  );
  const pendingEvents = reviews.filter(
    (review) =>
      review.status === "Pending" && review.source_type === "Safety Event",
  );

  function openReview(review: Review) {
    setSelectedId(review.id);
    setMode(review.source_type === "Custom Hazard" ? "create" : "none");
    setLinkedHazardId("");
    setNewMitigation("");
    setFeedback(null);
    setError(null);
    setForm({
      name: review.hazard_name_snapshot || "",
      description: review.description_snapshot || "",
      category: review.category_snapshot || "",
      mitigations: review.mitigations_snapshot.length
        ? review.mitigations_snapshot
        : [""],
    });
    setEventAnswers({
      knownHazard: review.known_hazard_answer || "",
      existingControl: review.existing_control_answer || "",
      controlResult: review.control_result || "",
      newHazardOrControl: review.new_hazard_or_control || "",
      changeNeeded: review.change_needed || "",
      investigationNotes: review.investigation_notes || "",
      rootCause: review.root_cause || "",
      contributingFactors: review.contributing_factors || [],
    });
  }

  async function saveEventFindings(startMoc = false, nextStep?: "corrective-action") {
    if (!selected?.safety_event_id) return;
    setBusy(true);
    setError(null);
    try {
      const route = eventReviewRoute(eventAnswers);
      let linkedMocId: null | string = null;
      if (startMoc) {
        const title = `Review ${selected.job_safety_events?.category || "Safety Event"} Change`;
        const { data, error } = await supabase.rpc(
          "start_management_of_change",
          {
            change_title: title,
            change_description: selected.job_safety_events?.description || "",
            change_source: "Safety Event",
            requested_change_type: "Change resulting from a safety event",
            linked_safety_event_id: selected.safety_event_id,
          },
        );
        if (error) throw error;
        linkedMocId = String((data as { id: string }).id);
      }
      const { error } = await supabase
        .from("hazard_library_reviews")
        .update({
          known_hazard_answer: eventAnswers.knownHazard || null,
          existing_control_answer: eventAnswers.existingControl || null,
          control_result: eventAnswers.controlResult || null,
          new_hazard_or_control: eventAnswers.newHazardOrControl || null,
          change_needed: eventAnswers.changeNeeded || null,
          investigation_notes: eventAnswers.investigationNotes.trim() || null,
          root_cause: eventAnswers.rootCause.trim() || null,
          contributing_factors: eventAnswers.contributingFactors,
          ...(linkedMocId ? { linked_moc_id: linkedMocId } : {}),
        })
        .eq("id", selected.id);
      if (error) throw error;
      setFeedback(
        startMoc
          ? "Management of Change review started and linked to this event."
          : nextStep === "corrective-action" || route === "corrective-action"
            ? "Findings saved. Add the corrective action below."
          : route === "candidate-hazard"
            ? "Route this finding through candidate hazard review."
              : route === "investigate"
                ? "Continue investigation before deciding on organizational change."
                : "Event review findings saved.",
      );
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to save event review.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function recordAction(
    actionType: string,
    hazardId: string | null,
    mitigation: string | null,
  ) {
    if (!selected) return;
    const { data: user } = await supabase.auth.getUser();
    const { error: actionError } = await supabase
      .from("hazard_library_review_actions")
      .insert({
        review_id: selected.id,
        hazard_id: hazardId,
        action_type: actionType,
        mitigation_added: mitigation,
        performed_by: user.user?.id || null,
      });
    if (actionError) throw actionError;
  }

  async function submitAction(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      if (mode === "create") {
        const mitigations = form.mitigations
          .map((item) => item.trim())
          .filter(Boolean);
        if (!form.name.trim() || !form.category.trim() || !mitigations.length)
          throw new Error(
            "Hazard name, category, and at least one mitigation are required.",
          );
        if (
          library.some(
            (hazard) =>
              hazard.hazard_name.trim().toLowerCase() ===
              form.name.trim().toLowerCase(),
          )
        )
          throw new Error(
            "A hazard with this name already exists. Use Link to Existing to avoid a duplicate.",
          );
        const { data, error: insertError } = await supabase
          .from("hazard_library")
          .insert({
            organization_id: organizationId,
            hazard_name: form.name.trim(),
            description: form.description.trim() || null,
            category: form.category.trim(),
            default_mitigation: mitigations[0],
            mitigations,
            is_system_hazard: false,
            source_review_id: selected.id,
          })
          .select("id")
          .single();
        if (insertError) throw insertError;
        await recordAction("Created Hazard", String(data.id), null);
        setFeedback(
          "Hazard added to the organizational Hazard Library. The source record was not changed.",
        );
      } else if (mode === "link") {
        if (!linkedHazardId) throw new Error("Select an existing hazard.");
        const hazard = library.find((item) => item.id === linkedHazardId);
        const mitigation = newMitigation.trim();
        if (
          mitigation &&
          hazard &&
          !hazard.mitigations.some(
            (item) => item.toLowerCase() === mitigation.toLowerCase(),
          )
        ) {
          const { error: updateError } = await supabase
            .from("hazard_library")
            .update({
              mitigations: [...hazard.mitigations, mitigation],
              updated_at: new Date().toISOString(),
            })
            .eq("id", linkedHazardId);
          if (updateError) throw updateError;
          await recordAction("Added Mitigation", linkedHazardId, mitigation);
        }
        await recordAction("Linked Hazard", linkedHazardId, null);
        setFeedback(
          "Review linked to the existing hazard. Existing mitigations were preserved.",
        );
      } else {
        await completeReview("No Library Action", null);
        return;
      }
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to save the review action.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function completeReview(
    resolution = "No Library Action",
    hazardId: string | null = null,
  ) {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (resolution === "No Library Action")
        await recordAction("No Library Action", null, null);
      const { error: updateError } = await supabase
        .from("hazard_library_reviews")
        .update({
          status: "Reviewed",
          resolution,
          resolved_hazard_id: hazardId,
          reviewed_by: user.user?.id || null,
          reviewed_at: new Date().toISOString(),
        })
        .eq("id", selected.id);
      if (updateError) throw updateError;
      setFeedback(
        "Safety Manager Review completed. Safety Event closure, when applicable, remains separate.",
      );
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to complete review.",
      );
    } finally {
      setBusy(false);
    }
  }

  const list = (title: string, items: Review[]) => (
    <section>
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-brand-900">{title}</h3>
        <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">
          {items.length} pending
        </span>
      </div>
      <div className="mt-3 space-y-2">
        {items.length ? (
          items.map((review) => (
            <button
              key={review.id}
              type="button"
              onClick={() => openReview(review)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-left hover:border-brand-300"
            >
              <span className="block font-medium text-slate-900">
                {review.hazard_name_snapshot ||
                  review.job_safety_events?.category ||
                  review.source_type}
              </span>
              <span className="mt-1 block text-xs text-slate-500">
                {review.jobs?.name || "Operation"} ·{" "}
                {new Date(review.created_at).toLocaleDateString()}
              </span>
            </button>
          ))
        ) : (
          <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">
            No pending reviews.
          </p>
        )}
      </div>
    </section>
  );

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-brand-700">
            Safety Assurance
          </p>
          <h2 className="text-lg font-semibold text-brand-900">
            Safety Manager Review
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Review operational learning before it becomes reusable
            organizational knowledge.
          </p>
        </div>
        <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-900">
          {pendingCustom.length + pendingEvents.length + mocs.length} pending
        </span>
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        {list("Custom Hazard Reviews", pendingCustom)}
        {list("Safety Event Reviews", pendingEvents)}
      </div>
      <section className="mt-5 border-t pt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-brand-900">
              Management of Change Reviews
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              Review safety-relevant changes before they are approved for
              operational use.
            </p>
          </div>
          <div className="flex gap-3">
            <Link
              className="text-sm font-semibold text-brand-700"
              to="/sms/moc"
            >
              Start Change Review
            </Link>
            <Link
              className="text-sm font-semibold text-brand-700"
              to="/sms/moc"
            >
              View all change reviews
            </Link>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          {mocs.length ? (
            mocs.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-slate-50 p-3"
              >
                <div>
                  <b>{formatMocName(m.moc_number, m.title)}</b>
                  <p className="mt-1 text-xs text-slate-500">
                    {m.source} · {new Date(m.created_at).toLocaleDateString()} ·{" "}
                    {m.status}
                  </p>
                </div>
                <Link
                  className="text-sm font-semibold text-brand-700"
                  to={`/sms/moc/${m.id}`}
                >
                  Review
                </Link>
              </div>
            ))
          ) : (
            <p className="rounded-lg border border-dashed p-3 text-sm text-slate-500">
              No pending change reviews.
            </p>
          )}
        </div>
      </section>
      {selected ? (
        <form
          className="mt-6 rounded-xl border border-brand-200 bg-brand-50 p-4"
          onSubmit={submitAction}
        >
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <h3 className="font-semibold text-brand-900">
                {selected.source_type}
              </h3>
              <p className="text-sm text-slate-600">
                Source: {selected.jobs?.name || "Operation"}
                {selected.rpic_name_snapshot
                  ? ` · RPIC: ${selected.rpic_name_snapshot}`
                  : ""}
              </p>
            </div>
            <div className="flex gap-3">
              <Link
                className="text-sm font-semibold text-brand-700"
                to={`/jobs/${selected.source_job_id}/hub${selected.safety_event_id ? "#safety-events" : ""}`}
              >
                Open source
              </Link>
              <button
                type="button"
                className="text-sm text-slate-600"
                onClick={() => setSelectedId("")}
              >
                Close
              </button>
            </div>
          </div>
          {selected.job_safety_events ? (
            <div className="mt-3 rounded-lg bg-white p-3 text-sm text-slate-700">
              <p>{selected.job_safety_events.description}</p>
              {selected.job_safety_events.immediate_actions_taken ? (
                <p className="mt-2">
                  <b>Immediate actions:</b>{" "}
                  {selected.job_safety_events.immediate_actions_taken}
                </p>
              ) : null}
              <p className="mt-2 text-xs font-semibold uppercase text-slate-500">
                Outcome: {selected.job_safety_events.outcome}
              </p>
            </div>
          ) : null}
          {selected.job_safety_events ? (
            <fieldset className="mt-4 space-y-3 rounded-lg border bg-white p-3">
              <legend className="px-1 text-sm font-semibold">
                Off-site control-effectiveness review
              </legend>
              <Choice
                label="Was this hazard already known before the event?"
                value={eventAnswers.knownHazard}
                values={["Yes", "No", "Unsure"]}
                change={(knownHazard) =>
                  setEventAnswers({ ...eventAnswers, knownHazard })
                }
              />
              <Choice
                label="Was an existing control intended to prevent or reduce this event?"
                value={eventAnswers.existingControl}
                values={["Yes", "No", "Unsure"]}
                change={(existingControl) =>
                  setEventAnswers({ ...eventAnswers, existingControl })
                }
              />
              {eventAnswers.existingControl === "Yes" ? (
                <Choice
                  label="What happened with the existing control?"
                  value={eventAnswers.controlResult}
                  values={[
                    "It was not used or followed",
                    "It was used but did not work as intended",
                    "It worked, but was not sufficient",
                    "Conditions had changed beyond what it addressed",
                    "It reduced the consequences as intended",
                    "Unsure",
                  ]}
                  change={(controlResult) =>
                    setEventAnswers({ ...eventAnswers, controlResult })
                  }
                />
              ) : null}
              {eventAnswers.existingControl === "No" ? (
                <Choice
                  label="Does this event reveal a new hazard or the need for a new control?"
                  value={eventAnswers.newHazardOrControl}
                  values={["Yes", "No", "Further review needed"]}
                  change={(newHazardOrControl) =>
                    setEventAnswers({ ...eventAnswers, newHazardOrControl })
                  }
                />
              ) : null}
              <Choice
                label="Does something need to change before similar operations continue?"
                value={eventAnswers.changeNeeded}
                values={[
                  "No change required",
                  "Update or add a hazard control",
                  "Equipment or configuration change",
                  "Training or familiarization",
                  "Operating instruction, checklist, or work-practice change",
                  "Organizational or capability change",
                  "Further investigation required",
                ]}
                change={(changeNeeded) =>
                  setEventAnswers({ ...eventAnswers, changeNeeded })
                }
              />
              <label className="block text-sm font-medium text-slate-700">
                Root cause
                <span className="block text-xs font-normal text-slate-500">
                  Why did this happen? Look past the individual to the
                  conditions that allowed it.
                </span>
                <textarea
                  className="mt-1 min-h-16 w-full rounded-lg border p-2"
                  value={eventAnswers.rootCause}
                  onChange={(e) =>
                    setEventAnswers({ ...eventAnswers, rootCause: e.target.value })
                  }
                />
              </label>
              <div role="group" aria-label="Contributing factors">
                <p className="text-sm font-medium text-slate-700">
                  Contributing factors
                </p>
                <div className="mt-1 flex flex-wrap gap-2">
                  {contributingFactorOptions.map((factor) => {
                    const checked =
                      eventAnswers.contributingFactors.includes(factor);
                    return (
                      <label
                        key={factor}
                        className="inline-flex min-h-9 items-center gap-2 rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEventAnswers({
                              ...eventAnswers,
                              contributingFactors: checked
                                ? eventAnswers.contributingFactors.filter(
                                    (item) => item !== factor,
                                  )
                                : [...eventAnswers.contributingFactors, factor],
                            })
                          }
                        />
                        {factor}
                      </label>
                    );
                  })}
                </div>
              </div>
              <label className="block text-sm font-medium text-slate-700">
                Investigation notes
                <textarea
                  className="mt-1 min-h-16 w-full rounded-lg border p-2"
                  value={eventAnswers.investigationNotes}
                  onChange={(e) =>
                    setEventAnswers({
                      ...eventAnswers,
                      investigationNotes: e.target.value,
                    })
                  }
                />
              </label>
              {eventReviewRoute(eventAnswers) === "offer-moc" ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-sm">
                    This event indicates that an existing safety control may
                    need to change. Start a Management of Change review?
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void saveEventFindings(true)}
                      className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white"
                    >
                      Start change review
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveEventFindings(false, "corrective-action")}
                      className="rounded-lg border px-3 py-2 text-sm"
                    >
                      Add corrective action only
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveEventFindings()}
                      className="rounded-lg border px-3 py-2 text-sm"
                    >
                      Continue investigation
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveEventFindings()}
                      className="rounded-lg border px-3 py-2 text-sm"
                    >
                      No organizational change needed
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void saveEventFindings()}
                  className="rounded-lg border px-3 py-2 text-sm font-semibold"
                >
                  Save event review findings
                </button>
              )}
            </fieldset>
          ) : null}
          {selected.safety_event_id ? (
            <div className="mt-4">
              <CorrectiveActionsPanel
                sourceType="Safety Event"
                sourceRecordId={selected.safety_event_id}
                canReview={canReview}
              />
            </div>
          ) : null}
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold text-slate-800">
              Hazard Library Action
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {(["create", "link", "none"] as Mode[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium ${mode === value ? "bg-brand-700 text-white" : "border border-slate-300 bg-white text-slate-700"}`}
                >
                  {value === "create"
                    ? selected.source_type === "Custom Hazard"
                      ? "Add / Edit & Add"
                      : "Create New Hazard"
                    : value === "link"
                      ? "Link to Existing"
                      : "No Library Action"}
                </button>
              ))}
            </div>
          </fieldset>
          {mode === "create" ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field
                label="Hazard name"
                value={form.name}
                onChange={(name) =>
                  setForm((current) => ({ ...current, name }))
                }
              />
              <Field
                label="Category"
                value={form.category}
                onChange={(category) =>
                  setForm((current) => ({ ...current, category }))
                }
              />
              <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                Description
                <textarea
                  className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 p-2"
                  value={form.description}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                />
              </label>
              {form.mitigations.map((mitigation, index) => (
                <div key={index} className="sm:col-span-2">
                  <Field
                    label={`Mitigation ${index + 1}`}
                    value={mitigation}
                    onChange={(value) =>
                      setForm((current) => ({
                        ...current,
                        mitigations: current.mitigations.map(
                          (item, itemIndex) =>
                            itemIndex === index ? value : item,
                        ),
                      }))
                    }
                  />
                </div>
              ))}
              <button
                type="button"
                className="w-fit text-sm font-semibold text-brand-700"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    mitigations: [...current.mitigations, ""],
                  }))
                }
              >
                + Add mitigation
              </button>
            </div>
          ) : null}
          {mode === "link" ? (
            <div className="mt-4 grid gap-3">
              <HazardLibrarySelector
                hazards={library}
                value={linkedHazardId}
                onChange={setLinkedHazardId}
                disabled={busy}
              />
              <Field
                label="Optional new mitigation learned"
                value={newMitigation}
                onChange={setNewMitigation}
              />
            </div>
          ) : null}
          {error ? (
            <p className="mt-3 text-sm text-red-700" role="alert">
              {error}
            </p>
          ) : null}
          {feedback ? (
            <p className="mt-3 text-sm text-emerald-700" role="status">
              {feedback}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              disabled={busy}
              className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-400"
            >
              {mode === "none"
                ? "Record No Library Action"
                : "Save Library Action"}
            </button>
            {mode !== "none" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void completeReview(
                    mode === "link"
                      ? "Linked to Existing"
                      : "Added to Hazard Library",
                    mode === "link" ? linkedHazardId || null : null,
                  )
                }
                className="rounded-lg border border-brand-300 bg-white px-4 py-2 text-sm font-semibold text-brand-700"
              >
                Complete Review
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Library actions do not close a Safety Event. Complete the review
            separately after all needed hazards have been created or linked.
          </p>
        </form>
      ) : null}
      {hasMoreReviews ? <button className="mt-4 rounded-lg border border-brand-700 px-4 py-2 text-sm font-semibold text-brand-700" type="button" onClick={() => void load(reviews.length)}>Load more hazard reviews</button> : null}
    </article>
  );
}

function Field({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input
        className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
function Choice({
  label,
  value,
  values,
  change,
}: {
  label: string;
  value: string;
  values: string[];
  change: (value: string) => void;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <select
        className="mt-1 w-full rounded-lg border p-2"
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Select…</option>
        {values.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </label>
  );
}
