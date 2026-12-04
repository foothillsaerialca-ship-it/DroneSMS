/**
 * File purpose: Calculates civil dawn, sunrise, solar noon, sunset and civil dusk without an external service.
 * Fallback/error behavior: returns null for an event that does not occur (polar day or night); invalid time zones fall back to UTC formatting.
 * Known issues: sunrise-equation accuracy, checked against the astral library: about one minute at mid latitudes and up to
 * two minutes in Alaska; terrain and site elevation are ignored.
 */
import type { SunTimes } from './types.ts';

const J2000 = 2451545;
const MS_PER_DAY = 86400000;
const UNIX_EPOCH_JD = 2440587.5;
const toRadians = (degrees: number) => degrees * Math.PI / 180;
const toDegrees = (radians: number) => radians * 180 / Math.PI;

/** Sun altitude of the upper limb at sunrise/sunset (refraction and solar radius) and the civil twilight limit. */
const SUNRISE_ALTITUDE = -0.833;
const CIVIL_TWILIGHT_ALTITUDE = -6;

function julianToMs(julianDay: number) {
  return Math.round((julianDay - UNIX_EPOCH_JD) * MS_PER_DAY);
}

/**
 * Returns UTC epoch milliseconds for the solar events on a local calendar date.
 * Longitude is east-positive. The local date is the date at the site, so solar noon falls on it.
 */
export function solarEventsUtc(date: string, latitude: number, longitude: number) {
  const dayNumber = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse('2000-01-01T12:00:00Z')) / MS_PER_DAY);
  const meanSolarNoon = dayNumber - longitude / 360;
  const phi = toRadians(latitude);

  /** Solar transit and declination for a moment expressed in days from J2000. */
  function sunPosition(daysFromJ2000: number) {
    const meanAnomaly = (357.5291 + 0.98560028 * daysFromJ2000) % 360;
    const m = toRadians(meanAnomaly);
    const center = 1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m);
    const eclipticLongitude = toRadians((meanAnomaly + center + 180 + 102.9372) % 360);
    return {
      equationOfTime: 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * eclipticLongitude),
      declination: Math.asin(Math.sin(eclipticLongitude) * Math.sin(toRadians(23.4397)))
    };
  }

  function hourAngleDays(altitude: number, declination: number) {
    const cosHourAngle = (Math.sin(toRadians(altitude)) - Math.sin(phi) * Math.sin(declination)) / (Math.cos(phi) * Math.cos(declination));
    if (cosHourAngle < -1 || cosHourAngle > 1) return null;
    return toDegrees(Math.acos(cosHourAngle)) / 360;
  }

  const noon = sunPosition(meanSolarNoon);
  const transitDays = meanSolarNoon + noon.equationOfTime;

  /** First estimate uses the noon declination; one refinement uses the declination at the estimated event time. */
  function event(altitude: number, direction: -1 | 1): number | null {
    const firstEstimate = hourAngleDays(altitude, noon.declination);
    if (firstEstimate === null) return null;
    const refined = hourAngleDays(altitude, sunPosition(transitDays + direction * firstEstimate).declination);
    if (refined === null) return null;
    return julianToMs(J2000 + transitDays + direction * refined);
  }

  return {
    civilDawn: event(CIVIL_TWILIGHT_ALTITUDE, -1),
    sunrise: event(SUNRISE_ALTITUDE, -1),
    solarNoon: julianToMs(J2000 + transitDays),
    sunset: event(SUNRISE_ALTITUDE, 1),
    civilDusk: event(CIVIL_TWILIGHT_ALTITUDE, 1)
  };
}

/** Formats epoch milliseconds as an ISO 8601 local time with offset, e.g. 2026-12-04T16:47:00-08:00. */
export function toLocalIso(epochMs: number, timeZone: string) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset'
    }).formatToParts(new Date(epochMs)).map((part) => [part.type, part.value]));
    const offset = parts.timeZoneName === 'GMT' ? '+00:00' : String(parts.timeZoneName).replace('GMT', '');
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
  } catch {
    return new Date(epochMs).toISOString().replace('.000Z', '+00:00');
  }
}

/** Today's calendar date (YYYY-MM-DD) in a time zone, falling back to UTC for an unknown zone. */
export function dateInTimeZone(epochMs: number, timeZone: string) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString().slice(0, 10);
  }
}

/** UTC epoch milliseconds of local midnight starting a calendar date, using the offset in effect at that midnight. */
function localMidnightUtc(date: string, timeZone: string) {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  let instant = utcMidnight;
  // Two passes settle the offset: the first uses the offset at UTC midnight, the second the offset at local midnight.
  for (let pass = 0; pass < 2; pass += 1) {
    instant = Date.parse(`${date}T00:00:00${toLocalIso(instant, timeZone).slice(19)}`);
  }
  return Number.isFinite(instant) ? instant : utcMidnight;
}

/**
 * UTC epoch-millisecond bounds of a local calendar day. Each midnight gets its own offset, so a daylight-saving
 * change day is 23 or 25 hours long.
 */
export function localDayBoundsUtc(date: string, timeZone: string) {
  const nextDate = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return { start: localMidnightUtc(date, timeZone), end: localMidnightUtc(nextDate, timeZone) };
}

export function sunTimes(date: string, latitude: number, longitude: number, timeZone: string): SunTimes {
  const events = solarEventsUtc(date, latitude, longitude);
  const local = (value: number | null) => value === null ? null : toLocalIso(Math.round(value / 60000) * 60000, timeZone);
  return {
    date,
    timeZone,
    civilDawn: local(events.civilDawn),
    sunrise: local(events.sunrise),
    solarNoon: local(events.solarNoon),
    sunset: local(events.sunset),
    civilDusk: local(events.civilDusk)
  };
}
