/**
 * File purpose: Re-records the public-data responses that the site-intel tests replay.
 * Usage: node --experimental-strip-types scripts/record-site-intel-fixtures.ts
 *   (behind a proxy, also set NODE_USE_ENV_PROXY=1). Review the diff and re-run `npm test` before committing.
 * Fallback/error behavior: stops with a non-zero exit if any source fails, so a partial fixture is never written.
 * Known issues: weather and Kp change constantly; tests assert on structure and rules, not on today's values.
 */
import { writeFileSync } from 'node:fs';
import { buildSiteBrief } from '../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../supabase/functions/site-intel/lib/request.ts';
import { siteIntelRouteKey } from '../src/test/site-intel-replay.ts';

const SITES = [
  { name: 'sacramento-class-d', description: 'Inside Sacramento Executive (SAC) Class D with a 400 ft LAANC grid.', request: { latitude: 38.545, longitude: -121.44 } },
  { name: 'washington-p56', description: 'White House address: Class B surface area, prohibited area P-56, no LAANC grid.', request: { address: '1600 Pennsylvania Ave NW, Washington, DC 20500' } }
];

/** Keeps the fixture small: the grid endpoint is trimmed to the series the brief reads, the hourly forecast to two days. */
function trim(key: string, body: unknown) {
  const record = body as { properties?: Record<string, unknown> };
  if (key === 'nws:grid' && record.properties) {
    const { updateTime, windGust, visibility } = record.properties;
    return { properties: { updateTime, windGust, visibility } };
  }
  if (key === 'nws:hourly' && record.properties && Array.isArray(record.properties.periods)) {
    return { properties: { ...record.properties, periods: record.properties.periods.slice(0, 48) } };
  }
  return body;
}

for (const site of SITES) {
  const responses: Record<string, unknown> = {};
  const recordedAt = Date.now();
  const parsed = parseSiteBriefRequest(site.request, recordedAt);
  if (!parsed.ok) throw new Error(parsed.error);
  const result = await buildSiteBrief(parsed.value, {
    now: () => recordedAt,
    userAgent: 'DroneSMS-SiteIntel/fixture-recorder',
    onSourceError: (source, message) => { throw new Error(`${site.name}: ${source} failed: ${message}`); },
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      const key = siteIntelRouteKey(input);
      if (!key) throw new Error(`Unrecognized source URL: ${input}`);
      const body = trim(key, await response.clone().json());
      // Several FAA layers are queried once each; a repeated key would mean two different responses share a slot.
      if (key in responses && JSON.stringify(responses[key]) !== JSON.stringify(body)) throw new Error(`Route ${key} returned different responses`);
      responses[key] = body;
      return response;
    }
  });
  if (!result.ok) throw new Error(`${site.name}: ${result.error}`);
  const fixture = { description: site.description, recordedAt: new Date(recordedAt).toISOString(), request: site.request, responses };
  writeFileSync(new URL(`../src/test/fixtures/site-intel/${site.name}.json`, import.meta.url), `${JSON.stringify(fixture, null, 1)}\n`);
  console.log(`Recorded ${site.name}: ${Object.keys(responses).length} routes`);
}
