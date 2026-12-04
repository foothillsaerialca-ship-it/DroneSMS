/**
 * File purpose: Reads the National Weather Service API: site time zone, latest nearby observation and hourly forecast with gusts and visibility.
 * Fallback/error behavior: the point and hourly forecast are required; gust/visibility grid data and the observation are optional and become null on failure.
 * Known issues: NWS covers US states and territories only; the hourly forecast reaches about seven days ahead.
 */
import { asArray, asNumber, asRecord, asString, fetchJson } from './http.ts';
import { celsiusToFahrenheit, distanceNm, kmhToMph, metersToFeet, metersToStatuteMiles, round, roundDown } from './geo.ts';
import type { FetchLike, ForecastHour, SourceInfo, WeatherData, WeatherObservation } from './types.ts';

export const NWS_SOURCE: SourceInfo = { name: 'National Weather Service', url: 'https://www.weather.gov/documentation/services-web-api' };
const NWS_API = 'https://api.weather.gov';

export type NwsPoint = {
  forecastHourlyUrl: string;
  forecastGridDataUrl: string | null;
  observationStationsUrl: string | null;
  timeZone: string | null;
  place: string | null;
};

/** NWS links are followed only when they point back at the NWS API. */
function nwsLink(value: unknown) {
  const url = asString(value);
  return url && url.startsWith(`${NWS_API}/`) ? url : null;
}

export function normalizePoint(body: unknown): NwsPoint | null {
  const properties = asRecord(asRecord(body).properties);
  const forecastHourlyUrl = nwsLink(properties.forecastHourly);
  if (!forecastHourlyUrl) return null;
  const relative = asRecord(asRecord(properties.relativeLocation).properties);
  const city = asString(relative.city);
  const state = asString(relative.state);
  return {
    forecastHourlyUrl,
    forecastGridDataUrl: nwsLink(properties.forecastGridData),
    observationStationsUrl: nwsLink(properties.observationStations),
    timeZone: asString(properties.timeZone),
    place: city && state ? `${city}, ${state}` : city
  };
}

/** Parses ISO 8601 durations such as PT1H, PT30M or P1DT6H into milliseconds. */
export function parseIsoDuration(duration: string) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(duration);
  if (!match) return null;
  const [, days, hours, minutes] = match;
  return ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes ?? 0)) * 60000;
}

type GridSeries = Array<{ start: number; end: number; value: number }>;

export function parseGridSeries(layer: unknown): GridSeries {
  return asArray(asRecord(layer).values).flatMap((raw) => {
    const entry = asRecord(raw);
    const [startText, durationText] = (asString(entry.validTime) ?? '').split('/');
    const start = Date.parse(startText ?? '');
    const duration = parseIsoDuration(durationText ?? '');
    const value = asNumber(entry.value);
    if (!Number.isFinite(start) || duration === null || value === null) return [];
    return [{ start, end: start + duration, value }];
  });
}

function valueAt(series: GridSeries, time: number) {
  return series.find((entry) => entry.start <= time && time < entry.end)?.value ?? null;
}

/** "10 mph" or "10 to 15 mph" becomes the highest number. */
export function parseWindMph(text: unknown) {
  const numbers = (asString(text) ?? '').match(/\d+(\.\d+)?/g);
  return numbers ? Math.max(...numbers.map(Number)) : null;
}

const maxOf = (values: Array<number | null>) => { const known = values.filter((value): value is number => value !== null); return known.length ? Math.max(...known) : null; };
const minOf = (values: Array<number | null>) => { const known = values.filter((value): value is number => value !== null); return known.length ? Math.min(...known) : null; };

export function normalizeForecast(hourlyBody: unknown, gridBody: unknown | null, dayStartMs: number, dayEndMs: number, nowMs: number): WeatherData['forecast'] {
  const properties = asRecord(asRecord(hourlyBody).properties);
  const gridProperties = asRecord(asRecord(gridBody).properties);
  const gusts = parseGridSeries(gridProperties.windGust);
  const visibility = parseGridSeries(gridProperties.visibility);
  const fromMs = Math.max(dayStartMs, nowMs - 3600000);
  const hours: ForecastHour[] = asArray(properties.periods).flatMap((raw) => {
    const period = asRecord(raw);
    const startTime = asString(period.startTime);
    const start = Date.parse(startTime ?? '');
    if (!startTime || !Number.isFinite(start) || start < fromMs || start >= dayEndMs) return [];
    const gustKmh = valueAt(gusts, start);
    const visibilityMeters = valueAt(visibility, start);
    const temperature = asNumber(period.temperature);
    return [{
      startTime,
      windMph: parseWindMph(period.windSpeed),
      windDirection: asString(period.windDirection),
      windGustMph: gustKmh === null ? null : Math.round(kmhToMph(gustKmh)),
      visibilityMi: visibilityMeters === null ? null : roundDown(metersToStatuteMiles(visibilityMeters)),
      precipitationChance: asNumber(asRecord(period.probabilityOfPrecipitation).value),
      temperatureF: temperature === null ? null : asString(period.temperatureUnit) === 'C' ? Math.round(celsiusToFahrenheit(temperature)) : temperature,
      shortForecast: asString(period.shortForecast) ?? ''
    }];
  });
  const coverage = hours.length > 0 ? 'covered' : dayEndMs <= nowMs ? 'past_date' : 'beyond_forecast';
  return {
    coverage,
    generatedAt: asString(properties.generatedAt) ?? asString(properties.updateTime),
    hours,
    maxWindMph: maxOf(hours.map((hour) => hour.windMph)),
    maxGustMph: maxOf(hours.map((hour) => hour.windGustMph)),
    minVisibilityMi: minOf(hours.map((hour) => hour.visibilityMi)),
    maxPrecipitationChance: maxOf(hours.map((hour) => hour.precipitationChance))
  };
}

export function normalizeObservation(body: unknown, station: { id: string; name: string | null; distanceNm: number | null }): WeatherObservation | null {
  const properties = asRecord(asRecord(body).properties);
  const observedAt = asString(properties.timestamp);
  if (!observedAt) return null;
  const measure = (key: string) => asNumber(asRecord(properties[key]).value);
  const wind = measure('windSpeed');
  const gust = measure('windGust');
  const visibilityMeters = measure('visibility');
  const temperature = measure('temperature');
  const ceilingLayers = asArray(properties.cloudLayers).map(asRecord)
    .filter((layer) => ['BKN', 'OVC', 'VV'].includes(asString(layer.amount) ?? ''))
    .map((layer) => asNumber(asRecord(layer.base).value))
    .filter((value): value is number => value !== null);
  return {
    station: station.id,
    stationName: station.name,
    distanceNm: station.distanceNm,
    observedAt,
    description: asString(properties.textDescription),
    windMph: wind === null ? null : Math.round(kmhToMph(wind)),
    windGustMph: gust === null ? null : Math.round(kmhToMph(gust)),
    windDirectionDeg: measure('windDirection'),
    visibilityMi: visibilityMeters === null ? null : roundDown(metersToStatuteMiles(visibilityMeters)),
    temperatureF: temperature === null ? null : Math.round(celsiusToFahrenheit(temperature)),
    lowestCeilingFt: ceilingLayers.length ? Math.round(metersToFeet(Math.min(...ceilingLayers)) / 100) * 100 : null
  };
}

export async function fetchNwsPoint(fetchImpl: FetchLike, latitude: number, longitude: number, headers: Record<string, string>) {
  return normalizePoint(await fetchJson(fetchImpl, `${NWS_API}/points/${latitude.toFixed(4)},${longitude.toFixed(4)}`, headers));
}

async function fetchObservation(fetchImpl: FetchLike, stationsUrl: string, latitude: number, longitude: number, headers: Record<string, string>) {
  const stations = asRecord(await fetchJson(fetchImpl, `${stationsUrl}?limit=1`, headers));
  const first = asRecord(asArray(stations.features)[0]);
  const properties = asRecord(first.properties);
  const id = asString(properties.stationIdentifier);
  if (!id || !/^[A-Z0-9]{3,6}$/.test(id)) return null;
  const coordinates = asArray(asRecord(first.geometry).coordinates);
  const stationLon = asNumber(coordinates[0]);
  const stationLat = asNumber(coordinates[1]);
  const station = { id, name: asString(properties.name), distanceNm: stationLat !== null && stationLon !== null ? round(distanceNm(latitude, longitude, stationLat, stationLon)) : null };
  return normalizeObservation(await fetchJson(fetchImpl, `${NWS_API}/stations/${id}/observations/latest`, headers), station);
}

export async function fetchWeather(
  fetchImpl: FetchLike, point: NwsPoint, latitude: number, longitude: number, dayStartMs: number, dayEndMs: number, nowMs: number, headers: Record<string, string>
): Promise<WeatherData> {
  const optional = <T>(promise: Promise<T>) => promise.catch(() => null);
  const [hourly, grid, observation] = await Promise.all([
    fetchJson(fetchImpl, `${point.forecastHourlyUrl}?units=us`, headers),
    point.forecastGridDataUrl ? optional(fetchJson(fetchImpl, point.forecastGridDataUrl, headers)) : Promise.resolve(null),
    point.observationStationsUrl ? optional(fetchObservation(fetchImpl, point.observationStationsUrl, latitude, longitude, headers)) : Promise.resolve(null)
  ]);
  return {
    timeZone: point.timeZone,
    place: point.place,
    observation,
    forecast: normalizeForecast(hourly, grid, dayStartMs, dayEndMs, nowMs)
  };
}
