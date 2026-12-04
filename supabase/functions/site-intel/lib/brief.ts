/**
 * File purpose: Builds a site brief by querying every source in parallel and assembling the versioned response.
 * Fallback/error behavior: each source fails on its own and is reported as unavailable; only a failed address lookup stops the brief.
 * Known issues: nothing is cached or saved here; storage is a later step.
 */
import { buildWarnings, MANUAL_CHECKS, summarizeAuthorization } from './assess.ts';
import { geocodeAddress } from './census.ts';
import { FAA_SOURCES, fetchAirports, fetchAirspace, fetchLaancGrid, fetchObstacles, fetchRestrictions } from './faa.ts';
import { errorMessage, SourceError } from './http.ts';
import { fetchKp, KP_SOURCE, normalizeKp } from './kp.ts';
import { fetchNwsPoint, fetchWeather, NWS_SOURCE } from './nws.ts';
import { dateInTimeZone, localDayBoundsUtc, sunTimes } from './solar.ts';
import type { FetchLike, ResolvedLocation, Section, SiteBrief, SiteBriefRequest, SourceInfo } from './types.ts';

export const DISCLAIMER = 'Planning aid only. This brief is compiled from public FAA, NWS, NOAA and US Census data, which can be incomplete, delayed or wrong. '
  + 'It is not an FAA authorization or determination and does not include TFRs or NOTAMs. The remote pilot in command must verify airspace, '
  + 'restrictions, authorizations and conditions through official sources before flight.';

const SUN_SOURCE: SourceInfo = { name: 'Calculated (sunrise equation)', url: 'https://gml.noaa.gov/grad/solcalc/' };

export type BriefDependencies = {
  fetch: FetchLike;
  now: () => number;
  /** Sent to the National Weather Service, which asks API users to identify their application. */
  userAgent: string;
  onSourceError?: (source: string, message: string) => void;
};

export type BriefResult = { ok: true; brief: SiteBrief } | { ok: false; status: number; error: string };

export async function buildSiteBrief(request: SiteBriefRequest, deps: BriefDependencies): Promise<BriefResult> {
  const fetchImpl = deps.fetch;
  const isoNow = () => new Date(deps.now()).toISOString();

  async function section<T>(key: string, source: SourceInfo, load: () => Promise<T>): Promise<Section<T>> {
    try {
      const data = await load();
      return { status: 'ok', source, fetchedAt: isoNow(), data };
    } catch (error) {
      const message = errorMessage(error);
      deps.onSourceError?.(key, message);
      return { status: 'unavailable', source, fetchedAt: isoNow(), error: message };
    }
  }

  let location: ResolvedLocation;
  if (request.latitude !== undefined && request.longitude !== undefined) {
    location = { latitude: request.latitude, longitude: request.longitude, source: 'coordinates', matchedAddress: null };
  } else {
    try {
      const match = await geocodeAddress(fetchImpl, request.address ?? '');
      if (!match) return { ok: false, status: 422, error: 'No match was found for that address. Check the spelling, try a nearby street address, or enter coordinates.' };
      location = { ...match, source: 'address' };
    } catch (error) {
      deps.onSourceError?.('geocoder', errorMessage(error));
      return { ok: false, status: error instanceof SourceError ? 502 : 500, error: 'The address lookup is unavailable right now. Enter coordinates instead.' };
    }
  }

  const { latitude, longitude } = location;
  const nwsHeaders = { 'User-Agent': deps.userAgent };

  const airspace = section('airspace', FAA_SOURCES.airspace, () => fetchAirspace(fetchImpl, latitude, longitude));
  const laancGrid = section('laancGrid', FAA_SOURCES.laancGrid, () => fetchLaancGrid(fetchImpl, latitude, longitude));
  const restrictions = section('restrictions', FAA_SOURCES.restrictions, () => fetchRestrictions(fetchImpl, latitude, longitude));
  const airports = section('airports', FAA_SOURCES.airports, () => fetchAirports(fetchImpl, latitude, longitude));
  const obstacles = section('obstacles', FAA_SOURCES.obstacles, () => fetchObstacles(fetchImpl, latitude, longitude, request.obstacleRadiusNm));
  const kpBody = section('kp', KP_SOURCE, () => fetchKp(fetchImpl));
  const pointSection = await section('weather', NWS_SOURCE, async () => {
    const point = await fetchNwsPoint(fetchImpl, latitude, longitude, nwsHeaders);
    if (!point) throw new SourceError('No forecast is available for this location.');
    return point;
  });

  // The NWS point gives the site's time zone, which defines the planning day for weather, sun times and Kp.
  const timeZone = pointSection.data?.timeZone ?? 'UTC';
  const planningDate = request.date ?? dateInTimeZone(deps.now(), timeZone);
  const day = localDayBoundsUtc(planningDate, timeZone);

  const point = pointSection.data;
  const weather: Promise<SiteBrief['sections']['weather']> = point
    ? section('weather', NWS_SOURCE, () => fetchWeather(fetchImpl, point, latitude, longitude, day.start, day.end, deps.now(), nwsHeaders))
    : Promise.resolve({ ...pointSection, data: undefined });
  const sun = section('sun', SUN_SOURCE, async () => sunTimes(planningDate, latitude, longitude, timeZone));

  const [airspaceResult, gridResult, restrictionsResult, airportsResult, obstaclesResult, kpResult, weatherResult, sunResult] =
    await Promise.all([airspace, laancGrid, restrictions, airports, obstacles, kpBody, weather, sun]);

  const kp: SiteBrief['sections']['kp'] = kpResult.status === 'ok'
    ? { ...kpResult, data: normalizeKp(kpResult.data, deps.now(), day.start, day.end) }
    : { ...kpResult, data: undefined };

  const sections: SiteBrief['sections'] = {
    airspace: airspaceResult, laancGrid: gridResult, restrictions: restrictionsResult, airports: airportsResult,
    obstacles: obstaclesResult, weather: weatherResult, sun: sunResult, kp
  };

  return {
    ok: true,
    brief: {
      version: 1,
      generatedAt: isoNow(),
      location,
      planningDate,
      timeZone,
      authorization: summarizeAuthorization(sections),
      warnings: buildWarnings(sections),
      manualChecks: MANUAL_CHECKS,
      sections,
      disclaimer: DISCLAIMER
    }
  };
}

