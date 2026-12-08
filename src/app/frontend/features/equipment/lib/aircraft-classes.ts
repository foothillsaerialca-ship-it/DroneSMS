/**
 * File purpose: Lists the aircraft classes used for equipment and pilot qualification tiers.
 * Fallback/error behavior: Static data; unknown stored values are shown as-is by callers.
 * Known limitation: Must match the aircraft_class checks in the flight-log and training migrations.
 */
export const aircraftClasses = [
  'Small multirotor',
  'Heavy multirotor',
  'VTOL',
  'Fixed-wing',
  'Tethered',
  'Dock-based',
] as const;

export type AircraftClass = (typeof aircraftClasses)[number];

export function isAircraftClass(value: unknown): value is AircraftClass {
  return typeof value === 'string' && (aircraftClasses as readonly string[]).includes(value);
}
