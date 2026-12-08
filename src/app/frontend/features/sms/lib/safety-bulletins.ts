/**
 * File purpose: Types and helpers for quarterly safety bulletins: the draft a Safety Manager reviews, the publish
 * arguments, and summaries shown in the published bulletin.
 * Fallback/error behavior: Missing totals read as zero; empty lists render as "none this quarter" in the page.
 * Known limitation: De-identification is done by the database when publishing; these helpers only shape the request.
 */

export type BulletinTotals = {
  flights: number; flight_hours: number | string; safety_events: number; reports: number; near_misses: number;
  reports_closed: number; actions_completed: number;
};
export type BulletinAction = { action_id?: string; title: string; action_type: string; status: string };
export type BulletinLesson = {
  report_id?: string; report_type: string; hazard_categories: string[]; contributing_factors: string[]; lesson: string; actions: BulletinAction[];
};
export type BulletinImprovement = { action_id?: string; title: string; action_type: string; source_type: string };
export type BulletinDraft = { period_start: string; period_end: string; totals: BulletinTotals; lessons: BulletinLesson[]; improvements: BulletinImprovement[] };
export type BulletinContent = { totals: BulletinTotals; lessons: BulletinLesson[]; improvements: BulletinImprovement[] };
export type SafetyBulletin = {
  id: string; period_start: string; period_end: string; title: string; introduction: string | null; content: BulletinContent;
  published_at: string; withdrawn_at: string | null; withdraw_reason: string | null;
};

export type BulletinChoices = { excludedReports: string[]; excludedActions: string[]; rewrites: Record<string, string> };

/**
 * Arguments for publish_safety_bulletin. Only the lessons and improvements shown in this draft and not left out are
 * sent, so anything added to the records after the draft was built is not published unreviewed. A lesson's own
 * corrective actions are sent with the other improvements, only while the lesson is included and the action is not left
 * out. Rewrites are sent only for included lessons that were changed.
 */
export function publishBulletinArgs(periodStart: string, title: string, introduction: string, draft: BulletinDraft, choices: BulletinChoices) {
  const overrides: Record<string, string> = {};
  const includedReports: string[] = [];
  const includedActions: string[] = [];
  const keepAction = (id: string | undefined): id is string => Boolean(id) && !choices.excludedActions.includes(id as string);
  for (const lesson of draft.lessons) {
    const id = lesson.report_id;
    if (!id || choices.excludedReports.includes(id)) continue;
    includedReports.push(id);
    for (const action of lesson.actions) if (keepAction(action.action_id)) includedActions.push(action.action_id);
    if (!(id in choices.rewrites)) continue;
    // A cleared lesson is sent as empty so the database refuses it; it never falls back to the original text.
    const rewrite = choices.rewrites[id].trim();
    if (rewrite !== lesson.lesson.trim()) overrides[id] = rewrite;
  }
  for (const item of draft.improvements) if (keepAction(item.action_id)) includedActions.push(item.action_id);
  return {
    target_period_start: periodStart,
    title_value: title.trim(),
    introduction_value: introduction.trim() || undefined,
    included_report_ids: includedReports,
    included_action_ids: includedActions,
    lesson_overrides: overrides,
  };
}

/** A problem that stops publishing: an included lesson whose text was cleared. Null when the draft can be published. */
export function bulletinProblem(draft: BulletinDraft, choices: BulletinChoices): string | null {
  const index = draft.lessons.findIndex((lesson) => lesson.report_id && !choices.excludedReports.includes(lesson.report_id)
    && lesson.report_id in choices.rewrites && !choices.rewrites[lesson.report_id].trim());
  return index === -1 ? null : `Lesson ${index + 1} is empty. Rewrite it or leave it out.`;
}

/** Hazard categories across the bulletin's lessons, most frequent first. */
export function hazardCategoryCounts(lessons: Pick<BulletinLesson, 'hazard_categories'>[]) {
  const counts = new Map<string, number>();
  for (const lesson of lessons) for (const category of lesson.hazard_categories) counts.set(category, (counts.get(category) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([category, count]) => ({ category, count }));
}

export function defaultBulletinTitle(quarterLabel: string) {
  return `Safety Bulletin — ${quarterLabel}`;
}
