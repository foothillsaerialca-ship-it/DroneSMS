/**
 * File purpose: Distance, bearing and unit helpers for the site brief.
 * Fallback/error behavior: pure math; callers validate coordinates before use.
 * Known issues: great-circle distances on a spherical Earth; accurate to well under 1% at site-brief ranges.
 */
const EARTH_RADIUS_NM = 3440.065;
const toRadians = (degrees: number) => degrees * Math.PI / 180;

export function distanceNm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial true bearing from point 1 to point 2, 0-360 degrees. */
export function bearingDegrees(lat1: number, lon1: number, lat2: number, lon2: number) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const dLon = toRadians(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

const COMPASS_POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function compassPoint(degrees: number) {
  return COMPASS_POINTS[Math.round(((degrees % 360) + 360) % 360 / 22.5) % 16];
}

export const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
/** Rounds down, so a value just under a limit (2.98 mi against a 3 mi minimum) is never shown as meeting it. */
export const roundDown = (value: number, digits = 1) => Math.floor(value * 10 ** digits + 1e-9) / 10 ** digits;
export const kmhToMph = (kmh: number) => kmh * 0.621371;
export const metersToStatuteMiles = (meters: number) => meters / 1609.344;
export const metersToFeet = (meters: number) => meters * 3.28084;
export const celsiusToFahrenheit = (celsius: number) => celsius * 9 / 5 + 32;
