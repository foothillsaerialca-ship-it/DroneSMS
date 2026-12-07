/**
 * File purpose: Verifies the site-intel rules that do not need recorded data: request validation, the authorization summary,
 * sun-time math, unit parsing and the Kp feed formats.
 * Fallback/error behavior: deterministic assertions; no network access.
 * Known issues: sun-time references come from the astral library, checked to within two minutes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeAuthorization } from '../../../../supabase/functions/site-intel/lib/assess.ts';
import { normalizeLaancGrid } from '../../../../supabase/functions/site-intel/lib/faa.ts';
import { bearingDegrees, compassPoint, distanceNm } from '../../../../supabase/functions/site-intel/lib/geo.ts';
import { normalizeKp } from '../../../../supabase/functions/site-intel/lib/kp.ts';
import { normalizeForecast, normalizeObservation, parseIsoDuration, parseWindMph } from '../../../../supabase/functions/site-intel/lib/nws.ts';
import { parseSiteBriefRequest } from '../../../../supabase/functions/site-intel/lib/request.ts';
import { localDayBoundsUtc, solarEventsUtc, sunTimes } from '../../../../supabase/functions/site-intel/lib/solar.ts';
import type { AirspaceArea, LaancGridData, RestrictionArea, SiteBrief } from '../../../../supabase/functions/site-intel/lib/types.ts';

const NOW = Date.parse('2026-12-04T20:00:00Z');

test('request validation accepts coordinates or an address and applies defaults', () => {
  const noSave = { jobId: null, proposalId: null, refresh: false };
  assert.deepEqual(parseSiteBriefRequest({ latitude: 38.5, longitude: -121.4 }, NOW), { ok: true, value: { latitude: 38.5, longitude: -121.4, obstacleRadiusNm: 1 }, save: noSave });
  assert.deepEqual(parseSiteBriefRequest({ address: '  100   Main St,  Fresno CA ' }, NOW), { ok: true, value: { address: '100 Main St, Fresno CA', obstacleRadiusNm: 1 }, save: noSave });
  const withJob = parseSiteBriefRequest({ latitude: 38.5, longitude: -121.4, jobId: '31000000-0000-0000-0000-0000000000AB', refresh: true }, NOW);
  assert.ok(withJob.ok && withJob.save.jobId === '31000000-0000-0000-0000-0000000000ab' && withJob.save.refresh === true);
  const withProposal = parseSiteBriefRequest({ address: '650 Capitol Mall, Sacramento', proposalId: '42000000-0000-0000-0000-0000000000AB' }, NOW);
  assert.ok(withProposal.ok && withProposal.save.proposalId === '42000000-0000-0000-0000-0000000000ab' && withProposal.save.jobId === null);
  const full = parseSiteBriefRequest({ latitude: 0, longitude: 0, date: '2026-12-10', obstacleRadiusNm: 0.257 }, NOW);
  assert.ok(full.ok && full.value.date === '2026-12-10' && full.value.obstacleRadiusNm === 0.26);
});

test('request validation rejects incomplete, out-of-range and malformed input', () => {
  const rejected = (body: unknown) => {
    const result = parseSiteBriefRequest(body, NOW);
    assert.equal(result.ok, false, JSON.stringify(body));
  };
  rejected(null);
  rejected([]);
  rejected({});
  rejected({ latitude: 38.5 });
  rejected({ latitude: 91, longitude: 0 });
  rejected({ latitude: 0, longitude: -181 });
  rejected({ latitude: '38.5', longitude: '-121' });
  rejected({ latitude: Number.NaN, longitude: 0 });
  rejected({ address: 'abc' });
  rejected({ address: 'x'.repeat(201) });
  rejected({ address: 42 });
  rejected({ address: '100 Main St', date: '2026-02-30' });
  rejected({ address: '100 Main St', date: '12/10/2026' });
  rejected({ address: '100 Main St', date: '2025-01-01' });
  rejected({ address: '100 Main St', obstacleRadiusNm: 0 });
  rejected({ address: '100 Main St', obstacleRadiusNm: 5 });
  rejected({ address: '100 Main St', jobId: 'job-1' });
  rejected({ address: '100 Main St', jobId: 42 });
  rejected({ address: '100 Main St', proposalId: 'proposal-1' });
  rejected({ address: '100 Main St', jobId: '31000000-0000-0000-0000-000000000001', proposalId: '42000000-0000-0000-0000-000000000001' });
  rejected({ address: '100 Main St', jobId: '31000000-0000-0000-0000-000000000001', refresh: 'yes' });
});

const area = (airspaceClass: string, floorFt = 0, ident = 'TST'): AirspaceArea => ({
  class: airspaceClass, type: `CLASS_${airspaceClass}`, name: `TEST CLASS ${airspaceClass}`, ident, floorFt, floorReference: 'SFC', ceilingFt: null, ceilingReference: null
});

const gridCell = (ceiling: number, laanc: number, enabled: string) => normalizeLaancGrid([{
  attributes: { CEILING: ceiling, APT1_LAANC: laanc, APT1_Enabled: enabled, APT1_FAAID: 'TST', APT1_NAME: 'Test Field', AIRSPACE_1: 'D', MAP_EFF: '11/26/2026' }, geometry: null
}]);

function sectionsWith(options: { surface?: AirspaceArea[]; grid?: LaancGridData; areas?: RestrictionArea[]; airspaceDown?: boolean; gridDown?: boolean }) {
  const ok = <T>(data: T) => ({ status: 'ok' as const, source: { name: 'test', url: '' }, fetchedAt: '', data });
  const down = { status: 'unavailable' as const, source: { name: 'test', url: '' }, fetchedAt: '', error: 'The source could not be reached.' };
  return {
    airspace: options.airspaceDown ? down : ok({ surfaceAreas: options.surface ?? [], overlyingAreas: [area('E', 700)] }),
    laancGrid: options.gridDown ? down : ok(options.grid ?? { cell: null }),
    restrictions: ok({ areas: options.areas ?? [], stadiumsWithin3Nm: [] }),
    airports: ok({ searchRadiusNm: 10, airports: [] }),
    obstacles: ok({ searchRadiusNm: 1, totalFound: 0, truncated: false, tallest: null, obstacles: [] }),
    weather: down,
    sun: down,
    kp: down
  } as SiteBrief['sections'];
}

test('authorization summary covers each airspace case with "likely" wording', () => {
  const classG = summarizeAuthorization(sectionsWith({}));
  assert.equal(classG.status, 'not_required_likely');
  assert.match(classG.detail, /likely not required/);

  const laanc = summarizeAuthorization(sectionsWith({ surface: [area('D')], grid: gridCell(200, 1, '107-AA,107-FC,44809-AA') }));
  assert.equal(laanc.status, 'laanc_likely');
  assert.match(laanc.headline, /up to 200 ft AGL/);

  const zeroGrid = summarizeAuthorization(sectionsWith({ surface: [area('D')], grid: gridCell(0, 1, '107-AA,107-FC,44809-AA') }));
  assert.equal(zeroGrid.status, 'laanc_further_coordination');

  const notLaanc = summarizeAuthorization(sectionsWith({ surface: [area('C')], grid: gridCell(0, 0, '') }));
  assert.equal(notLaanc.status, 'authorization_required_no_laanc');
  assert.match(notLaanc.detail, /DroneZone/);

  const noGrid = summarizeAuthorization(sectionsWith({ surface: [area('B')] }));
  assert.equal(noGrid.status, 'authorization_required_no_laanc');

  const boundary = summarizeAuthorization(sectionsWith({ surface: [], grid: gridCell(400, 1, '107-AA') }));
  assert.equal(boundary.status, 'near_boundary');
  assert.match(boundary.detail, /Check the exact boundary/);

  const restricted = summarizeAuthorization(sectionsWith({ surface: [area('D')], areas: [{ kind: 'restricted', name: 'R-2508', detail: null }] }));
  assert.equal(restricted.status, 'restricted');

  const gridDown = summarizeAuthorization(sectionsWith({ surface: [area('D')], gridDown: true }));
  assert.equal(gridDown.status, 'unknown');
  assert.match(gridDown.detail, /Authorization is required/);

  for (const summary of [classG, laanc, zeroGrid, notLaanc, noGrid, boundary, restricted, gridDown]) {
    assert.doesNotMatch(`${summary.headline} ${summary.detail}`, /\b(approved|is authorized)\b/i);
  }
});

test('LAANC grid flags follow the FAA enabled-type codes', () => {
  assert.deepEqual(gridCell(100, 1, '107-AA,107-FC').cell && { ...gridCell(100, 1, '107-AA,107-FC').cell, mapEffectiveDate: null }, {
    ceilingFt: 100, airportId: 'TST', airportName: 'Test Field', airspaceClass: 'D', laancEnabled: true, part107AutoApproval: true, part107FurtherCoordination: true, recreational: false, mapEffectiveDate: null
  });
  assert.equal(gridCell(0, 1, '107-AA,107-FC').cell?.part107AutoApproval, false, 'a 0 ft grid is never automatic');
  assert.equal(gridCell(400, 0, '107-AA').cell?.laancEnabled, false);
  assert.deepEqual(normalizeLaancGrid([]), { cell: null });
  const overlapping = normalizeLaancGrid([{ attributes: { CEILING: 300, APT1_LAANC: 1 }, geometry: null }, { attributes: { CEILING: 100, APT1_LAANC: 1 }, geometry: null }]);
  assert.equal(overlapping.cell?.ceilingFt, 100, 'overlapping cells use the lowest ceiling');
});

const SUN_REFERENCES = [
  { name: 'sacramento', latitude: 38.545, longitude: -121.44, date: '2026-12-04', expected: { civilDawn: '2026-12-04T14:37:40Z', sunrise: '2026-12-04T15:07:39Z', solarNoon: '2026-12-04T19:55:45Z', sunset: '2026-12-05T00:44:19Z', civilDusk: '2026-12-05T01:14:19Z' } },
  { name: 'washington', latitude: 38.8977, longitude: -77.0365, date: '2026-06-21', expected: { civilDawn: '2026-06-21T09:10:36Z', sunrise: '2026-06-21T09:43:18Z', solarNoon: '2026-06-21T17:09:51Z', sunset: '2026-06-22T00:36:42Z', civilDusk: '2026-06-22T01:09:25Z' } },
  { name: 'anchorage', latitude: 61.2181, longitude: -149.9003, date: '2026-03-20', expected: { civilDawn: '2026-03-20T15:16:17Z', sunrise: '2026-03-20T16:00:15Z', solarNoon: '2026-03-20T22:07:10Z', sunset: '2026-03-21T04:15:01Z', civilDusk: '2026-03-21T04:59:12Z' } },
  { name: 'honolulu', latitude: 21.3069, longitude: -157.8583, date: '2026-09-01', expected: { civilDawn: '2026-09-01T15:52:16Z', sunrise: '2026-09-01T16:15:14Z', solarNoon: '2026-09-01T22:31:36Z', sunset: '2026-09-02T04:47:05Z', civilDusk: '2026-09-02T05:10:01Z' } }
];

test('sun times match an independent reference within two minutes', () => {
  for (const reference of SUN_REFERENCES) {
    const events = solarEventsUtc(reference.date, reference.latitude, reference.longitude);
    for (const [key, expected] of Object.entries(reference.expected)) {
      const actual = events[key as keyof typeof events];
      assert.ok(actual !== null, `${reference.name} ${key}`);
      const minutesOff = Math.abs(actual - Date.parse(expected)) / 60000;
      assert.ok(minutesOff <= 2, `${reference.name} ${key} is ${minutesOff.toFixed(1)} min off`);
    }
  }
});

test('sun times are local, and events that do not happen are null', () => {
  const sacramento = sunTimes('2026-12-04', 38.545, -121.44, 'America/Los_Angeles');
  assert.equal(sacramento.sunset, '2026-12-04T16:45:00-08:00');
  const summer = sunTimes('2026-07-04', 38.545, -121.44, 'America/Los_Angeles');
  assert.match(summer.sunset ?? '', /-07:00$/, 'daylight saving offset');
  const fairbanksSolstice = sunTimes('2026-06-21', 64.84, -147.72, 'America/Anchorage');
  assert.equal(fairbanksSolstice.civilDusk, null, 'civil twilight lasts all night');
  assert.notEqual(fairbanksSolstice.sunset, null);
  const utsiagvikWinter = sunTimes('2026-12-21', 71.29, -156.79, 'America/Anchorage');
  assert.equal(utsiagvikWinter.sunrise, null, 'polar night');
});

test('local day bounds follow the site time zone', () => {
  const { start, end } = localDayBoundsUtc('2026-12-04', 'America/Los_Angeles');
  assert.equal(new Date(start).toISOString(), '2026-12-04T08:00:00.000Z');
  assert.equal(end - start, 86400000);
  assert.equal(new Date(localDayBoundsUtc('2026-12-04', 'UTC').start).toISOString(), '2026-12-04T00:00:00.000Z');
});

test('local day bounds are correct on daylight-saving change days', () => {
  const springForward = localDayBoundsUtc('2027-03-14', 'America/Los_Angeles');
  assert.equal(new Date(springForward.start).toISOString(), '2027-03-14T08:00:00.000Z');
  assert.equal(new Date(springForward.end).toISOString(), '2027-03-15T07:00:00.000Z');
  assert.equal((springForward.end - springForward.start) / 3600000, 23);
  const fallBack = localDayBoundsUtc('2027-11-07', 'America/Los_Angeles');
  assert.equal(new Date(fallBack.start).toISOString(), '2027-11-07T07:00:00.000Z');
  assert.equal((fallBack.end - fallBack.start) / 3600000, 25);
  // Arizona does not observe daylight saving time.
  assert.equal((localDayBoundsUtc('2027-03-14', 'America/Phoenix').end - localDayBoundsUtc('2027-03-14', 'America/Phoenix').start) / 3600000, 24);
});

test('visibility just under the 3 mile Part 107 minimum is never rounded up to 3', () => {
  const observation = normalizeObservation({ properties: { timestamp: '2026-12-04T20:00:00+00:00', visibility: { value: 4800 } } }, { id: 'KTST', name: null, distanceNm: null });
  assert.equal(observation?.visibilityMi, 2.9);
  const clear = normalizeObservation({ properties: { timestamp: '2026-12-04T20:00:00+00:00', visibility: { value: 16093.44 } } }, { id: 'KTST', name: null, distanceNm: null });
  assert.equal(clear?.visibilityMi, 10, 'exactly 10 miles stays 10');

  const start = Date.parse('2026-12-04T20:00:00Z');
  const forecast = normalizeForecast(
    { properties: { periods: [{ startTime: '2026-12-04T20:00:00+00:00', windSpeed: '5 mph', shortForecast: 'Fog' }] } },
    { properties: { visibility: { values: [{ validTime: '2026-12-04T20:00:00+00:00/PT1H', value: 4800 }] } } },
    start - 3600000, start + 3600000, start
  );
  assert.equal(forecast.minVisibilityMi, 2.9);
});

test('distance, bearing and compass helpers', () => {
  // Sacramento Executive to Sacramento International is about 12 nm.
  const distance = distanceNm(38.5126, -121.4934, 38.6954, -121.5908);
  assert.ok(distance > 11.5 && distance < 12.5, `distance ${distance}`);
  assert.equal(compassPoint(bearingDegrees(38.5, -121.5, 38.6, -121.5)), 'N');
  assert.equal(compassPoint(bearingDegrees(38.5, -121.5, 38.5, -121.4)), 'E');
  assert.equal(compassPoint(359), 'N');
  assert.equal(compassPoint(225), 'SW');
});

test('NWS duration and wind text parsing', () => {
  assert.equal(parseIsoDuration('PT1H'), 3600000);
  assert.equal(parseIsoDuration('PT30M'), 1800000);
  assert.equal(parseIsoDuration('P1DT6H'), 30 * 3600000);
  assert.equal(parseIsoDuration('nonsense'), null);
  assert.equal(parseWindMph('5 mph'), 5);
  assert.equal(parseWindMph('10 to 15 mph'), 15);
  assert.equal(parseWindMph(''), null);
  assert.equal(parseWindMph(undefined), null);
});

test('Kp parsing accepts both NOAA feed formats', () => {
  const dayStart = Date.parse('2026-12-04T08:00:00Z');
  const dayEnd = dayStart + 86400000;
  const objectRows = [
    { time_tag: '2026-12-04T15:00:00', kp: 2.33, observed: 'observed' },
    { time_tag: '2026-12-04T18:00:00', kp: 3, observed: 'estimated' },
    { time_tag: '2026-12-04T21:00:00', kp: 4.67, observed: 'predicted' },
    { time_tag: '2026-12-08T21:00:00', kp: 8, observed: 'predicted' }
  ];
  const fromObjects = normalizeKp(objectRows, NOW, dayStart, dayEnd);
  assert.deepEqual(fromObjects.current, { kp: 3, time: '2026-12-04T18:00:00.000Z', observed: false });
  assert.equal(fromObjects.planningDateMax, 4.67);
  assert.equal(fromObjects.next72hMax, 4.67, 'rows beyond 72 hours are excluded');

  const arrayRows = [['time_tag', 'Kp', 'a_running', 'station_count'], ['2026-12-04 15:00:00.000', '2.33', '9', '8'], ['bad', 'x', '0', '0']];
  assert.deepEqual(normalizeKp(arrayRows, NOW, dayStart, dayEnd).current, { kp: 2.33, time: '2026-12-04T15:00:00.000Z', observed: true });
  assert.deepEqual(normalizeKp('not a list', NOW, dayStart, dayEnd), { current: null, planningDateMax: null, next72hMax: null });
});
