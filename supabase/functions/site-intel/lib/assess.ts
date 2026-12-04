/**
 * File purpose: Turns site brief sections into an authorization summary, factual warnings and the manual checks the brief cannot cover.
 * Fallback/error behavior: unavailable sections produce an "unknown" summary or a caution, never an assumption that the site is clear.
 * Known issues: wording is deliberately "likely"; DroneSMS never states that a flight is authorized.
 */
import type { AuthorizationSummary, SiteBrief, Warning } from './types.ts';

type Sections = SiteBrief['sections'];

/** Part 107.51 minimum flight visibility, in statute miles. */
const PART_107_MIN_VISIBILITY_MI = 3;
const CAUTION_WIND_MPH = 20;
const CAUTION_GUST_MPH = 25;
const CAUTION_PRECIPITATION_PERCENT = 50;
const CAUTION_KP = 5;
const CAUTION_OBSTACLE_AGL_FT = 200;

export const MANUAL_CHECKS = [
  'Check TFRs and NOTAMs (tfr.faa.gov and FAA NOTAM Search). This brief does not include them.',
  'Where authorization is required, request it through LAANC or FAA DroneZone and receive approval before flight. This brief is not an authorization.',
  'Walk the site for obstacles that are not in the FAA obstacle file, including trees, poles, wires and power lines.',
  'Confirm conditions on site before launch and compare them with the aircraft manufacturer\'s limits.',
  'Identify the nearest emergency facility and record it in the JHA.'
];

function describeClasses(sections: Sections) {
  const surface = sections.airspace.data?.surfaceAreas ?? [];
  const labels = [...new Set(surface.map((area) => `Class ${area.class}${area.ident ? ` (${area.ident})` : ''}`))];
  if (labels.length) return labels.join(', ');
  const gridClass = sections.laancGrid.data?.cell?.airspaceClass;
  return gridClass ? `Class ${gridClass}` : 'Controlled airspace';
}

export function summarizeAuthorization(sections: Sections): AuthorizationSummary {
  const areas = sections.restrictions.data?.areas ?? [];
  const prohibited = areas.find((area) => area.kind === 'prohibited');
  if (prohibited) {
    return { status: 'restricted', headline: `Inside prohibited area ${prohibited.name}`, detail: 'UAS flight is not permitted here without specific approval from the controlling agency. LAANC does not apply.' };
  }
  const restricted = areas.find((area) => area.kind === 'restricted');
  if (restricted) {
    return { status: 'restricted', headline: `Inside restricted area ${restricted.name}`, detail: `Check the times of use and coordinate with the controlling agency before planning flight. LAANC does not apply.${restricted.detail ? ` ${restricted.detail}.` : ''}` };
  }

  const surface = sections.airspace.data?.surfaceAreas ?? [];
  const cell = sections.laancGrid.data?.cell ?? null;
  const controlled = surface.length > 0 || cell !== null;

  if (!controlled) {
    if (sections.airspace.status !== 'ok') {
      return { status: 'unknown', headline: 'Airspace could not be checked', detail: 'The FAA airspace data was unavailable. Check the airspace on the FAA UAS Facility Map or a LAANC app before planning.' };
    }
    return { status: 'not_required_likely', headline: 'No controlled airspace found at the surface', detail: 'ATC authorization is likely not required for Part 107 operations at or below 400 ft AGL. TFRs and NOTAMs still apply and are not checked here.' };
  }

  const classes = describeClasses(sections);
  // UAS Facility Map cells are fixed squares that can overlap an airspace edge. A cell with no surface area at the exact
  // point means the site is at the boundary, so flag it rather than guess either way.
  if (cell && surface.length === 0 && sections.airspace.status === 'ok') {
    return {
      status: 'near_boundary',
      headline: `Near the edge of ${classes}${cell.airportId ? ` (${cell.airportId})` : ''}`,
      detail: `This point is just outside the controlled airspace at the surface, but its UAS Facility Map grid square (${cell.ceilingFt} ft AGL${cell.laancEnabled ? ', LAANC-enabled' : ''}) overlaps it. Check the exact boundary on a sectional chart or LAANC app. If any part of the operation enters the controlled airspace, authorization is required.`
    };
  }
  if (sections.laancGrid.status !== 'ok') {
    return { status: 'unknown', headline: `${classes} at the surface`, detail: 'Authorization is required. The LAANC grid could not be checked; look up this location on the FAA UAS Facility Map.' };
  }
  if (cell && cell.laancEnabled && cell.ceilingFt > 0) {
    return {
      status: 'laanc_likely',
      headline: `${classes}: LAANC likely available up to ${cell.ceilingFt} ft AGL`,
      detail: `Authorization is required before flight. The UAS Facility Map grid for ${cell.airportName ?? cell.airportId ?? 'the nearby airport'} shows ${cell.ceilingFt} ft AGL; above that, a further-coordination or DroneZone request is needed.`
    };
  }
  if (cell && cell.laancEnabled && cell.part107FurtherCoordination) {
    return {
      status: 'laanc_further_coordination',
      headline: `${classes}: grid ceiling is 0 ft`,
      detail: 'Only a LAANC further-coordination request is possible here. It is reviewed by the FAA, takes time and is not automatic.'
    };
  }
  return {
    status: 'authorization_required_no_laanc',
    headline: `${classes}: no LAANC available at this point`,
    detail: cell ? 'The UAS Facility Map grid here is not LAANC-enabled. Request airspace authorization through FAA DroneZone well ahead of the flight.' : 'No UAS Facility Map grid covers this point. Request airspace authorization through FAA DroneZone well ahead of the flight.'
  };
}

const SECTION_LABELS: Record<keyof Sections, string> = {
  airspace: 'Airspace class', laancGrid: 'LAANC grid', restrictions: 'Airspace restrictions', airports: 'Nearby airports', obstacles: 'Obstacles', weather: 'Weather', sun: 'Sunrise and sunset', kp: 'Kp index'
};

export function buildWarnings(sections: Sections): Warning[] {
  const warnings: Warning[] = [];
  const add = (severity: Warning['severity'], section: string, message: string) => warnings.push({ severity, section, message });

  for (const [key, section] of Object.entries(sections) as Array<[keyof Sections, Sections[keyof Sections]]>) {
    if (section.status !== 'ok') add('caution', key, `${SECTION_LABELS[key]} could not be checked (${section.error ?? 'source unavailable'}). Check it manually.`);
  }

  for (const area of sections.restrictions.data?.areas ?? []) {
    if (area.kind === 'national_security') add('warning', 'restrictions', `Inside national security UAS flight restriction: ${area.name}. Flight is prohibited while it is active; check NOTAMs.`);
    else if (area.kind === 'national_defense') add('warning', 'restrictions', `Inside national defense airspace: ${area.name}. Check NOTAMs before planning flight.`);
    else if (area.kind === 'special_use') add('caution', 'restrictions', `Inside special use airspace ${area.name}${area.detail ? ` (${area.detail})` : ''}. Expect military or other non-standard activity.`);
  }
  for (const stadium of sections.restrictions.data?.stadiumsWithin3Nm ?? []) {
    add('caution', 'restrictions', `${stadium.name} is ${stadium.distanceNm} nm ${stadium.bearing}. A flight restriction (3 nm, below 3,000 ft AGL) applies from one hour before to one hour after qualifying events.`);
  }

  for (const airport of sections.airports.data?.airports ?? []) {
    if (airport.type === 'Heliport' && airport.distanceNm <= 1) add('caution', 'airports', `Heliport ${airport.name} (${airport.ident}) is ${airport.distanceNm} nm ${airport.bearing}. Expect low-altitude helicopter traffic.`);
    else if (airport.type === 'Airport' && airport.distanceNm <= 2) add('caution', 'airports', `${airport.name} (${airport.ident}) is ${airport.distanceNm} nm ${airport.bearing}. Expect manned traffic in the pattern.`);
  }

  const obstacles = sections.obstacles.data;
  if (obstacles?.tallest && obstacles.tallest.aglFt >= CAUTION_OBSTACLE_AGL_FT) {
    const tallest = obstacles.tallest;
    add('caution', 'obstacles', `Tallest charted obstacle within ${obstacles.searchRadiusNm} nm: ${tallest.type.toLowerCase()} ${tallest.aglFt} ft AGL, ${tallest.distanceNm} nm ${tallest.bearing}${tallest.verified ? '' : ' (unverified)'}.`);
  }
  if (obstacles?.truncated) add('caution', 'obstacles', 'The FAA returned its maximum number of obstacles for this radius, so the list may be incomplete. Use a smaller radius.');

  const forecast = sections.weather.data?.forecast;
  if (sections.weather.status === 'ok' && forecast?.coverage === 'beyond_forecast') {
    add('caution', 'weather', 'No NWS hourly forecast covers the planning date yet. Refresh the brief within seven days of the flight.');
  }
  if (sections.weather.status === 'ok' && forecast?.coverage === 'past_date') {
    add('caution', 'weather', 'The planning date has passed, so no forecast is shown. Use the latest observation or refresh the brief for a current date.');
  }
  if (forecast?.minVisibilityMi !== null && forecast?.minVisibilityMi !== undefined && forecast.minVisibilityMi < PART_107_MIN_VISIBILITY_MI) {
    add('warning', 'weather', `Forecast visibility drops to ${forecast.minVisibilityMi} mi, below the 3 statute mile Part 107 minimum.`);
  }
  if ((forecast?.maxWindMph ?? 0) >= CAUTION_WIND_MPH || (forecast?.maxGustMph ?? 0) >= CAUTION_GUST_MPH) {
    add('caution', 'weather', `Forecast wind up to ${forecast?.maxWindMph ?? '?'} mph${forecast?.maxGustMph ? `, gusts to ${forecast.maxGustMph} mph` : ''}. Compare with the aircraft's limits.`);
  }
  if ((forecast?.maxPrecipitationChance ?? 0) >= CAUTION_PRECIPITATION_PERCENT) {
    add('caution', 'weather', `Forecast chance of precipitation up to ${forecast?.maxPrecipitationChance}%.`);
  }
  const observation = sections.weather.data?.observation;
  if (observation?.visibilityMi !== null && observation?.visibilityMi !== undefined && observation.visibilityMi < PART_107_MIN_VISIBILITY_MI) {
    add('warning', 'weather', `Latest observation at ${observation.station} reports ${observation.visibilityMi} mi visibility, below the 3 statute mile Part 107 minimum.`);
  }

  const kp = sections.kp.data;
  const kpValue = kp?.planningDateMax ?? kp?.next72hMax ?? kp?.current?.kp ?? null;
  if (kpValue !== null && kpValue >= CAUTION_KP) {
    add('caution', 'kp', `Kp index up to ${kpValue} (geomagnetic storm level). GNSS positioning and compass readings may be degraded.`);
  }

  return warnings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warning' ? -1 : 1));
}
