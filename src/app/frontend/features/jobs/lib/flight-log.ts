/**
 * File purpose: Validation, time conversion, and totals for the per-job flight log.
 * Fallback/error behavior: Validation returns a user-facing message or null; malformed times are reported, not thrown.
 * Known limitation: Times are entered in the browser's local time zone and stored as UTC instants.
 */

export type FlightDraft = {
  pilotPersonnelId: string;
  aircraftEquipmentId: string;
  takeoffLocal: string;
  landedLocal: string;
  hadAnomaly: boolean;
  anomalyDescription: string;
  notes: string;
};

export const blankFlight: FlightDraft = {
  pilotPersonnelId: '',
  aircraftEquipmentId: '',
  takeoffLocal: '',
  landedLocal: '',
  hadAnomaly: false,
  anomalyDescription: '',
  notes: '',
};

/** Converts a datetime-local value (YYYY-MM-DDTHH:mm, local time) to an ISO instant, or null when malformed. */
export function localInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Formats a Date as a datetime-local value in local time. */
export function toLocalInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function validateFlight(draft: FlightDraft, now = new Date()): string | null {
  if (!draft.pilotPersonnelId) return 'Choose the pilot.';
  if (!draft.aircraftEquipmentId) return 'Choose the aircraft.';
  const takeoff = localInputToIso(draft.takeoffLocal);
  const landed = localInputToIso(draft.landedLocal);
  if (!takeoff || !landed) return 'Record the takeoff and landing times.';
  const minutes = (Date.parse(landed) - Date.parse(takeoff)) / 60_000;
  if (minutes <= 0) return 'Landing must be after takeoff.';
  if (minutes > 24 * 60) return 'A single flight cannot be longer than 24 hours.';
  if (Date.parse(landed) > now.getTime() + 10 * 60_000) return 'Flights cannot be logged in the future.';
  if (draft.hadAnomaly && !draft.anomalyDescription.trim()) return 'Describe the anomaly.';
  return null;
}

/** Arguments for the log_job_flight database function; call only after validateFlight passes. */
export function flightRpcArgs(jobId: string, draft: FlightDraft) {
  return {
    target_job_id: jobId,
    pilot_personnel_id_value: draft.pilotPersonnelId,
    aircraft_equipment_id_value: draft.aircraftEquipmentId,
    takeoff_at_value: localInputToIso(draft.takeoffLocal) as string,
    landed_at_value: localInputToIso(draft.landedLocal) as string,
    had_anomaly_value: draft.hadAnomaly,
    anomaly_description_value: draft.hadAnomaly ? draft.anomalyDescription.trim() : undefined,
    notes_value: draft.notes.trim() || undefined,
  };
}

/** Formats minutes as "1 h 05 min" or "25 min". */
export function formatDuration(minutes: number | string | null | undefined) {
  const total = Math.round(Number(minutes) || 0);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return hours ? `${hours} h ${String(rest).padStart(2, '0')} min` : `${rest} min`;
}

/** Sum of non-voided flight minutes. */
export function totalFlightMinutes(flights: { duration_minutes: number | string; voided_at: string | null }[]) {
  return flights.filter((flight) => !flight.voided_at).reduce((sum, flight) => sum + (Number(flight.duration_minutes) || 0), 0);
}

export function formatHours(hours: number | string | null | undefined) {
  const value = Number(hours) || 0;
  return `${value.toFixed(1)} h`;
}
