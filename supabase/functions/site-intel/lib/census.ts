/**
 * File purpose: Converts a US street address to coordinates with the US Census Bureau geocoder.
 * Fallback/error behavior: returns null when no address matches; network and service errors throw SourceError.
 * Known issues: US street addresses only; rural routes, new construction and landmarks may not match.
 */
import { asArray, asNumber, asRecord, asString, fetchJson } from './http.ts';
import type { FetchLike, SourceInfo } from './types.ts';

export const CENSUS_SOURCE: SourceInfo = { name: 'US Census Bureau Geocoder', url: 'https://geocoding.geo.census.gov/' };

export function normalizeGeocode(body: unknown) {
  const match = asRecord(asArray(asRecord(asRecord(body).result).addressMatches)[0]);
  const coordinates = asRecord(match.coordinates);
  const longitude = asNumber(coordinates.x);
  const latitude = asNumber(coordinates.y);
  if (latitude === null || longitude === null) return null;
  return { latitude, longitude, matchedAddress: asString(match.matchedAddress) };
}

export async function geocodeAddress(fetchImpl: FetchLike, address: string) {
  const params = new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' });
  return normalizeGeocode(await fetchJson(fetchImpl, `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${params}`));
}
