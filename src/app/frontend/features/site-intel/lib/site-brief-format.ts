/**
 * File purpose: Formatting and labelling helpers for the site brief page (status styles, local site times, values with units).
 * Fallback/error behavior: missing values render as "Not available"; unknown statuses use the neutral "unknown" style.
 * Known issues: times are shown in the site's time zone, which can differ from the viewer's.
 */
import type { AuthorizationStatus, SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';

export const NOT_AVAILABLE = 'Not available';

type Tone = 'red' | 'amber' | 'green' | 'slate';

export const AUTHORIZATION_LABELS: Record<AuthorizationStatus, { label: string; tone: Tone }> = {
  restricted: { label: 'Restricted', tone: 'red' },
  authorization_required_no_laanc: { label: 'Authorization required (no LAANC)', tone: 'red' },
  laanc_further_coordination: { label: 'Further coordination only', tone: 'amber' },
  near_boundary: { label: 'Near airspace boundary', tone: 'amber' },
  laanc_likely: { label: 'LAANC likely', tone: 'amber' },
  not_required_likely: { label: 'Authorization likely not required', tone: 'green' },
  unknown: { label: 'Could not be determined', tone: 'slate' }
};

const TONE_CLASSES: Record<Tone, string> = {
  red: 'border-red-200 bg-red-50 text-red-900',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  slate: 'border-slate-200 bg-slate-50 text-slate-800'
};

export function authorizationStyle(status: string) {
  const entry = AUTHORIZATION_LABELS[status as AuthorizationStatus] ?? AUTHORIZATION_LABELS.unknown;
  return { label: entry.label, className: TONE_CLASSES[entry.tone] };
}

export function warningClassName(severity: 'warning' | 'caution') {
  return severity === 'warning' ? TONE_CLASSES.red : TONE_CLASSES.amber;
}

/** "2026-12-04T16:45:00-08:00" becomes "4:45 PM", the clock time at the site, whatever the viewer's time zone. */
export function siteClockTime(isoWithOffset: string | null | undefined) {
  const match = /T(\d{2}):(\d{2})/.exec(isoWithOffset ?? '');
  if (!match) return NOT_AVAILABLE;
  const hour = Number(match[1]);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 === 0 ? 12 : hour % 12}:${match[2]} ${suffix}`;
}

/** A UTC or offset timestamp shown as date and time in the given zone, e.g. "Dec 4, 2026, 12:44 PM PST". */
export function formatInZone(iso: string | null | undefined, timeZone: string) {
  const time = Date.parse(iso ?? '');
  if (!Number.isFinite(time)) return NOT_AVAILABLE;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(time));
  } catch {
    return new Date(time).toISOString();
  }
}

/** "2026-12-04" becomes "Dec 4, 2026" without shifting the calendar date. */
export function formatPlanningDate(date: string) {
  const time = Date.parse(`${date}T12:00:00Z`);
  if (!Number.isFinite(time)) return date;
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(time));
}

export function withUnit(value: number | null | undefined, unit: string) {
  return value === null || value === undefined ? NOT_AVAILABLE : `${value} ${unit}`;
}

export function formatCoordinates(latitude: number, longitude: number) {
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

/** The sections in display order, with their headings. */
export const SECTION_ORDER: Array<{ key: keyof SiteBrief['sections']; title: string }> = [
  { key: 'airspace', title: 'Airspace' },
  { key: 'laancGrid', title: 'LAANC grid' },
  { key: 'restrictions', title: 'Restrictions' },
  { key: 'obstacles', title: 'Obstacles' },
  { key: 'airports', title: 'Airports and heliports' },
  { key: 'weather', title: 'Weather' },
  { key: 'sun', title: 'Sunrise and sunset' },
  { key: 'kp', title: 'Kp index' }
];

/** Today's date (YYYY-MM-DD) in the viewer's time zone, for the date field's default and limits. */
export function localToday(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** The job's planned date is a useful default only when the function will accept it (past week to about a year ahead). */
export function defaultPlanningDate(plannedDate: string | null | undefined, today: string) {
  if (!plannedDate || !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) return '';
  const days = (Date.parse(`${plannedDate}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000;
  return days >= -7 && days <= 365 ? plannedDate : '';
}
