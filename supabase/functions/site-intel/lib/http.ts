/**
 * File purpose: Fetches JSON from public data sources with a timeout and a uniform error type.
 * Fallback/error behavior: network failures, timeouts, non-2xx responses, invalid JSON and ArcGIS error bodies all throw SourceError.
 * Known issues: no retries; a slow source is reported as unavailable rather than delaying the whole brief.
 */
import type { FetchLike } from './types.ts';

export class SourceError extends Error {}

export const DEFAULT_TIMEOUT_MS = 8000;

export async function fetchJson(fetchImpl: FetchLike, url: string, headers: Record<string, string> = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new SourceError(timedOut ? 'The source did not respond in time.' : 'The source could not be reached.');
  }
  if (!response.ok) throw new SourceError(`The source returned HTTP ${response.status}.`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new SourceError('The source returned an unreadable response.');
  }
  // ArcGIS reports query errors with HTTP 200 and an `error` object.
  if (body && typeof body === 'object' && 'error' in body && (body as { error: unknown }).error) {
    throw new SourceError('The source rejected the query.');
  }
  return body;
}

export function errorMessage(error: unknown) {
  return error instanceof SourceError ? error.message : 'Unexpected error while reading the source.';
}

/** Safe nested read for untyped JSON. */
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}
