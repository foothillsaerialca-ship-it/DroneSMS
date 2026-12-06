/**
 * File purpose: Verifies when a saved site brief needs refreshing and what a refresh requests.
 * Fallback/error behavior: deterministic; the brief is built from recorded public-data responses.
 * Known issues: none.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSiteBrief } from '../../../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../../../supabase/functions/site-intel/lib/request.ts';
import { requestKey } from '../../../../../../supabase/functions/site-intel/lib/snapshots.ts';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../../../test/site-intel-replay.ts';
import { addressFromRequestKey, briefFreshness, recordFromBrief, refreshRequest, STALE_AFTER_HOURS, type BriefRecord } from './brief-freshness.ts';

const HOUR = 3600000;
const SAVED_AT = '2026-12-04T20:00:00.000Z';
const ADDRESS = '650 Capitol Mall, Sacramento, CA 95814';
let brief: SiteBrief;

test.before(async () => {
  const fixture = loadSiteIntelFixture('sacramento-class-d');
  const now = Date.parse(fixture.recordedAt);
  const parsed = parseSiteBriefRequest(fixture.request, now);
  assert.ok(parsed.ok);
  const result = await buildSiteBrief(parsed.value, { fetch: replayFetch(fixture).fetch, now: () => now, userAgent: 'test' });
  assert.ok(result.ok);
  brief = result.brief;
});

const record = (overrides: Partial<BriefRecord> = {}): BriefRecord => ({ ...recordFromBrief(brief, SAVED_AT, ADDRESS), ...overrides });
const job = { planned_date: '2026-12-04', site_address: ADDRESS };
const at = (hours: number) => Date.parse(SAVED_AT) + hours * HOUR;

test('the limit starts at 24 hours', () => {
  assert.equal(STALE_AFTER_HOURS, 24);
});

test('a brief for the same date and site, under 24 hours old, is fresh', () => {
  assert.deepEqual(briefFreshness(record(), job, at(23.9)), { stale: false, reasons: [] });
});

test('a brief older than 24 hours needs refreshing', () => {
  const result = briefFreshness(record(), job, at(30));
  assert.equal(result.stale, true);
  assert.deepEqual(result.reasons, ['It was run 30 hours ago; briefs older than 24 hours should be refreshed.']);
  assert.match(briefFreshness(record(), job, at(75)).reasons[0], /^It was run 3 days ago/);
});

test('a rescheduled job or a changed site address flags the brief at any age', () => {
  const rescheduled = briefFreshness(record(), { ...job, planned_date: '2026-12-05' }, at(1));
  assert.deepEqual(rescheduled.reasons, ['It is for Dec 4, 2026, but the job is now planned for Dec 5, 2026.']);
  const moved = briefFreshness(record(), { ...job, site_address: '1 Main St, Fresno, CA' }, at(1));
  assert.deepEqual(moved.reasons, ['The job site address has changed since it was run.']);
});

test('address comparison ignores case and spacing, and rules that cannot be checked do not flag', () => {
  assert.equal(briefFreshness(record(), { ...job, site_address: '  650 CAPITOL   mall, sacramento, ca 95814 ' }, at(1)).stale, false);
  assert.equal(briefFreshness(record({ requestedAddress: null }), { ...job, site_address: 'Somewhere else 123' }, at(1)).stale, false, 'brief run from coordinates');
  assert.equal(briefFreshness(record(), { planned_date: null, site_address: null }, at(1)).stale, false, 'job has no date or address');
});

test('the requested address is read back from the saved request key', () => {
  const parsed = parseSiteBriefRequest({ address: ADDRESS }, Date.parse(SAVED_AT));
  assert.ok(parsed.ok);
  assert.equal(addressFromRequestKey(requestKey(parsed.value)), ADDRESS.toLowerCase());
  const coords = parseSiteBriefRequest({ latitude: 38.5, longitude: -121.4 }, Date.parse(SAVED_AT));
  assert.ok(coords.ok);
  assert.equal(addressFromRequestKey(requestKey(coords.value)), null);
  assert.equal(addressFromRequestKey(null), null);
});

test('a refresh uses the job\'s current address and date and the brief\'s radius', () => {
  assert.deepEqual(refreshRequest(record(), { planned_date: '2026-12-06', site_address: '1 Main St, Fresno, CA' }, '2026-12-05'), {
    address: '1 Main St, Fresno, CA', date: '2026-12-06', obstacleRadiusNm: 1
  });
  assert.deepEqual(refreshRequest(record(), { planned_date: null, site_address: null }, '2026-12-05'), {
    latitude: brief.location.latitude, longitude: brief.location.longitude, date: undefined, obstacleRadiusNm: 1
  }, 'no job address: the brief\'s own coordinates');
  const unavailable = { ...brief, sections: { ...brief.sections, obstacles: { ...brief.sections.obstacles, data: undefined } } };
  assert.equal(recordFromBrief(unavailable, SAVED_AT, ADDRESS, 3).obstacleRadiusNm, 3, 'the saved radius when obstacle data was unavailable');
  assert.equal(recordFromBrief(unavailable, SAVED_AT, ADDRESS).obstacleRadiusNm, 1, 'no saved radius: the default');
  assert.equal(refreshRequest(record(), { planned_date: '2026-10-01', site_address: ADDRESS }, '2026-12-05').date, undefined, 'a long-past job date falls back to today');
});
