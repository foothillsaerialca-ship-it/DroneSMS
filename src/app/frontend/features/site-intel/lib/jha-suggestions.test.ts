/**
 * File purpose: Verifies how saved site briefs become JHA Site Conditions and Airspace suggestions.
 * Fallback/error behavior: briefs are built from recorded public-data responses; no network access.
 * Known issues: the airspace mapping follows the Part 107 gates in the database, where Class E plus "Yes" marks a surface area.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSiteBrief } from '../../../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../../../supabase/functions/site-intel/lib/request.ts';
import type { AuthorizationStatus, SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../../../test/site-intel-replay.ts';
import { jhaSuggestions, type JhaSuggestion } from './jha-suggestions.ts';

async function briefFrom(name: string): Promise<SiteBrief> {
  const fixture = loadSiteIntelFixture(name);
  const now = Date.parse(fixture.recordedAt);
  const parsed = parseSiteBriefRequest(fixture.request, now);
  assert.ok(parsed.ok);
  const result = await buildSiteBrief(parsed.value, { fetch: replayFetch(fixture).fetch, now: () => now, userAgent: 'test' });
  assert.ok(result.ok);
  return result.brief;
}

const valueOf = (list: JhaSuggestion[], field: JhaSuggestion['field']) => list.find((item) => item.field === field)?.value;

function withStatus(brief: SiteBrief, status: AuthorizationStatus, surface: string[], cell: Partial<NonNullable<NonNullable<SiteBrief['sections']['laancGrid']['data']>['cell']>> | null): SiteBrief {
  const baseCell = brief.sections.laancGrid.data?.cell;
  return {
    ...brief,
    authorization: { ...brief.authorization, status },
    sections: {
      ...brief.sections,
      airspace: { ...brief.sections.airspace, data: { surfaceAreas: surface.map((airspaceClass) => ({ class: airspaceClass, type: `CLASS_${airspaceClass}`, name: `TEST ${airspaceClass}`, ident: 'TST', floorFt: 0, floorReference: 'SFC', ceilingFt: null, ceilingReference: null })), overlyingAreas: [] } },
      laancGrid: { ...brief.sections.laancGrid, data: { cell: cell && baseCell ? { ...baseCell, ...cell } : null } }
    }
  };
}

test('Class D with LAANC: class D, LAANC yes, no additional authorization only at or below the grid', async () => {
  const brief = await briefFrom('sacramento-class-d');
  const list = jhaSuggestions(brief, 'airspace');
  assert.equal(valueOf(list, 'faaAirspaceClass'), 'D', 'D outranks the Class E2 surface area');
  assert.equal(valueOf(list, 'laancRequired'), 'Yes');
  assert.equal(valueOf(list, 'additionalAuthorizationRequired'), 'No');
  assert.match(list.find((item) => item.field === 'additionalAuthorizationRequired')?.note ?? '', /at or below 400 ft AGL/);
  assert.match(valueOf(list, 'relevantAirportHeliport') ?? '', /^Sacramento Exec \(SAC\), 3\.\d nm SW; heliport .*\(3CL0\), 0\.9 nm NW$/);
  assert.equal(valueOf(list, 'knownAirspaceRestrictions'), 'None found in FAA data. TFRs and NOTAMs to be checked before flight.');
});

test('prohibited area: LAANC not applicable, additional authorization required, restriction named', async () => {
  const brief = await briefFrom('washington-p56');
  const list = jhaSuggestions(brief, 'airspace');
  assert.equal(valueOf(list, 'faaAirspaceClass'), 'B');
  assert.equal(valueOf(list, 'laancRequired'), 'Not Applicable');
  assert.equal(valueOf(list, 'additionalAuthorizationRequired'), 'Yes');
  assert.match(valueOf(list, 'knownAirspaceRestrictions') ?? '', /^P-56; Nationals Park stadium restriction during events \(2 nm SE\)\. TFRs and NOTAMs/);
});

test('each authorization outcome maps to the answers the Part 107 gates expect', async () => {
  const base = await briefFrom('sacramento-class-d');
  const cases: Array<[string, SiteBrief, string, string | undefined, string | undefined]> = [
    ['Class G', withStatus(base, 'not_required_likely', [], null), 'G', 'No', 'Not Applicable'],
    ['Class E surface area', withStatus(base, 'laanc_likely', ['E'], { ceilingFt: 200, airspaceClass: 'E' }), 'E', 'Yes', 'Yes'],
    ['0 ft grid', withStatus(base, 'laanc_further_coordination', ['C'], { ceilingFt: 0 }), 'C', 'Yes', 'Yes'],
    ['no LAANC', withStatus(base, 'authorization_required_no_laanc', ['B'], null), 'B', 'Not Applicable', 'Yes'],
    ['near the boundary', withStatus(base, 'near_boundary', [], { airspaceClass: 'D' }), 'D', 'Yes', undefined]
  ];
  for (const [label, brief, airspaceClass, laanc, additional] of cases) {
    const list = jhaSuggestions(brief, 'airspace');
    assert.equal(valueOf(list, 'faaAirspaceClass'), airspaceClass, label);
    assert.equal(valueOf(list, 'laancRequired'), laanc, label);
    assert.equal(valueOf(list, 'additionalAuthorizationRequired'), additional, label);
  }
});

test('an undetermined or unavailable airspace gives no authorization suggestions', async () => {
  const base = await briefFrom('sacramento-class-d');
  assert.equal(jhaSuggestions({ ...base, authorization: { ...base.authorization, status: 'unknown' } }, 'airspace').length, 0);
  const noAirspace: SiteBrief = { ...base, sections: { ...base.sections, airspace: { ...base.sections.airspace, status: 'unavailable', data: undefined } } };
  const list = jhaSuggestions(noAirspace, 'airspace');
  assert.equal(valueOf(list, 'faaAirspaceClass'), undefined, 'no class is guessed');
});

test('site conditions come from the forecast for the planning date and fit the JHA options', async () => {
  const brief = await briefFrom('sacramento-class-d');
  const list = jhaSuggestions(brief, 'site');
  const forecast = brief.sections.weather.data?.forecast;
  assert.equal(valueOf(list, 'windSpeed'), String(forecast?.maxWindMph));
  assert.ok(['Clear', 'Partly Cloudy', 'Overcast', 'Light Rain'].includes(valueOf(list, 'weather') ?? ''));
  assert.ok(['Excellent', 'Good', 'Fair', 'Poor'].includes(valueOf(list, 'visibility') ?? ''));
  assert.match(valueOf(list, 'weatherConditions') ?? '', /^NWS forecast for 2026-12-04: wind up to \d+ mph.*sunset 4:45 PM, civil dusk 5:14 PM; Kp up to [\d.]+\.$/);
});

test('weather mapping takes the worst hour, and skips conditions the JHA options cannot express', async () => {
  const base = await briefFrom('sacramento-class-d');
  const forecast = base.sections.weather.data!.forecast;
  const withHours = (texts: string[], visibility: number | null): SiteBrief => ({
    ...base,
    sections: { ...base.sections, weather: { ...base.sections.weather, data: { ...base.sections.weather.data!, forecast: { ...forecast, minVisibilityMi: visibility, hours: texts.map((shortForecast, index) => ({ ...forecast.hours[0], startTime: `2026-12-04T1${index}:00:00-08:00`, shortForecast })) } } } }
  });
  assert.equal(valueOf(jhaSuggestions(withHours(['Sunny', 'Mostly Sunny', 'Chance Light Rain'], 9), 'site'), 'weather'), 'Light Rain');
  assert.equal(valueOf(jhaSuggestions(withHours(['Sunny', 'Mostly Cloudy'], 9), 'site'), 'weather'), 'Overcast');
  assert.equal(valueOf(jhaSuggestions(withHours(['Sunny', 'Slight Chance Thunderstorms'], 9), 'site'), 'weather'), undefined);
  // "Partly Cloudy" must not be caught by the broader "cloudy" pattern.
  assert.equal(valueOf(jhaSuggestions(withHours(['Partly Cloudy'], 9), 'site'), 'weather'), 'Partly Cloudy');
  assert.equal(valueOf(jhaSuggestions(withHours(['Partly Sunny'], 9), 'site'), 'weather'), 'Partly Cloudy');
  assert.equal(valueOf(jhaSuggestions(withHours(['Mostly Cloudy'], 9), 'site'), 'weather'), 'Overcast');
  assert.equal(valueOf(jhaSuggestions(withHours(['Cloudy'], 9), 'site'), 'weather'), 'Overcast');
  assert.equal(valueOf(jhaSuggestions(withHours(['Partly Cloudy', 'Mostly Cloudy'], 9), 'site'), 'weather'), 'Overcast', 'the worst hour wins');
  assert.equal(valueOf(jhaSuggestions(withHours(['Sunny'], 2.9), 'site'), 'visibility'), 'Poor', 'under the 3 mile minimum');
  assert.equal(valueOf(jhaSuggestions(withHours(['Sunny'], 10), 'site'), 'visibility'), 'Excellent');
});

test('without a forecast for the planning date, the latest observation is used and labelled', async () => {
  const base = await briefFrom('sacramento-class-d');
  const data = base.sections.weather.data!;
  const beyond: SiteBrief = { ...base, sections: { ...base.sections, weather: { ...base.sections.weather, data: { ...data, forecast: { ...data.forecast, coverage: 'beyond_forecast', hours: [], maxWindMph: null, maxGustMph: null, minVisibilityMi: null, maxPrecipitationChance: null } } } } };
  const wind = jhaSuggestions(beyond, 'site').find((item) => item.field === 'windSpeed');
  assert.equal(wind?.value, String(data.observation?.windMph));
  assert.match(wind?.note ?? '', /Latest observation at KSAC; no forecast covers/);
});
