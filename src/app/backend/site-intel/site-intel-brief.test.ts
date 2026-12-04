/**
 * File purpose: Verifies the site-intel Edge Function's brief against recorded FAA, NWS, NOAA and Census responses.
 * Fallback/error behavior: requests are replayed from fixtures; any unrecorded URL fails, so tests never reach the network.
 * Known issues: fixtures are real public data from 2026-12-04; re-record with scripts/record-site-intel-fixtures.ts when sources change shape.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSiteBrief, DISCLAIMER } from '../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../supabase/functions/site-intel/lib/request.ts';
import type { SiteBrief } from '../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch, type SiteIntelFixture } from '../../../test/site-intel-replay.ts';

const sacramento = loadSiteIntelFixture('sacramento-class-d');
const washington = loadSiteIntelFixture('washington-p56');

async function run(fixture: SiteIntelFixture, options: { request?: Record<string, unknown>; override?: Parameters<typeof replayFetch>[1] } = {}) {
  const now = Date.parse(fixture.recordedAt);
  const parsed = parseSiteBriefRequest(options.request ?? fixture.request, now);
  assert.ok(parsed.ok, 'fixture request should validate');
  const replay = replayFetch(fixture, options.override);
  const sourceErrors: string[] = [];
  const result = await buildSiteBrief(parsed.value, { fetch: replay.fetch, now: () => now, userAgent: 'test', onSourceError: (source) => sourceErrors.push(source) });
  return { result, requested: replay.requested, sourceErrors };
}

async function brief(fixture: SiteIntelFixture, options: Parameters<typeof run>[1] = {}): Promise<SiteBrief> {
  const { result } = await run(fixture, options);
  assert.ok(result.ok, 'brief should build');
  return result.brief;
}

const isoDay = (value: string) => value.slice(0, 10);

test('Class D site: every source succeeds and LAANC is reported as likely, never as approved', async () => {
  const { result, requested, sourceErrors } = await run(sacramento);
  assert.ok(result.ok);
  const { brief: siteBrief } = result;
  assert.deepEqual(sourceErrors, []);
  for (const [name, section] of Object.entries(siteBrief.sections)) assert.equal(section.status, 'ok', `${name} should be ok`);
  assert.equal(requested.includes('census'), false, 'coordinates must not be geocoded');

  assert.equal(siteBrief.version, 1);
  assert.equal(siteBrief.timeZone, 'America/Los_Angeles');
  assert.equal(siteBrief.planningDate, '2026-12-04');
  assert.equal(siteBrief.location.source, 'coordinates');
  assert.equal(siteBrief.authorization.status, 'laanc_likely');
  assert.match(siteBrief.authorization.headline, /Class D \(SAC\).*400 ft AGL/);
  assert.match(siteBrief.authorization.detail, /Authorization is required before flight/);
  assert.doesNotMatch(JSON.stringify(siteBrief.authorization), /approved|authorized/i);
  assert.equal(siteBrief.disclaimer, DISCLAIMER);
  assert.ok(siteBrief.manualChecks.some((check) => /TFRs and NOTAMs/.test(check)));

  const surfaceClasses = siteBrief.sections.airspace.data?.surfaceAreas.map((area) => area.class);
  assert.deepEqual(surfaceClasses, ['D', 'E']);
  assert.ok(siteBrief.sections.airspace.data?.overlyingAreas.every((area) => area.floorFt > 0));

  const cell = siteBrief.sections.laancGrid.data?.cell;
  assert.equal(cell?.ceilingFt, 400);
  assert.equal(cell?.airportId, 'SAC');
  assert.equal(cell?.laancEnabled, true);
  assert.equal(cell?.part107AutoApproval, true);
});

test('Class D site: airports and obstacles are measured from the site and ordered nearest first', async () => {
  const siteBrief = await brief(sacramento);
  const airports = siteBrief.sections.airports.data?.airports ?? [];
  assert.ok(airports.length > 0);
  assert.deepEqual(airports.map((airport) => airport.distanceNm), [...airports.map((airport) => airport.distanceNm)].sort((a, b) => a - b));
  const sac = airports.find((airport) => airport.ident === 'SAC');
  assert.ok(sac && sac.distanceNm > 2 && sac.distanceNm < 5, 'Sacramento Executive is about 3 nm away');
  assert.equal(sac?.type, 'Airport');
  assert.ok(airports.every((airport) => airport.elevationFt === null || Number.isInteger(airport.elevationFt)));

  const obstacles = siteBrief.sections.obstacles.data;
  assert.ok(obstacles);
  assert.equal(obstacles.searchRadiusNm, 1);
  assert.equal(obstacles.truncated, false);
  assert.ok(obstacles.totalFound >= obstacles.obstacles.length);
  assert.ok(obstacles.obstacles.every((obstacle) => obstacle.distanceNm <= 1.01));
  assert.deepEqual(obstacles.obstacles.map((obstacle) => obstacle.distanceNm), [...obstacles.obstacles.map((obstacle) => obstacle.distanceNm)].sort((a, b) => a - b));
  // The recorded site has both verified ("O") and unverified ("U") obstacles in the FAA file.
  assert.ok(obstacles.obstacles.some((obstacle) => obstacle.verified) && obstacles.obstacles.some((obstacle) => !obstacle.verified));
  assert.ok(obstacles.obstacles.every((obstacle) => obstacle.lighting && obstacle.marking && !/^[A-Z]$/.test(obstacle.lighting)), 'lighting codes are spelled out');
  assert.equal(obstacles.tallest?.aglFt, Math.max(...obstacles.obstacles.map((obstacle) => obstacle.aglFt)));
  assert.ok(siteBrief.warnings.some((warning) => warning.section === 'obstacles' && warning.message.includes(`${obstacles.tallest?.aglFt} ft AGL`)));
});

test('Class D site: weather, sun times and Kp use the site time zone and planning day', async () => {
  const siteBrief = await brief(sacramento);
  const weather = siteBrief.sections.weather.data;
  assert.ok(weather);
  assert.equal(weather.place, 'Sacramento, CA');
  assert.equal(weather.observation?.station, 'KSAC');
  assert.equal(weather.forecast.coverage, 'covered');
  assert.ok(weather.forecast.hours.length > 0);
  assert.ok(weather.forecast.hours.every((hour) => isoDay(hour.startTime) === '2026-12-04' && hour.startTime.endsWith('-08:00')));
  assert.ok(weather.forecast.hours.some((hour) => hour.windGustMph !== null), 'gusts come from the NWS grid data');
  assert.equal(weather.forecast.maxWindMph, Math.max(...weather.forecast.hours.map((hour) => hour.windMph ?? 0)));

  const sun = siteBrief.sections.sun.data;
  assert.equal(sun?.sunset, '2026-12-04T16:45:00-08:00');
  assert.equal(sun?.civilDusk, '2026-12-04T17:14:00-08:00');

  const kp = siteBrief.sections.kp.data;
  assert.ok(kp?.current && kp.current.kp >= 0 && kp.current.kp <= 9);
  assert.ok(kp?.planningDateMax !== null);
});

test('White House address: geocoded, inside prohibited area P-56, with stadium and Class B surface area', async () => {
  const siteBrief = await brief(washington);
  assert.equal(siteBrief.location.source, 'address');
  assert.equal(siteBrief.location.matchedAddress, '1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500');
  assert.ok(Math.abs(siteBrief.location.latitude - 38.8987) < 0.001);
  assert.equal(siteBrief.timeZone, 'America/New_York');

  assert.equal(siteBrief.authorization.status, 'restricted');
  assert.match(siteBrief.authorization.headline, /prohibited area P-56/);
  assert.match(siteBrief.authorization.detail, /LAANC does not apply/);
  assert.deepEqual(siteBrief.sections.restrictions.data?.areas.map((area) => [area.kind, area.name]), [['prohibited', 'P-56']]);
  assert.equal(siteBrief.sections.laancGrid.data?.cell, null);
  assert.ok(siteBrief.sections.airspace.data?.surfaceAreas.some((area) => area.class === 'B'));
  assert.ok(siteBrief.sections.restrictions.data?.stadiumsWithin3Nm.some((stadium) => stadium.name === 'Nationals Park'));
  assert.ok(siteBrief.warnings.some((warning) => warning.message.startsWith('Nationals Park')));
  assert.equal(siteBrief.sections.obstacles.data?.tallest?.type, 'MONUMENT');
});

test('one failed source is reported as unavailable without hiding the others', async () => {
  const { result, sourceErrors } = await run(sacramento, { override: (key) => key === 'faa:Digital_Obstacle_File' ? new Response('down', { status: 500 }) : undefined });
  assert.ok(result.ok);
  const { sections, warnings, authorization } = result.brief;
  assert.equal(sections.obstacles.status, 'unavailable');
  assert.equal(sections.obstacles.error, 'The source returned HTTP 500.');
  assert.equal(sections.obstacles.data, undefined);
  assert.deepEqual(sourceErrors, ['obstacles']);
  assert.equal(sections.airspace.status, 'ok');
  assert.equal(sections.weather.status, 'ok');
  assert.equal(authorization.status, 'laanc_likely');
  assert.ok(warnings.some((warning) => warning.section === 'obstacles' && /could not be checked.*Check it manually/.test(warning.message)));
});

test('an ArcGIS error body counts as a failure, not as empty results', async () => {
  const brokenBody = new Response(JSON.stringify({ error: { code: 400, message: 'Invalid query' } }), { status: 200 });
  const siteBrief = await brief(washington, { override: (key) => key === 'faa:Special_Use_Airspace' ? brokenBody : undefined });
  assert.equal(siteBrief.sections.restrictions.status, 'unavailable');
  assert.equal(siteBrief.sections.restrictions.error, 'The source rejected the query.');
  // Without the restriction data the prohibited area cannot be seen, so the summary must fall back to the airspace, not to "clear".
  assert.notEqual(siteBrief.authorization.status, 'not_required_likely');
  assert.ok(siteBrief.warnings.some((warning) => warning.section === 'restrictions'));
});

test('missing airspace data gives an unknown summary, never "not required"', async () => {
  const siteBrief = await brief(sacramento, {
    override: (key) => key === 'faa:Class_Airspace' || key === 'faa:FAA_UAS_FacilityMap_Data' ? new TypeError('network down') : undefined
  });
  assert.equal(siteBrief.sections.airspace.error, 'The source could not be reached.');
  assert.equal(siteBrief.authorization.status, 'unknown');
});

test('NWS outage: weather is unavailable, sun times still calculate in UTC, other sources unaffected', async () => {
  const siteBrief = await brief(sacramento, { override: (key) => key.startsWith('nws:') ? new TypeError('network down') : undefined });
  assert.equal(siteBrief.sections.weather.status, 'unavailable');
  assert.equal(siteBrief.timeZone, 'UTC');
  assert.equal(siteBrief.sections.sun.status, 'ok');
  assert.match(siteBrief.sections.sun.data?.sunset ?? '', /\+00:00$/);
  assert.equal(siteBrief.sections.airspace.status, 'ok');
  assert.equal(siteBrief.sections.kp.status, 'ok');
});

test('optional NWS data (gusts, observation) can fail without failing the weather section', async () => {
  const siteBrief = await brief(sacramento, { override: (key) => key === 'nws:grid' || key === 'nws:stations' ? new Response('', { status: 503 }) : undefined });
  const weather = siteBrief.sections.weather;
  assert.equal(weather.status, 'ok');
  assert.equal(weather.data?.observation, null);
  assert.ok(weather.data?.forecast.hours.every((hour) => hour.windGustMph === null && hour.visibilityMi === null));
  assert.ok((weather.data?.forecast.hours.length ?? 0) > 0);
});

test('planning dates outside the hourly forecast are labeled, with the right advice', async () => {
  const future = await brief(sacramento, { request: { ...sacramento.request, date: '2026-12-20' } });
  assert.equal(future.planningDate, '2026-12-20');
  assert.equal(future.sections.weather.data?.forecast.coverage, 'beyond_forecast');
  assert.ok(future.warnings.some((warning) => /Refresh the brief within seven days/.test(warning.message)));
  assert.equal(isoDay(future.sections.sun.data?.sunset ?? ''), '2026-12-20');

  const past = await brief(sacramento, { request: { ...sacramento.request, date: '2026-12-01' } });
  assert.equal(past.sections.weather.data?.forecast.coverage, 'past_date');
  assert.ok(past.warnings.some((warning) => /planning date has passed/.test(warning.message)));
  assert.ok(!past.warnings.some((warning) => /within seven days/.test(warning.message)));
});

test('a geomagnetic storm in the Kp forecast adds a GNSS caution', async () => {
  const stormRows = [0, 3, 6, 9, 12, 15, 18, 21].map((hour) => ({ time_tag: `2026-12-04T${String(hour).padStart(2, '0')}:00:00`, kp: hour === 21 ? 6.33 : 2, observed: hour < 18 ? 'observed' : 'predicted', noaa_scale: null }));
  const siteBrief = await brief(sacramento, { override: (key) => key === 'kp' ? new Response(JSON.stringify(stormRows)) : undefined });
  assert.equal(siteBrief.sections.kp.data?.planningDateMax, 6.33);
  assert.ok(siteBrief.warnings.some((warning) => warning.section === 'kp' && /6\.33/.test(warning.message)));
});

test('address lookups: no match is a 422, an unavailable geocoder is a 502', async () => {
  const noMatch = await run(washington, { override: (key) => key === 'census' ? new Response(JSON.stringify({ result: { addressMatches: [] } })) : undefined });
  assert.equal(noMatch.result.ok, false);
  assert.equal(!noMatch.result.ok && noMatch.result.status, 422);
  assert.equal(noMatch.requested.length, 1, 'nothing else is fetched without a location');

  const down = await run(washington, { override: (key) => key === 'census' ? new TypeError('network down') : undefined });
  assert.equal(!down.result.ok && down.result.status, 502);
  assert.match(!down.result.ok ? down.result.error : '', /Enter coordinates instead/);
});
