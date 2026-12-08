import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultComparison,
  formatIndicatorValue,
  indicatorValue,
  objectivePeriod,
  objectiveStatus,
  type PerformanceData,
  performancePeriods,
  previousQuarter,
  quarterOf,
  ratePer100,
  summarizePerformance,
  validateObjective,
} from './safety-performance.ts';

const data: PerformanceData = {
  period_start: '2026-10-01',
  period_end: '2026-12-31',
  flights: [
    { job_id: 'j1', service_type: 'Inspection', aircraft_id: 'a1', aircraft_name: 'Mapper', flights: 4, minutes: 120, anomalies: 1 },
    { job_id: 'j2', service_type: 'Spraying', aircraft_id: 'a1', aircraft_name: 'Mapper', flights: 2, minutes: '60.0', anomalies: 0 },
    { job_id: 'j2', service_type: 'Spraying', aircraft_id: 'a2', aircraft_name: 'Sprayer', flights: 3, minutes: 180, anomalies: 2 },
  ],
  jobs: [
    { job_id: 'j2', service_type: 'Spraying', safety_events: 1, near_misses: 2, reports: 3 },
    { job_id: 'j3', service_type: 'Mapping', safety_events: 1, near_misses: 0, reports: 0 },
  ],
  unlinked: { reports: 2, near_misses: 1 },
  corrective_actions: { due_in_period: 4, completed_on_time: 3, overdue_now: 1 },
};

test('rates are per 100 flight hours and null without hours', () => {
  assert.equal(ratePer100(3, 6), 50);
  assert.equal(ratePer100(1, 0), null);
  assert.equal(ratePer100(0, 2), 0);
});

test('overall indicators include unlinked reports and every job', () => {
  const { overall, correctiveActions } = summarizePerformance(data);
  assert.equal(overall.flights, 9);
  assert.equal(overall.flightHours, 6);
  assert.equal(overall.safetyEvents, 2);
  assert.equal(overall.nearMisses, 3);
  assert.equal(overall.reports, 5);
  assert.equal(overall.eventsPer100, 33.3);
  assert.equal(overall.anomaliesPer100, 50);
  assert.equal(correctiveActions.onTimePercent, 75);
});

test('events count against every aircraft that flew the job', () => {
  const { byAircraft } = summarizePerformance(data);
  const mapper = byAircraft.find((row) => row.label === 'Mapper')!;
  const sprayer = byAircraft.find((row) => row.label === 'Sprayer')!;
  assert.equal(mapper.flightHours, 3);
  assert.equal(mapper.safetyEvents, 1);
  assert.equal(sprayer.safetyEvents, 1);
  assert.equal(sprayer.nearMissesPer100, 66.7);
});

test('service types combine flight hours and job events; a type with no hours has no rate', () => {
  const { byServiceType } = summarizePerformance(data);
  const spraying = byServiceType.find((row) => row.label === 'Spraying')!;
  assert.equal(spraying.flightHours, 4);
  assert.equal(spraying.eventsPer100, 25);
  const mapping = byServiceType.find((row) => row.label === 'Mapping')!;
  assert.equal(mapping.safetyEvents, 1);
  assert.equal(mapping.eventsPer100, null);
  assert.equal(byServiceType[0].label, 'Spraying');
});

test('objectives are met, not met, or have no data', () => {
  const summary = summarizePerformance(data);
  assert.equal(objectiveStatus({ comparison: 'At most', target_value: '40' }, indicatorValue('Safety events per 100 flight hours', summary)), 'Met');
  assert.equal(objectiveStatus({ comparison: 'At least', target_value: 90 }, indicatorValue('Corrective actions completed on time (%)', summary)), 'Not met');
  assert.equal(objectiveStatus({ comparison: 'At least', target_value: 5 }, indicatorValue('Safety reports submitted', summary)), 'Met');
  assert.equal(objectiveStatus({ comparison: 'At most', target_value: 0 }, indicatorValue('Overdue corrective actions', summary)), 'Not met');
  const empty = summarizePerformance({ ...data, flights: [], corrective_actions: { due_in_period: 0, completed_on_time: 0, overdue_now: 0 } });
  assert.equal(objectiveStatus({ comparison: 'At most', target_value: 1 }, indicatorValue('Near misses per 100 flight hours', empty)), 'No data');
  assert.equal(formatIndicatorValue('Corrective actions completed on time (%)', 75), '75%');
  assert.equal(formatIndicatorValue('Near misses per 100 flight hours', null), 'No data');
  assert.equal(defaultComparison('Safety reports submitted'), 'At least');
});

test('objectives are judged on unrounded values', () => {
  const nearly = summarizePerformance({ ...data, corrective_actions: { due_in_period: 250, completed_on_time: 249, overdue_now: 0 } });
  assert.equal(nearly.correctiveActions.onTimePercent, 99.6);
  assert.equal(objectiveStatus({ comparison: 'At least', target_value: 100 }, indicatorValue('Corrective actions completed on time (%)', nearly)), 'Not met');
  assert.equal(formatIndicatorValue('Corrective actions completed on time (%)', 99.96), '99.9%');
  // 2 events in 6 flight hours is 33.33 per 100 hours: displayed as 33.3, but above a 33.3 target.
  const rates = summarizePerformance(data);
  assert.equal(rates.overall.eventsPer100, 33.3);
  assert.equal(objectiveStatus({ comparison: 'At most', target_value: 33.3 }, indicatorValue('Safety events per 100 flight hours', rates)), 'Not met');
});

test('quarters and reporting periods', () => {
  assert.deepEqual(quarterOf('2026-12-08'), { key: '2026-Q4', label: 'Q4 2026', start: '2026-10-01', end: '2026-12-31' });
  assert.equal(quarterOf('2028-02-10').end, '2028-03-31');
  assert.equal(previousQuarter(quarterOf('2026-01-15')).label, 'Q4 2025');
  const periods = performancePeriods('2026-12-08');
  assert.deepEqual(periods.map((period) => period.start), ['2026-10-01', '2026-07-01', '2026-01-01', '2025-12-09']);
  assert.equal(objectivePeriod('Quarter', '2026-12-08').end, '2026-12-08');
  assert.equal(objectivePeriod('Year', '2026-12-08').start, '2026-01-01');
});

test('objective validation', () => {
  const draft = { id: null, title: 'Fewer events', indicator: 'Near misses per 100 flight hours', comparison: 'At most', target: '2', period: 'Quarter', description: '' };
  assert.equal(validateObjective(draft), null);
  assert.equal(validateObjective({ ...draft, title: ' ' }), 'Name the safety objective.');
  assert.equal(validateObjective({ ...draft, target: '' }), 'Enter a target of zero or more.');
  assert.equal(validateObjective({ ...draft, indicator: 'Corrective actions completed on time (%)', target: '101' }), 'A percentage target cannot exceed 100.');
});
