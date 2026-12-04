/**
 * File purpose: Defines the site brief response contract returned by the site-intel Edge Function.
 * Fallback/error behavior: compile-time only; every section carries its own status so one failed source never hides the rest.
 * Known issues: this is version 1 of the contract; later steps (saved snapshots, JHA suggestions, PDF) read this shape.
 */

/** A fetch-compatible function, injected so tests can replay recorded responses. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SourceInfo = { name: string; url: string };

/** One data source's result. `data` is present only when `status` is `ok`. */
export type Section<T> = {
  status: 'ok' | 'unavailable';
  source: SourceInfo;
  fetchedAt: string;
  data?: T;
  error?: string;
};

export type SiteBriefRequest = {
  latitude?: number;
  longitude?: number;
  address?: string;
  /** Local planning date at the site (YYYY-MM-DD). Defaults to today at the site. */
  date?: string;
  /** Obstacle search radius in nautical miles. */
  obstacleRadiusNm: number;
};

export type ResolvedLocation = {
  latitude: number;
  longitude: number;
  source: 'coordinates' | 'address';
  matchedAddress: string | null;
};

export type AirspaceArea = {
  class: string;
  type: string;
  name: string;
  ident: string | null;
  floorFt: number;
  floorReference: string | null;
  ceilingFt: number | null;
  ceilingReference: string | null;
};

export type AirspaceData = {
  /** Controlled airspace (B, C, D, E) that starts at the surface at this point. */
  surfaceAreas: AirspaceArea[];
  /** Controlled airspace above this point that starts above the surface (for example Class E at 700 ft). */
  overlyingAreas: AirspaceArea[];
};

export type LaancGridData = {
  /** Null when the point is outside every UAS Facility Map grid cell. */
  cell: null | {
    ceilingFt: number;
    airportId: string | null;
    airportName: string | null;
    airspaceClass: string | null;
    laancEnabled: boolean;
    part107AutoApproval: boolean;
    part107FurtherCoordination: boolean;
    recreational: boolean;
    mapEffectiveDate: string | null;
  };
};

export type RestrictionArea = {
  kind: 'prohibited' | 'restricted' | 'special_use' | 'national_security' | 'national_defense';
  name: string;
  detail: string | null;
};

export type NearbyStadium = { name: string; city: string | null; state: string | null; distanceNm: number; bearing: string };

export type RestrictionsData = {
  areas: RestrictionArea[];
  stadiumsWithin3Nm: NearbyStadium[];
};

export type NearbyAirport = {
  ident: string;
  icao: string | null;
  name: string;
  type: string;
  privateUse: boolean;
  distanceNm: number;
  bearing: string;
  elevationFt: number | null;
};

export type AirportsData = { searchRadiusNm: number; airports: NearbyAirport[] };

export type Obstacle = {
  oasNumber: string;
  type: string;
  quantity: number;
  aglFt: number;
  amslFt: number;
  lighting: string;
  marking: string;
  verified: boolean;
  distanceNm: number;
  bearing: string;
};

export type ObstaclesData = {
  searchRadiusNm: number;
  totalFound: number;
  /** True when the FAA service returned its maximum page size, so more obstacles may exist. */
  truncated: boolean;
  tallest: Obstacle | null;
  /** Nearest obstacles first, capped for response size. */
  obstacles: Obstacle[];
};

export type WeatherObservation = {
  station: string;
  stationName: string | null;
  distanceNm: number | null;
  observedAt: string;
  description: string | null;
  windMph: number | null;
  windGustMph: number | null;
  windDirectionDeg: number | null;
  visibilityMi: number | null;
  temperatureF: number | null;
  lowestCeilingFt: number | null;
};

export type ForecastHour = {
  startTime: string;
  windMph: number | null;
  windDirection: string | null;
  windGustMph: number | null;
  visibilityMi: number | null;
  precipitationChance: number | null;
  temperatureF: number | null;
  shortForecast: string;
};

export type WeatherData = {
  timeZone: string | null;
  place: string | null;
  observation: WeatherObservation | null;
  forecast: {
    /** Whether the NWS hourly forecast covers the planning date; it reaches about seven days ahead. */
    coverage: 'covered' | 'beyond_forecast' | 'past_date';
    generatedAt: string | null;
    hours: ForecastHour[];
    maxWindMph: number | null;
    maxGustMph: number | null;
    minVisibilityMi: number | null;
    maxPrecipitationChance: number | null;
  };
};

export type SunTimes = {
  date: string;
  timeZone: string;
  civilDawn: string | null;
  sunrise: string | null;
  solarNoon: string | null;
  sunset: string | null;
  civilDusk: string | null;
};

export type KpData = {
  current: { kp: number; time: string; observed: boolean } | null;
  /** Highest predicted Kp on the planning date (UTC days it spans), when the forecast covers it. */
  planningDateMax: number | null;
  next72hMax: number | null;
};

export type AuthorizationStatus =
  | 'restricted'
  | 'near_boundary'
  | 'authorization_required_no_laanc'
  | 'laanc_further_coordination'
  | 'laanc_likely'
  | 'not_required_likely'
  | 'unknown';

export type AuthorizationSummary = { status: AuthorizationStatus; headline: string; detail: string };

export type Warning = { severity: 'warning' | 'caution'; section: string; message: string };

export type SiteBrief = {
  version: 1;
  generatedAt: string;
  location: ResolvedLocation;
  planningDate: string;
  timeZone: string;
  authorization: AuthorizationSummary;
  warnings: Warning[];
  manualChecks: string[];
  sections: {
    airspace: Section<AirspaceData>;
    laancGrid: Section<LaancGridData>;
    restrictions: Section<RestrictionsData>;
    airports: Section<AirportsData>;
    obstacles: Section<ObstaclesData>;
    weather: Section<WeatherData>;
    sun: Section<SunTimes>;
    kp: Section<KpData>;
  };
  disclaimer: string;
};
