/**
 * File purpose: Reads the NOAA Space Weather Prediction Center planetary K-index (observed, estimated and predicted).
 * Fallback/error behavior: malformed rows are skipped; an empty product yields null values rather than an error.
 * Known issues: Kp is a global index in 3-hour UTC blocks; local GNSS and compass effects vary.
 */
import { asArray, asNumber, asRecord, asString, fetchJson } from './http.ts';
import type { FetchLike, KpData, SourceInfo } from './types.ts';

export const KP_SOURCE: SourceInfo = { name: 'NOAA Space Weather Prediction Center', url: 'https://www.swpc.noaa.gov/products/planetary-k-index' };
const KP_FORECAST_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';

type KpRow = { time: number; kp: number; status: string };

/** Accepts the current object rows and the older array-of-arrays format with a header row. */
function parseRows(body: unknown): KpRow[] {
  const rows = asArray(body);
  const header = Array.isArray(rows[0]) ? (rows[0] as unknown[]).map((value) => String(value).toLowerCase()) : null;
  return rows.flatMap((row) => {
    let record: Record<string, unknown>;
    if (header && Array.isArray(row)) {
      if (row === rows[0]) return [];
      record = Object.fromEntries(header.map((key, index) => [key, row[index]]));
    } else {
      record = Object.fromEntries(Object.entries(asRecord(row)).map(([key, value]) => [key.toLowerCase(), value]));
    }
    const timeText = asString(record.time_tag);
    const kp = asNumber(record.kp);
    if (!timeText || kp === null) return [];
    const time = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(timeText) ? timeText : `${timeText.replace(' ', 'T')}Z`);
    if (!Number.isFinite(time)) return [];
    return [{ time, kp, status: (asString(record.observed) ?? 'observed').toLowerCase() }];
  });
}

const BLOCK_MS = 3 * 3600000;

/**
 * `planningDayStartMs`/`planningDayEndMs` bound the local planning day in UTC milliseconds.
 */
export function normalizeKp(body: unknown, nowMs: number, planningDayStartMs: number, planningDayEndMs: number): KpData {
  const rows = parseRows(body).sort((a, b) => a.time - b.time);
  const known = rows.filter((row) => row.status !== 'predicted' && row.time <= nowMs);
  const latest = known[known.length - 1];
  const maxOf = (list: KpRow[]) => list.length ? Math.max(...list.map((row) => row.kp)) : null;
  const upcoming = rows.filter((row) => row.time + BLOCK_MS > nowMs && row.time <= nowMs + 72 * 3600000);
  const planningRows = rows.filter((row) => row.time + BLOCK_MS > planningDayStartMs && row.time < planningDayEndMs);
  return {
    current: latest ? { kp: latest.kp, time: new Date(latest.time).toISOString(), observed: latest.status === 'observed' } : null,
    planningDateMax: maxOf(planningRows),
    next72hMax: maxOf(upcoming)
  };
}

export async function fetchKp(fetchImpl: FetchLike) {
  return fetchJson(fetchImpl, KP_FORECAST_URL);
}
