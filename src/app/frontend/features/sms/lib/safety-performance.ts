/**
 * File purpose: Safety objectives and safety performance indicators (SPIs): reporting periods, rates per 100 flight hours
 * overall, by aircraft, and by service type, and whether each objective's target is met.
 * Fallback/error behavior: Rates with no flight hours are null ("no data"), never zero or infinity.
 * Known limitation: A safety event or near miss on a job counts against every aircraft that flew on that job, because
 * events are recorded per job, not per aircraft.
 */

/** Must match the safety_objectives.indicator check constraint. */
export const objectiveIndicators = [
  'Safety events per 100 flight hours',
  'Near misses per 100 flight hours',
  'Flight anomalies per 100 flight hours',
  'Safety reports submitted',
  'Overdue corrective actions',
  'Corrective actions completed on time (%)',
] as const;
export const objectiveComparisons = ['At most', 'At least'] as const;
export const objectiveReviewPeriods = ['Quarter', 'Year'] as const;

export type ObjectiveIndicator = (typeof objectiveIndicators)[number];

/** The default direction for a new objective on this indicator. */
export function defaultComparison(indicator: string): 'At most' | 'At least' {
  return indicator === 'Safety reports submitted' || indicator === 'Corrective actions completed on time (%)' ? 'At least' : 'At most';
}

export type SafetyObjective = {
  id: string;
  title: string;
  description: string | null;
  indicator: string;
  comparison: string;
  target_value: number | string;
  review_period: string;
  retired_at: string | null;
};

export type PerformanceFlightRow = {
  job_id: string; service_type: string | null; aircraft_id: string; aircraft_name: string;
  flights: number; minutes: number | string; anomalies: number;
};
export type PerformanceJobRow = { job_id: string; service_type: string | null; safety_events: number; near_misses: number; reports: number };
export type PerformanceData = {
  period_start: string;
  period_end: string;
  flights: PerformanceFlightRow[];
  jobs: PerformanceJobRow[];
  unlinked: { reports: number; near_misses: number };
  corrective_actions: { due_in_period: number; completed_on_time: number; overdue_now: number };
};

export type PerformanceRow = {
  key: string;
  label: string;
  flights: number;
  flightHours: number;
  anomalies: number;
  safetyEvents: number;
  nearMisses: number;
  eventsPer100: number | null;
  nearMissesPer100: number | null;
  anomaliesPer100: number | null;
};

export type PerformanceSummary = {
  /** exact holds unrounded rates, used to judge objectives; the row's own rates are rounded for display. */
  overall: PerformanceRow & { reports: number; exact: { eventsPer100: number | null; nearMissesPer100: number | null; anomaliesPer100: number | null } };
  byAircraft: PerformanceRow[];
  byServiceType: PerformanceRow[];
  correctiveActions: PerformanceData['corrective_actions'] & { onTimePercent: number | null; onTimeExact: number | null };
};

export type Period = { key: string; label: string; start: string; end: string };

/** Events per 100 flight hours, unrounded; null without flight hours. */
export function exactRatePer100(count: number, flightHours: number): number | null {
  if (!(flightHours > 0)) return null;
  return (count / flightHours) * 100;
}

/** Events per 100 flight hours, to one decimal for display; null without flight hours. */
export function ratePer100(count: number, flightHours: number): number | null {
  const rate = exactRatePer100(count, flightHours);
  return rate === null ? null : Math.round(rate * 10) / 10;
}

function hours(minutes: number) {
  return Math.round((minutes / 60) * 10) / 10;
}

function finishRow(key: string, label: string, flights: number, minutes: number, anomalies: number, safetyEvents: number, nearMisses: number): PerformanceRow {
  const flightHours = hours(minutes);
  const exactHours = minutes / 60;
  return {
    key, label, flights, flightHours, anomalies, safetyEvents, nearMisses,
    eventsPer100: ratePer100(safetyEvents, exactHours),
    nearMissesPer100: ratePer100(nearMisses, exactHours),
    anomaliesPer100: ratePer100(anomalies, exactHours),
  };
}

type Tally = { label: string; flights: number; minutes: number; anomalies: number; safetyEvents: number; nearMisses: number };
function tally(map: Map<string, Tally>, key: string, label: string) {
  let entry = map.get(key);
  if (!entry) { entry = { label, flights: 0, minutes: 0, anomalies: 0, safetyEvents: 0, nearMisses: 0 }; map.set(key, entry); }
  return entry;
}
function rows(map: Map<string, Tally>) {
  return [...map.entries()]
    .map(([key, t]) => finishRow(key, t.label, t.flights, t.minutes, t.anomalies, t.safetyEvents, t.nearMisses))
    .sort((a, b) => b.flightHours - a.flightHours || a.label.localeCompare(b.label));
}

/** Turns safety_performance_data into overall, per-aircraft, and per-service-type indicators. */
export function summarizePerformance(data: PerformanceData): PerformanceSummary {
  const jobs = new Map(data.jobs.map((job) => [job.job_id, job]));
  const aircraft = new Map<string, Tally>();
  const services = new Map<string, Tally>();
  const aircraftJobs = new Map<string, Set<string>>();
  let flights = 0; let minutes = 0; let anomalies = 0;

  for (const flight of data.flights) {
    const flightMinutes = Number(flight.minutes) || 0;
    flights += flight.flights; minutes += flightMinutes; anomalies += flight.anomalies;
    const plane = tally(aircraft, flight.aircraft_id, flight.aircraft_name);
    plane.flights += flight.flights; plane.minutes += flightMinutes; plane.anomalies += flight.anomalies;
    const service = flight.service_type || 'Unspecified';
    const byService = tally(services, service, service);
    byService.flights += flight.flights; byService.minutes += flightMinutes; byService.anomalies += flight.anomalies;
    const flown = aircraftJobs.get(flight.aircraft_id) ?? new Set<string>();
    flown.add(flight.job_id);
    aircraftJobs.set(flight.aircraft_id, flown);
  }
  for (const [aircraftId, jobIds] of aircraftJobs) {
    const plane = aircraft.get(aircraftId)!;
    for (const jobId of jobIds) {
      const job = jobs.get(jobId);
      if (job) { plane.safetyEvents += job.safety_events; plane.nearMisses += job.near_misses; }
    }
  }
  let safetyEvents = 0; let nearMisses = data.unlinked.near_misses; let reports = data.unlinked.reports;
  for (const job of data.jobs) {
    safetyEvents += job.safety_events; nearMisses += job.near_misses; reports += job.reports;
    const service = job.service_type || 'Unspecified';
    const byService = tally(services, service, service);
    byService.safetyEvents += job.safety_events; byService.nearMisses += job.near_misses;
  }

  const ca = data.corrective_actions;
  const onTimeExact = ca.due_in_period > 0 ? (ca.completed_on_time / ca.due_in_period) * 100 : null;
  const exactHours = minutes / 60;
  return {
    overall: {
      ...finishRow('overall', 'All operations', flights, minutes, anomalies, safetyEvents, nearMisses),
      reports,
      exact: {
        eventsPer100: exactRatePer100(safetyEvents, exactHours),
        nearMissesPer100: exactRatePer100(nearMisses, exactHours),
        anomaliesPer100: exactRatePer100(anomalies, exactHours),
      },
    },
    byAircraft: rows(aircraft),
    byServiceType: rows(services),
    // Display value rounds down, so 99.6% shows as 99.6% and never as 100%.
    correctiveActions: { ...ca, onTimePercent: onTimeExact === null ? null : Math.floor(onTimeExact * 10) / 10, onTimeExact },
  };
}

/** The current, unrounded value of an objective's indicator, or null when there is nothing to measure. */
export function indicatorValue(indicator: string, summary: PerformanceSummary): number | null {
  switch (indicator) {
    case 'Safety events per 100 flight hours': return summary.overall.exact.eventsPer100;
    case 'Near misses per 100 flight hours': return summary.overall.exact.nearMissesPer100;
    case 'Flight anomalies per 100 flight hours': return summary.overall.exact.anomaliesPer100;
    case 'Safety reports submitted': return summary.overall.reports;
    case 'Overdue corrective actions': return summary.correctiveActions.overdue_now;
    case 'Corrective actions completed on time (%)': return summary.correctiveActions.onTimeExact;
    default: return null;
  }
}

export type ObjectiveStatus = 'Met' | 'Not met' | 'No data';

export function objectiveStatus(objective: Pick<SafetyObjective, 'comparison' | 'target_value'>, value: number | null): ObjectiveStatus {
  if (value === null) return 'No data';
  const target = Number(objective.target_value);
  return (objective.comparison === 'At least' ? value >= target : value <= target) ? 'Met' : 'Not met';
}

/** Display form of an indicator value. Rounding never crosses the 100% line, so a missed deadline never reads as 100%. */
export function formatIndicatorValue(indicator: string, value: number | null) {
  if (value === null) return 'No data';
  if (indicator.endsWith('(%)')) return `${Math.floor(value * 10) / 10}%`;
  return String(Math.round(value * 100) / 100);
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;
function lastDay(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The calendar quarter containing a YYYY-MM-DD date. */
export function quarterOf(date: string): Period {
  const [year, month] = date.split('-').map(Number);
  const quarter = Math.floor((month - 1) / 3) + 1;
  const startMonth = (quarter - 1) * 3 + 1;
  return {
    key: `${year}-Q${quarter}`,
    label: `Q${quarter} ${year}`,
    start: iso(year, startMonth, 1),
    end: iso(year, startMonth + 2, lastDay(year, startMonth + 2)),
  };
}

/** The quarter before the given one. */
export function previousQuarter(period: Period): Period {
  const [year, month] = period.start.split('-').map(Number);
  return month === 1 ? quarterOf(iso(year - 1, 10, 1)) : quarterOf(iso(year, month - 3, 1));
}

/** Reporting periods offered on the safety performance page, newest first. */
export function performancePeriods(today: string): Period[] {
  const current = quarterOf(today);
  const last = previousQuarter(current);
  const year = Number(today.slice(0, 4));
  const [y, m, d] = today.split('-').map(Number);
  const yearAgo = new Date(Date.UTC(y - 1, m - 1, d + 1)).toISOString().slice(0, 10);
  return [
    { ...current, label: `This quarter (${current.label})` },
    { ...last, label: `Last quarter (${last.label})` },
    { key: `${year}-YTD`, label: `Year to date (${year})`, start: iso(year, 1, 1), end: today },
    { key: 'last-12-months', label: 'Last 12 months', start: yearAgo, end: today },
  ];
}

/** The period an objective is judged over: its quarter, or the year to date. */
export function objectivePeriod(reviewPeriod: string, today: string): Period {
  if (reviewPeriod === 'Year') {
    const year = Number(today.slice(0, 4));
    return { key: `${year}-YTD`, label: `${year} to date`, start: iso(year, 1, 1), end: today };
  }
  const quarter = quarterOf(today);
  return { ...quarter, label: `${quarter.label} to date`, end: today };
}

export type ObjectiveDraft = { id: string | null; title: string; indicator: string; comparison: string; target: string; period: string; description: string };

export function validateObjective(draft: ObjectiveDraft): string | null {
  if (!draft.title.trim()) return 'Name the safety objective.';
  if (!(objectiveIndicators as readonly string[]).includes(draft.indicator)) return 'Choose an indicator.';
  const target = Number(draft.target);
  if (draft.target.trim() === '' || !Number.isFinite(target) || target < 0) return 'Enter a target of zero or more.';
  if (draft.indicator.endsWith('(%)') && target > 100) return 'A percentage target cannot exceed 100.';
  return null;
}
