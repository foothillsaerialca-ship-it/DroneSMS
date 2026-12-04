/**
 * File purpose: Reads FAA Aeronautical Information Services open data (ArcGIS feature services) for a site point.
 * Fallback/error behavior: each query throws SourceError on failure; normalizers ignore malformed records instead of failing.
 * Known issues: TFRs and NOTAMs are not in these layers; the brief lists them as manual checks.
 */
import { asArray, asNumber, asRecord, asString, fetchJson } from './http.ts';
import { bearingDegrees, compassPoint, distanceNm, round } from './geo.ts';
import type {
  AirportsData, AirspaceArea, AirspaceData, FetchLike, LaancGridData, NearbyAirport, NearbyStadium, Obstacle, ObstaclesData, RestrictionArea, RestrictionsData, SourceInfo
} from './types.ts';

export const FAA_SERVICES_URL = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services';

export const FAA_SOURCES = {
  airspace: { name: 'FAA Class Airspace', url: 'https://adds-faa.opendata.arcgis.com/' },
  laancGrid: { name: 'FAA UAS Facility Map', url: 'https://www.faa.gov/uas/commercial_operators/uas_facility_maps' },
  restrictions: { name: 'FAA Special Use Airspace, National Security UAS Flight Restrictions, Stadiums', url: 'https://adds-faa.opendata.arcgis.com/' },
  airports: { name: 'FAA Airports', url: 'https://adds-faa.opendata.arcgis.com/' },
  obstacles: { name: 'FAA Digital Obstacle File', url: 'https://adds-faa.opendata.arcgis.com/datasets/faa::digital-obstacle-file/about' }
} satisfies Record<string, SourceInfo>;

/** Most obstacles and airports returned in the brief; the totals still report everything found. */
export const MAX_LISTED_OBSTACLES = 50;
export const MAX_LISTED_AIRPORTS = 8;
export const AIRPORT_SEARCH_RADIUS_NM = 10;
export const STADIUM_SEARCH_RADIUS_NM = 3;

type Feature = { attributes: Record<string, unknown>; geometry: { x: number; y: number } | null };

function layerUrl(service: string) {
  return `${FAA_SERVICES_URL}/${service}/FeatureServer/0/query`;
}

function pointParams(latitude: number, longitude: number) {
  return { geometry: `${longitude},${latitude}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', f: 'json' };
}

async function queryLayer(fetchImpl: FetchLike, service: string, params: Record<string, string>) {
  const body = asRecord(await fetchJson(fetchImpl, `${layerUrl(service)}?${new URLSearchParams(params)}`));
  const features: Feature[] = asArray(body.features).map((raw) => {
    const feature = asRecord(raw);
    const geometry = asRecord(feature.geometry);
    const x = asNumber(geometry.x);
    const y = asNumber(geometry.y);
    return { attributes: asRecord(feature.attributes), geometry: x !== null && y !== null ? { x, y } : null };
  });
  return { features, exceededTransferLimit: body.exceededTransferLimit === true };
}

function pointQuery(fetchImpl: FetchLike, service: string, latitude: number, longitude: number, outFields: string, where = '1=1') {
  return queryLayer(fetchImpl, service, { ...pointParams(latitude, longitude), where, outFields, returnGeometry: 'false' });
}

function radiusQuery(fetchImpl: FetchLike, service: string, latitude: number, longitude: number, radiusNm: number, outFields: string) {
  return queryLayer(fetchImpl, service, {
    ...pointParams(latitude, longitude), where: '1=1', distance: String(radiusNm), units: 'esriSRUnit_NauticalMile', outFields, returnGeometry: 'true', outSR: '4326'
  });
}

// ---------- Airspace class ----------

const CONTROLLED_CLASSES = new Set(['B', 'C', 'D', 'E']);

export function normalizeAirspace(features: Feature[]): AirspaceData {
  const areas: AirspaceArea[] = [];
  for (const { attributes } of features) {
    const airspaceClass = asString(attributes.CLASS);
    const floor = asNumber(attributes.LOWER_VAL);
    if (!airspaceClass || !CONTROLLED_CLASSES.has(airspaceClass) || floor === null) continue;
    const ceiling = asNumber(attributes.UPPER_VAL);
    areas.push({
      class: airspaceClass,
      type: asString(attributes.LOCAL_TYPE) ?? `CLASS_${airspaceClass}`,
      name: asString(attributes.NAME) ?? `Class ${airspaceClass}`,
      ident: asString(attributes.IDENT),
      floorFt: floor,
      floorReference: asString(attributes.LOWER_CODE),
      // The FAA uses negative sentinel values (for example -9998) for "up to but not including" the overlying airspace.
      ceilingFt: ceiling !== null && ceiling >= 0 ? ceiling : null,
      ceilingReference: ceiling !== null && ceiling >= 0 ? asString(attributes.UPPER_CODE) : null
    });
  }
  const unique = (list: AirspaceArea[]) => list.filter((area, index) => list.findIndex((other) => other.name === area.name && other.floorFt === area.floorFt) === index);
  const byClass = (a: AirspaceArea, b: AirspaceArea) => a.class.localeCompare(b.class) || a.floorFt - b.floorFt;
  return {
    surfaceAreas: unique(areas.filter((area) => area.floorFt === 0)).sort(byClass),
    overlyingAreas: unique(areas.filter((area) => area.floorFt > 0)).sort(byClass)
  };
}

export async function fetchAirspace(fetchImpl: FetchLike, latitude: number, longitude: number) {
  const { features } = await pointQuery(fetchImpl, 'Class_Airspace', latitude, longitude, 'CLASS,LOCAL_TYPE,NAME,IDENT,LOWER_VAL,LOWER_CODE,UPPER_VAL,UPPER_CODE');
  return normalizeAirspace(features);
}

// ---------- LAANC grid (UAS Facility Map) ----------

export function normalizeLaancGrid(features: Feature[]): LaancGridData {
  const cells = features
    .map(({ attributes }) => ({ attributes, ceiling: asNumber(attributes.CEILING) }))
    .filter((cell): cell is { attributes: Record<string, unknown>; ceiling: number } => cell.ceiling !== null)
    // Overlapping cells are rare; the lowest ceiling is the conservative reading.
    .sort((a, b) => a.ceiling - b.ceiling);
  const first = cells[0];
  if (!first) return { cell: null };
  const enabledTypes = (asString(first.attributes.APT1_Enabled) ?? '').split(',').map((value) => value.trim());
  const laancEnabled = asNumber(first.attributes.APT1_LAANC) === 1;
  return {
    cell: {
      ceilingFt: first.ceiling,
      airportId: asString(first.attributes.APT1_FAAID),
      airportName: asString(first.attributes.APT1_NAME),
      airspaceClass: asString(first.attributes.AIRSPACE_1),
      laancEnabled,
      part107AutoApproval: laancEnabled && first.ceiling > 0 && enabledTypes.includes('107-AA'),
      part107FurtherCoordination: laancEnabled && enabledTypes.includes('107-FC'),
      recreational: laancEnabled && enabledTypes.includes('44809-AA'),
      mapEffectiveDate: asString(first.attributes.MAP_EFF)
    }
  };
}

export async function fetchLaancGrid(fetchImpl: FetchLike, latitude: number, longitude: number) {
  const { features } = await pointQuery(fetchImpl, 'FAA_UAS_FacilityMap_Data', latitude, longitude, 'CEILING,MAP_EFF,APT1_FAAID,APT1_NAME,APT1_LAANC,APT1_Enabled,AIRSPACE_1');
  return normalizeLaancGrid(features);
}

// ---------- Restrictions ----------

function altitudeRange(attributes: Record<string, unknown>) {
  const floor = asNumber(attributes.LOWER_VAL);
  const ceiling = asNumber(attributes.UPPER_VAL);
  const floorText = floor === 0 || asString(attributes.LOWER_CODE) === 'SFC' ? 'surface' : floor !== null ? `${floor} ft ${asString(attributes.LOWER_CODE) ?? ''}`.trim() : null;
  const ceilingText = ceiling !== null && ceiling >= 0 ? `${ceiling} ft ${asString(attributes.UPPER_CODE) ?? ''}`.trim() : null;
  return floorText && ceilingText ? `${floorText} to ${ceilingText}` : floorText;
}

export function normalizeSpecialUse(features: Feature[]): RestrictionArea[] {
  return features.flatMap(({ attributes }) => {
    const name = asString(attributes.NAME);
    if (!name) return [];
    const typeCode = asString(attributes.TYPE_CODE);
    const kind: RestrictionArea['kind'] = typeCode === 'P' ? 'prohibited' : typeCode === 'R' ? 'restricted' : 'special_use';
    const detail = [altitudeRange(attributes), asString(attributes.TIMESOFUSE) ? `Times of use: ${asString(attributes.TIMESOFUSE)}` : null, asString(attributes.CONT_AGENT) ? `Controlling agency: ${asString(attributes.CONT_AGENT)}` : null]
      .filter(Boolean).join('. ');
    return [{ kind, name, detail: detail || null }];
  });
}

export function normalizeNationalSecurity(features: Feature[]): RestrictionArea[] {
  return features.flatMap(({ attributes }) => {
    const name = asString(attributes.Facility) ?? asString(attributes.Base) ?? asString(attributes.Airspace);
    if (!name) return [];
    const ceiling = asNumber(attributes.Ceiling);
    const detail = [asString(attributes.Reason), ceiling !== null ? `Surface to ${ceiling} ft AGL` : null, 'Part-time restriction: check NOTAMs for active times'].filter(Boolean).join('. ');
    return [{ kind: 'national_security' as const, name, detail }];
  });
}

export function normalizeNationalDefense(features: Feature[]): RestrictionArea[] {
  return features.flatMap(({ attributes }) => {
    const name = asString(attributes.NAME);
    if (!name) return [];
    return [{ kind: 'national_defense' as const, name, detail: asString(attributes.WKHR_RMK) }];
  });
}

export function normalizeStadiums(features: Feature[], latitude: number, longitude: number): NearbyStadium[] {
  return features.flatMap(({ attributes, geometry }) => {
    const name = asString(attributes.NAME);
    if (!name || !geometry) return [];
    const distance = distanceNm(latitude, longitude, geometry.y, geometry.x);
    if (distance > STADIUM_SEARCH_RADIUS_NM) return [];
    return [{ name, city: asString(attributes.CITY), state: asString(attributes.STATE), distanceNm: round(distance), bearing: compassPoint(bearingDegrees(latitude, longitude, geometry.y, geometry.x)) }];
  }).sort((a, b) => a.distanceNm - b.distanceNm);
}

export async function fetchRestrictions(fetchImpl: FetchLike, latitude: number, longitude: number): Promise<RestrictionsData> {
  const [specialUse, nationalSecurity, nationalDefense, stadiums] = await Promise.all([
    pointQuery(fetchImpl, 'Special_Use_Airspace', latitude, longitude, 'NAME,TYPE_CODE,LOWER_VAL,LOWER_CODE,UPPER_VAL,UPPER_CODE,TIMESOFUSE,CONT_AGENT'),
    pointQuery(fetchImpl, 'Part_Time_National_Security_UAS_Flight_Restrictions', latitude, longitude, 'Facility,Base,Airspace,Reason,Ceiling'),
    pointQuery(fetchImpl, 'National_Defense_Airspace_TFR_Areas', latitude, longitude, 'NAME,WKHR_RMK'),
    radiusQuery(fetchImpl, 'Stadiums', latitude, longitude, STADIUM_SEARCH_RADIUS_NM, 'NAME,CITY,STATE')
  ]);
  return {
    areas: [...normalizeSpecialUse(specialUse.features), ...normalizeNationalSecurity(nationalSecurity.features), ...normalizeNationalDefense(nationalDefense.features)],
    stadiumsWithin3Nm: normalizeStadiums(stadiums.features, latitude, longitude)
  };
}

// ---------- Airports and heliports ----------

const FACILITY_TYPES: Record<string, string> = { AD: 'Airport', HP: 'Heliport', SP: 'Seaplane base', UL: 'Ultralight', GL: 'Gliderport', BP: 'Balloonport' };

export function normalizeAirports(features: Feature[], latitude: number, longitude: number): AirportsData {
  const airports: NearbyAirport[] = features.flatMap(({ attributes, geometry }) => {
    const ident = asString(attributes.IDENT);
    if (!ident || !geometry) return [];
    const status = asString(attributes.OPERSTATUS);
    if (status && status !== 'OPERATIONAL') return [];
    const typeCode = asString(attributes.TYPE_CODE) ?? '';
    return [{
      ident,
      icao: asString(attributes.ICAO_ID),
      name: asString(attributes.NAME) ?? ident,
      type: FACILITY_TYPES[typeCode] ?? (typeCode || 'Landing facility'),
      privateUse: asNumber(attributes.PRIVATEUSE) === 1,
      distanceNm: round(distanceNm(latitude, longitude, geometry.y, geometry.x)),
      bearing: compassPoint(bearingDegrees(latitude, longitude, geometry.y, geometry.x)),
      elevationFt: asNumber(attributes.ELEVATION) === null ? null : Math.round(asNumber(attributes.ELEVATION) as number)
    }];
  });
  airports.sort((a, b) => a.distanceNm - b.distanceNm);
  return { searchRadiusNm: AIRPORT_SEARCH_RADIUS_NM, airports: airports.slice(0, MAX_LISTED_AIRPORTS) };
}

export async function fetchAirports(fetchImpl: FetchLike, latitude: number, longitude: number) {
  const { features } = await radiusQuery(fetchImpl, 'US_Airport', latitude, longitude, AIRPORT_SEARCH_RADIUS_NM, 'IDENT,ICAO_ID,NAME,TYPE_CODE,PRIVATEUSE,OPERSTATUS,ELEVATION');
  return normalizeAirports(features, latitude, longitude);
}

// ---------- Obstacles (Digital Obstacle File) ----------

const LIGHTING: Record<string, string> = {
  R: 'Red', D: 'Medium-intensity white strobe and red', H: 'High-intensity white strobe', M: 'Medium-intensity white strobe', S: 'High-intensity white strobe and red',
  F: 'Flood', C: 'Dual medium catenary', W: 'Synchronized red', L: 'Lighted (type unknown)', N: 'None', U: 'Unknown'
};
const MARKING: Record<string, string> = { P: 'Orange or orange-and-white paint', W: 'White paint', M: 'Marked', F: 'Flag marker', S: 'Spherical marker', N: 'None', U: 'Unknown' };

export function normalizeObstacles(features: Feature[], latitude: number, longitude: number, radiusNm: number, truncated: boolean): ObstaclesData {
  const obstacles: Obstacle[] = features.flatMap(({ attributes, geometry }) => {
    const agl = asNumber(attributes.AGL);
    if (!geometry || agl === null) return [];
    const lightingCode = asString(attributes.Lighting) ?? 'U';
    const markingCode = asString(attributes.Marking) ?? 'U';
    return [{
      oasNumber: asString(attributes.OAS_Number) ?? '',
      type: asString(attributes.Type_Code) ?? 'Unknown',
      quantity: asNumber(attributes.Quantity) ?? 1,
      aglFt: agl,
      amslFt: asNumber(attributes.AMSL) ?? 0,
      lighting: LIGHTING[lightingCode] ?? lightingCode,
      marking: MARKING[markingCode] ?? markingCode,
      // In the Digital Obstacle File, "O" marks a verified obstacle and "U" an unverified one.
      verified: asString(attributes.Verified) === 'O',
      distanceNm: round(distanceNm(latitude, longitude, geometry.y, geometry.x), 2),
      bearing: compassPoint(bearingDegrees(latitude, longitude, geometry.y, geometry.x))
    }];
  }).filter((obstacle) => obstacle.distanceNm <= radiusNm + 0.01);
  const tallest = obstacles.reduce<Obstacle | null>((best, obstacle) => !best || obstacle.aglFt > best.aglFt ? obstacle : best, null);
  const nearestFirst = [...obstacles].sort((a, b) => a.distanceNm - b.distanceNm);
  return { searchRadiusNm: radiusNm, totalFound: obstacles.length, truncated, tallest, obstacles: nearestFirst.slice(0, MAX_LISTED_OBSTACLES) };
}

export async function fetchObstacles(fetchImpl: FetchLike, latitude: number, longitude: number, radiusNm: number) {
  const { features, exceededTransferLimit } = await radiusQuery(fetchImpl, 'Digital_Obstacle_File', latitude, longitude, radiusNm, 'OAS_Number,Verified,Type_Code,Quantity,AGL,AMSL,Lighting,Marking');
  return normalizeObstacles(features, latitude, longitude, radiusNm, exceededTransferLimit);
}
