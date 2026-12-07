/**
 * File purpose: Verifies the extra job-packet rows built from the site brief a JHA accepted.
 * Fallback/error behavior: deterministic; the brief is built from recorded public-data responses.
 * Known issues: none.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSiteBrief } from '../../../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../../../supabase/functions/site-intel/lib/request.ts';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../../../test/site-intel-replay.ts';
import { packetBriefRows } from './packet-brief-rows.ts';

let brief: SiteBrief;
const SAVED_AT = '2026-12-04T20:44:00.000Z';

test.before(async () => {
  const fixture = loadSiteIntelFixture('sacramento-class-d');
  const now = Date.parse(fixture.recordedAt);
  const parsed = parseSiteBriefRequest(fixture.request, now);
  assert.ok(parsed.ok);
  const result = await buildSiteBrief(parsed.value, { fetch: replayFetch(fixture).fetch, now: () => now, userAgent: 'test' });
  assert.ok(result.ok);
  brief = result.brief;
});

const value = (rows: Array<[string, string]>, label: string) => rows.find(([name]) => name === label)?.[1];

test('the source line names when and for which day the brief was run, and what it is not', () => {
  const { source } = packetBriefRows(brief, SAVED_AT);
  assert.match(source, /^Values pre-filled from the site brief run Dec 4, 2026, 12:44 PM PST for Dec 4, 2026/);
  assert.match(source, /not an FAA authorization, and does not include TFRs or NOTAMs\.$/);
});

test('airspace rows add the summary, restriction areas and charted obstacles', () => {
  const { airspace } = packetBriefRows(brief, SAVED_AT);
  assert.deepEqual(airspace.map(([label]) => label), ['Site Brief Summary', 'Restriction Areas (FAA data)', 'Charted Obstacles']);
  assert.equal(value(airspace, 'Site Brief Summary'), `LAANC likely: ${brief.authorization.headline}`);
  assert.equal(value(airspace, 'Restriction Areas (FAA data)'), 'None found at the site');
  const obstacles = brief.sections.obstacles.data!;
  assert.match(value(airspace, 'Charted Obstacles')!, new RegExp(`^${obstacles.totalFound} within ${obstacles.searchRadiusNm} nm; tallest: .* ${obstacles.tallest!.aglFt} ft AGL`));
});

test('condition rows add sun times and the Kp index for the planning date', () => {
  const { conditions } = packetBriefRows(brief, SAVED_AT);
  assert.match(value(conditions, 'Sunrise / Sunset')!, /^Dec 4, 2026: civil dawn \d+:\d\d AM, sunrise \d+:\d\d AM, sunset \d+:\d\d PM, civil dusk \d+:\d\d PM \(site time\)$/);
  assert.match(value(conditions, 'Kp Index')!, /^Up to \d+(\.\d+)? \(/);
});

test('a source that was unavailable is shown as unavailable, never as clear', () => {
  const broken = structuredClone(brief);
  broken.sections.obstacles = { ...broken.sections.obstacles, status: 'unavailable', data: undefined, error: 'The source did not respond in time.' };
  broken.sections.restrictions = { ...broken.sections.restrictions, status: 'unavailable', data: undefined, error: 'The source returned HTTP 503.' };
  const rows = packetBriefRows(broken, SAVED_AT);
  assert.equal(value(rows.airspace, 'Charted Obstacles'), 'Not available when the brief was run (The source did not respond in time). Check it manually.');
  assert.equal(value(rows.airspace, 'Restriction Areas (FAA data)'), 'Not available when the brief was run (The source returned HTTP 503). Check it manually.');
});

test('stadiums within 3 nm get their own row with the event restriction', () => {
  const withStadium = structuredClone(brief);
  withStadium.sections.restrictions.data!.stadiumsWithin3Nm = [{ name: 'Golden 1 Center', city: 'Sacramento', state: 'CA', distanceNm: 1.2, bearing: 'N' }];
  assert.equal(value(packetBriefRows(withStadium, SAVED_AT).airspace, 'Stadiums Within 3 nm'), 'Golden 1 Center, 1.2 nm N. Restricted from one hour before to one hour after qualifying events.');
});
