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
export type BulletinAction = { title: string; action_type: string; status: string };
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

/** Arguments for publish_safety_bulletin. Rewrites are sent only for included lessons that were changed. */
export function publishBulletinArgs(periodStart: string, title: string, introduction: string, draft: BulletinDraft, choices: BulletinChoices) {
  const overrides: Record<string, string> = {};
  for (const lesson of draft.lessons) {
    const id = lesson.report_id;
    if (!id || choices.excludedReports.includes(id)) continue;
    const rewrite = choices.rewrites[id]?.trim();
    if (rewrite && rewrite !== lesson.lesson.trim()) overrides[id] = rewrite;
  }
  return {
    target_period_start: periodStart,
    title_value: title.trim(),
    introduction_value: introduction.trim() || undefined,
    excluded_report_ids: choices.excludedReports,
    excluded_action_ids: choices.excludedActions,
    lesson_overrides: overrides,
  };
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
