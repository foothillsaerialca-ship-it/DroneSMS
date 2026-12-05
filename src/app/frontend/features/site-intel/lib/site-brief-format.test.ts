/**
 * File purpose: Verifies the site brief page's formatting helpers: status styles, site clock times and date defaults.
 * Fallback/error behavior: deterministic assertions; no network or DOM.
 * Known issues: Intl output is checked for content, not exact punctuation, which can vary between runtimes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorizationStyle, defaultPlanningDate, formatInZone, formatPlanningDate, localToday, NOT_AVAILABLE, siteClockTime, withUnit
} from './site-brief-format.ts';

test('authorization statuses map to labelled styles, with unknown values treated as unknown', () => {
  assert.equal(authorizationStyle('laanc_likely').label, 'LAANC likely');
  assert.match(authorizationStyle('restricted').className, /red/);
  assert.match(authorizationStyle('not_required_likely').className, /emerald/);
  assert.deepEqual(authorizationStyle('something_new'), authorizationStyle('unknown'));
});

test('site clock times keep the site time, whatever the viewer time zone', () => {
  assert.equal(siteClockTime('2026-12-04T16:45:00-08:00'), '4:45 PM');
  assert.equal(siteClockTime('2026-12-04T00:05:00-05:00'), '12:05 AM');
  assert.equal(siteClockTime('2026-12-04T12:00:00+00:00'), '12:00 PM');
  assert.equal(siteClockTime(null), NOT_AVAILABLE);
});

test('timestamps are shown in the site time zone', () => {
  const shown = formatInZone('2026-12-04T20:44:51.933Z', 'America/Los_Angeles');
  assert.match(shown, /Dec 4, 2026/);
  assert.match(shown, /12:44/);
  assert.match(shown, /PST/);
  assert.equal(formatInZone('not a date', 'UTC'), NOT_AVAILABLE);
});

test('planning dates and values with units', () => {
  assert.equal(formatPlanningDate('2026-12-04'), 'Dec 4, 2026');
  assert.equal(withUnit(14, 'mph'), '14 mph');
  assert.equal(withUnit(null, 'mph'), NOT_AVAILABLE);
  assert.equal(localToday(new Date(2026, 11, 4, 23, 30)), '2026-12-04');
});

test('the job planned date is the default only when the function will accept it', () => {
  assert.equal(defaultPlanningDate('2026-12-10', '2026-12-04'), '2026-12-10');
  assert.equal(defaultPlanningDate('2026-12-01', '2026-12-04'), '2026-12-01');
  assert.equal(defaultPlanningDate('2026-11-01', '2026-12-04'), '', 'more than a week ago');
  assert.equal(defaultPlanningDate('2028-01-01', '2026-12-04'), '', 'more than a year ahead');
  assert.equal(defaultPlanningDate(null, '2026-12-04'), '');
  assert.equal(defaultPlanningDate('12/10/2026', '2026-12-04'), '');
});
