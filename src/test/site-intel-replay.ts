/**
 * File purpose: Replays recorded public-data responses for the site-intel Edge Function tests, so they never reach the network.
 * Fallback/error behavior: an unrecognized URL or a route missing from the fixture fails the request like a network error.
 * Known issues: routes are matched by source and path, not full query string; tests assert on behavior, not on query text.
 */
import { readFileSync } from 'node:fs';

export type SiteIntelFixture = {
  description: string;
  recordedAt: string;
  request: Record<string, unknown>;
  responses: Record<string, unknown>;
};

/** Maps a source URL to a stable fixture key, e.g. faa:Class_Airspace or nws:hourly. */
export function siteIntelRouteKey(url: string): string | null {
  const parsed = new URL(url);
  if (parsed.hostname === 'services6.arcgis.com') {
    const match = /\/services\/([^/]+)\/FeatureServer\//.exec(parsed.pathname);
    return match ? `faa:${match[1]}` : null;
  }
  if (parsed.hostname === 'geocoding.geo.census.gov') return 'census';
  if (parsed.hostname === 'services.swpc.noaa.gov') return 'kp';
  if (parsed.hostname === 'api.weather.gov') {
    if (parsed.pathname.startsWith('/points/')) return 'nws:points';
    if (parsed.pathname.endsWith('/forecast/hourly')) return 'nws:hourly';
    if (parsed.pathname.endsWith('/stations')) return 'nws:stations';
    if (parsed.pathname.endsWith('/observations/latest')) return 'nws:observation';
    if (/^\/gridpoints\/[^/]+\/[^/]+$/.test(parsed.pathname)) return 'nws:grid';
  }
  return null;
}

export function loadSiteIntelFixture(name: string): SiteIntelFixture {
  return JSON.parse(readFileSync(new URL(`./fixtures/site-intel/${name}.json`, import.meta.url), 'utf8')) as SiteIntelFixture;
}

type Override = (key: string, url: string) => Response | Error | undefined;

/** A fetch stand-in that serves fixture responses; `override` can fail or replace individual routes. */
export function replayFetch(fixture: SiteIntelFixture, override?: Override) {
  const requested: string[] = [];
  const fetchImpl = async (input: string): Promise<Response> => {
    const key = siteIntelRouteKey(input);
    requested.push(key ?? input);
    const replaced = key ? override?.(key, input) : undefined;
    if (replaced instanceof Error) throw replaced;
    if (replaced) return replaced;
    if (!key || !(key in fixture.responses)) throw new TypeError(`No recorded response for ${input}`);
    return new Response(JSON.stringify(fixture.responses[key]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch: fetchImpl, requested };
}
