/**
 * File purpose: Defines the post-incident checklist items for job Safety Events and helpers for its progress.
 * Fallback/error behavior: Unknown or malformed stored values are treated as outstanding.
 * Known limitation: Keys must match public.valid_post_incident_checklist; the parity test guards this.
 */
export type PostIncidentAnswer = 'done' | 'not_applicable';
export type PostIncidentStates = Partial<Record<PostIncidentItemKey, PostIncidentAnswer>>;

export const postIncidentChecklistItems = [
  { key: 'scene_made_safe', label: 'Scene made safe', help: 'Aircraft powered down, propellers stopped, damaged batteries isolated from anything that can burn.' },
  { key: 'injured_people_cared_for', label: 'Injured people cared for', help: 'First aid given and emergency services called if anyone was hurt.' },
  { key: 'site_secured', label: 'Site secured', help: 'People kept clear of the aircraft, debris, and any hazard it created.' },
  { key: 'evidence_preserved', label: 'Evidence preserved', help: 'Aircraft and debris left in place or kept as found; flight logs, telemetry, and video saved.' },
  { key: 'photos_taken', label: 'Photos taken', help: 'The scene, aircraft, damage, and surroundings, before anything is moved.' },
  { key: 'conditions_recorded', label: 'Conditions recorded', help: 'Weather, wind, light, airspace activity, and site conditions at the time.' },
  { key: 'witnesses_recorded', label: 'Witnesses recorded', help: 'Names and contact details of crew and anyone else who saw it.' },
  { key: 'notifications_made', label: 'Notifications made', help: 'Safety Manager, client, and property owner told; FAA report assessed above.' },
] as const;

export type PostIncidentItemKey = (typeof postIncidentChecklistItems)[number]['key'];

/** Keeps only known items with a valid answer, so malformed stored data cannot break the UI. */
export function normalizePostIncidentStates(value: unknown): PostIncidentStates {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const states: PostIncidentStates = {};
  for (const item of postIncidentChecklistItems) {
    const answer = (value as Record<string, unknown>)[item.key];
    if (answer === 'done' || answer === 'not_applicable') states[item.key] = answer;
  }
  return states;
}

export function postIncidentProgress(states: PostIncidentStates) {
  const total = postIncidentChecklistItems.length;
  const addressed = postIncidentChecklistItems.filter((item) => states[item.key]).length;
  return { addressed, total, complete: addressed === total };
}

/** Sets one item's answer; an empty answer marks it outstanding again. */
export function setPostIncidentAnswer(states: PostIncidentStates, key: PostIncidentItemKey, answer: PostIncidentAnswer | ''): PostIncidentStates {
  const next = { ...states };
  if (answer) next[key] = answer;
  else delete next[key];
  return next;
}

/** One-line summary for the job packet, naming outstanding items. */
export function postIncidentSummary(value: unknown) {
  const states = normalizePostIncidentStates(value);
  const { addressed, total, complete } = postIncidentProgress(states);
  if (complete) return `Post-incident checklist: all ${total} items addressed.`;
  const outstanding = postIncidentChecklistItems.filter((item) => !states[item.key]).map((item) => item.label);
  return `Post-incident checklist: ${addressed} of ${total} addressed; outstanding: ${outstanding.join(', ')}.`;
}
