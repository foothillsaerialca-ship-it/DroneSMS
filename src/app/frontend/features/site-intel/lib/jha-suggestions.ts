/**
 * File purpose: Turns a saved site brief into suggested values for the JHA Site Conditions and Airspace steps.
 * Fallback/error behavior: a field gets no suggestion when its source was unavailable or the brief could not determine it;
 * suggestions are never applied automatically, the operator applies each one.
 * Known issues: values follow the JHA's own option lists; anything that does not fit them (snow, thunderstorms) goes into the
 * free-text weather conditions instead.
 */
import type { AuthorizationStatus, SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { siteClockTime } from './site-brief-format.ts';

export type SuggestionField =
  | 'faaAirspaceClass' | 'laancRequired' | 'additionalAuthorizationRequired' | 'relevantAirportHeliport' | 'knownAirspaceRestrictions'
  | 'windSpeed' | 'weather' | 'visibility' | 'weatherConditions';

export type JhaSuggestion = { field: SuggestionField; label: string; value: string; note: string };
export type SuggestionStep = 'site' | 'airspace';

/** The JHA's option lists, repeated here so a suggestion is always a value the form accepts. */
const WEATHER_OPTIONS = ['Clear', 'Partly Cloudy', 'Overcast', 'Light Rain'] as const;
const CLASS_RANK = ['B', 'C', 'D', 'E'] as const;

export const FIELD_LABELS: Record<SuggestionField, string> = {
  faaAirspaceClass: 'FAA Airspace Class',
  laancRequired: 'LAANC Required',
  additionalAuthorizationRequired: 'Additional Authorization Required',
  relevantAirportHeliport: 'Relevant Airport / Heliport',
  knownAirspaceRestrictions: 'Known Airspace Restrictions / TFR Considerations',
  windSpeed: 'Wind speed (MPH)',
  weather: 'Weather',
  visibility: 'Visibility',
  weatherConditions: 'Weather Conditions'
};

function suggestion(field: SuggestionField, value: string, note: string): JhaSuggestion {
  return { field, label: FIELD_LABELS[field], value, note };
}

/** The most restrictive controlled class at the surface, or G when there is none. */
function surfaceClass(brief: SiteBrief): string | null {
  const airspace = brief.sections.airspace;
  if (airspace.status !== 'ok' || !airspace.data) return null;
  const classes = airspace.data.surfaceAreas.map((area) => area.class);
  return CLASS_RANK.find((rank) => classes.includes(rank)) ?? 'G';
}

function airspaceSuggestions(brief: SiteBrief): JhaSuggestion[] {
  const status = brief.authorization.status;
  if (status === 'unknown') return [];
  const cell = brief.sections.laancGrid.data?.cell ?? null;
  const list: JhaSuggestion[] = [];

  let airspaceClass = surfaceClass(brief);
  let classNote = 'Most restrictive controlled airspace at the surface in the FAA airspace data.';
  if (status === 'near_boundary' && cell?.airspaceClass && (CLASS_RANK as readonly string[]).includes(cell.airspaceClass)) {
    airspaceClass = cell.airspaceClass;
    classNote = `The site is at the edge of Class ${cell.airspaceClass}. Suggested conservatively; check the exact boundary.`;
  } else if (airspaceClass === 'G') {
    classNote = 'No controlled airspace at the surface in the FAA airspace data.';
  }
  if (airspaceClass) list.push(suggestion('faaAirspaceClass', airspaceClass, classNote));

  const ceiling = cell ? `${cell.ceilingFt} ft AGL` : null;
  const laanc: Record<AuthorizationStatus, [string, string] | null> = {
    laanc_likely: ['Yes', `LAANC likely available up to ${ceiling ?? 'the grid ceiling'}.`],
    laanc_further_coordination: ['Yes', 'The grid ceiling is 0 ft: only a further-coordination request, which is not automatic.'],
    near_boundary: ['Yes', 'Needed if any part of the operation enters the controlled airspace.'],
    authorization_required_no_laanc: ['Not Applicable', 'LAANC is not available here; authorization comes through FAA DroneZone.'],
    restricted: ['Not Applicable', 'LAANC does not apply inside prohibited or restricted areas.'],
    not_required_likely: ['No', 'No controlled airspace at the surface.'],
    unknown: null
  };
  const laancValue = laanc[status];
  if (laancValue) list.push(suggestion('laancRequired', laancValue[0], laancValue[1]));

  // For Class E, "Yes" here is what marks a surface area that needs ATC authorization.
  let additional: [string, string] | null = null;
  if (status === 'restricted') additional = ['Yes', 'Specific approval from the controlling agency is required.'];
  else if (status === 'authorization_required_no_laanc') additional = ['Yes', 'Request airspace authorization through FAA DroneZone.'];
  else if (status === 'laanc_further_coordination') additional = ['Yes', 'A further-coordination request is reviewed by the FAA.'];
  else if (airspaceClass === 'E' && status !== 'not_required_likely') additional = ['Yes', 'Class E surface area: prior ATC authorization is required (LAANC is one way to get it).'];
  else if (status === 'laanc_likely') additional = ['No', `Only while the operation stays at or below ${ceiling ?? 'the LAANC grid ceiling'}; above that, further coordination or DroneZone is needed.`];
  else if (status === 'not_required_likely') additional = ['Not Applicable', 'No controlled airspace at the surface.'];
  if (additional) list.push(suggestion('additionalAuthorizationRequired', additional[0], additional[1]));

  const airports = brief.sections.airports;
  if (airports.status === 'ok' && airports.data) {
    const parts: string[] = [];
    const gridAirport = cell?.airportId ? airports.data.airports.find((airport) => airport.ident === cell.airportId) : undefined;
    const primary = gridAirport ?? airports.data.airports.find((airport) => airport.type === 'Airport');
    if (primary) parts.push(`${primary.name} (${primary.ident}), ${primary.distanceNm} nm ${primary.bearing}`);
    else if (cell?.airportName) parts.push(`${cell.airportName}${cell.airportId ? ` (${cell.airportId})` : ''}`);
    for (const heliport of airports.data.airports.filter((airport) => airport.type === 'Heliport' && airport.distanceNm <= 1)) {
      parts.push(`heliport ${heliport.name} (${heliport.ident}), ${heliport.distanceNm} nm ${heliport.bearing}`);
    }
    list.push(suggestion('relevantAirportHeliport', parts.length ? parts.join('; ') : `None identified within ${airports.data.searchRadiusNm} nm`, 'Controlling airport for the LAANC grid, or the nearest airport, plus heliports within 1 nm.'));
  }

  const restrictions = brief.sections.restrictions;
  if (restrictions.status === 'ok' && restrictions.data) {
    const found = [
      ...restrictions.data.areas.map((area) => area.name),
      ...restrictions.data.stadiumsWithin3Nm.map((stadium) => `${stadium.name} stadium restriction during events (${stadium.distanceNm} nm ${stadium.bearing})`)
    ];
    const value = `${found.length ? found.join('; ') : 'None found in FAA data'}. TFRs and NOTAMs to be checked before flight.`;
    list.push(suggestion('knownAirspaceRestrictions', value, 'Prohibited, restricted and special use airspace, national security areas and stadiums. The brief does not check TFRs or NOTAMs.'));
  }
  return list;
}

/** Worst condition across the forecast hours, mapped onto the JHA weather options. */
function weatherOption(texts: string[]): string | null {
  let worst = -1;
  for (const text of texts.map((value) => value.toLowerCase())) {
    if (/snow|sleet|ice|thunder|storm|freezing|hail/.test(text)) return null;
    // "Partly cloudy" is checked before the broader "cloudy" pattern, which would otherwise match it as overcast.
    const rank = /rain|shower|drizzle/.test(text) ? 3
      : /partly|mostly sunny|mostly clear|few clouds/.test(text) ? 1
        : /overcast|cloudy|fog|haze|smoke/.test(text) ? 2
          : /sunny|clear|fair/.test(text) ? 0 : -1;
    worst = Math.max(worst, rank);
  }
  return worst >= 0 ? WEATHER_OPTIONS[worst] : null;
}

function visibilityOption(miles: number) {
  if (miles >= 10) return 'Excellent';
  if (miles >= 5) return 'Good';
  if (miles >= 3) return 'Fair';
  return 'Poor';
}

function siteSuggestions(brief: SiteBrief): JhaSuggestion[] {
  const weather = brief.sections.weather;
  if (weather.status !== 'ok' || !weather.data) return [];
  const { forecast, observation } = weather.data;
  const covered = forecast.coverage === 'covered';
  const list: JhaSuggestion[] = [];
  const day = brief.planningDate;

  const wind = covered ? forecast.maxWindMph : observation?.windMph ?? null;
  if (wind !== null) {
    const gust = covered ? forecast.maxGustMph : observation?.windGustMph ?? null;
    list.push(suggestion('windSpeed', String(wind), covered
      ? `Highest forecast sustained wind for ${day}${gust ? `, gusts to ${gust} mph` : ''}.`
      : `Latest observation at ${observation?.station ?? 'the nearest station'}; no forecast covers ${day} yet.`));
  }

  const texts = covered ? forecast.hours.map((hour) => hour.shortForecast) : observation?.description ? [observation.description] : [];
  const option = weatherOption(texts);
  if (option) list.push(suggestion('weather', option, covered ? `Worst condition in the forecast for ${day}.` : 'From the latest observation.'));

  const visibility = covered ? forecast.minVisibilityMi : observation?.visibilityMi ?? null;
  if (visibility !== null) {
    list.push(suggestion('visibility', visibilityOption(visibility), `${covered ? 'Lowest forecast' : 'Observed'} visibility ${visibility} mi. Part 107 requires at least 3 statute miles.`));
  }

  const parts: string[] = [];
  if (covered) {
    parts.push(`NWS forecast for ${day}: wind up to ${forecast.maxWindMph ?? '?'} mph${forecast.maxGustMph ? `, gusts ${forecast.maxGustMph} mph` : ''}`);
    if (forecast.minVisibilityMi !== null) parts.push(`visibility ${forecast.minVisibilityMi} mi or better`);
    if (forecast.maxPrecipitationChance !== null) parts.push(`precipitation chance up to ${forecast.maxPrecipitationChance}%`);
    const conditions = [...new Set(forecast.hours.map((hour) => hour.shortForecast).filter(Boolean))].slice(0, 3);
    if (conditions.length) parts.push(conditions.join(' / ').toLowerCase());
  } else if (observation) {
    parts.push(`Observed at ${observation.station}: ${observation.description ?? 'conditions'}, wind ${observation.windMph ?? '?'} mph`);
  }
  const sun = brief.sections.sun.data;
  if (sun?.sunset) parts.push(`sunset ${siteClockTime(sun.sunset)}, civil dusk ${siteClockTime(sun.civilDusk)}`);
  const kp = brief.sections.kp.data;
  const kpValue = kp?.planningDateMax ?? kp?.current?.kp ?? null;
  if (kpValue !== null) parts.push(`Kp up to ${kpValue}`);
  if (parts.length) list.push(suggestion('weatherConditions', `${parts.join('; ')}.`, 'Summary from the site brief. Confirm conditions on site before launch.'));
  return list;
}

export function jhaSuggestions(brief: SiteBrief, step: SuggestionStep): JhaSuggestion[] {
  return step === 'airspace' ? airspaceSuggestions(brief) : siteSuggestions(brief);
}
