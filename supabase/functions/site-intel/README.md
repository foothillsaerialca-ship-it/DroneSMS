# Site brief function (`site-intel`)

Returns a preflight site brief for an address or coordinates. It covers:

- airspace class
- LAANC grid ceiling
- prohibited, restricted and other special use airspace
- national security UAS restrictions
- stadiums
- nearby airports and heliports
- charted obstacles
- weather
- sun times
- Kp index

It does not save anything. This is step 1 of the Smart Site Intelligence plan; storage, the page, JHA suggestions and the PDF section come later.

## Request

`POST` with a signed-in user's access token (`Authorization: Bearer <token>`). Send JSON:

| Field | Required | Notes |
| --- | --- | --- |
| `latitude`, `longitude` | One of these or `address` | Decimal degrees. |
| `address` | | US street address, geocoded by the Census Bureau. Ignored when coordinates are given. |
| `date` | No | Local planning date at the site, `YYYY-MM-DD`. Defaults to today at the site. |
| `obstacleRadiusNm` | No | 0.1 to 3 nautical miles. Default 1. |

```js
const { data, error } = await supabase.functions.invoke('site-intel', { body: { latitude: 38.545, longitude: -121.44 } });
```

## Response

Version 1 of the contract is defined in `lib/types.ts` (`SiteBrief`):

- **`authorization`**: a status and plain-language summary. Statuses are `restricted`, `near_boundary`, `authorization_required_no_laanc`, `laanc_further_coordination`, `laanc_likely`, `not_required_likely` and `unknown`. Wording is always "likely"; it never states that a flight is authorized.
- **`warnings`**: factual cautions and warnings, such as visibility below the Part 107 minimum, nearby heliports, tall obstacles, stadium restrictions and sources that could not be checked.
- **`manualChecks`**: what the brief cannot cover, including TFRs, NOTAMs, the authorization itself and uncharted obstacles.
- **`sections`**: one entry per source. Each has a `status` (`ok` or `unavailable`), source name and link, fetch time, and `data` or `error`. One failed source never hides the others. Missing airspace data gives `unknown`, never `not_required_likely`.

Errors:

| Status | Meaning |
| --- | --- |
| 400 | Invalid request. |
| 401 | Not signed in. |
| 413 | Request body over 4 KB. |
| 422 | Address not found. |
| 502 | Geocoder unavailable. |

## Data sources

All sources are free and need no API key.

| Section | Source |
| --- | --- |
| Airspace, LAANC grid, restrictions, airports, obstacles | FAA Aeronautical Information Services open data (`services6.arcgis.com`) |
| Address to coordinates | US Census Bureau Geocoder |
| Weather, time zone | National Weather Service API |
| Kp index | NOAA Space Weather Prediction Center |
| Sun times | Calculated in the function |

The FAA asks that products built on its data credit the FAA as the source. Each section's `source` carries that credit for display and the PDF.

## Deploy

```sh
supabase functions deploy site-intel
supabase secrets set SITE_INTEL_USER_AGENT="DroneSMS (ops@your-domain.example)"   # optional
```

- **JWT verification:** keep it enabled, as set in `supabase/config.toml`. The function also confirms a real signed-in user, because the gateway accepts the public anon key.
- **CORS:** uses `ALLOWED_ORIGINS` / `PUBLIC_APP_URL`, the same as `send-crew-acknowledgment`.
- **`SITE_INTEL_USER_AGENT`:** the National Weather Service asks API users to identify their app with contact details. Without this secret, a generic identifier is sent.

Logs record the source name and failure reason only, never addresses or coordinates.

## Tests

`src/app/backend/site-intel/*.test.ts` runs with `npm test` against recorded responses in `src/test/fixtures/site-intel/`, so it never reaches the network. To refresh the recordings after a source changes format, run:

```sh
node --experimental-strip-types scripts/record-site-intel-fixtures.ts
```

Behind a proxy, add `NODE_USE_ENV_PROXY=1`. Review the diff, then run `npm test`.

## Known limits

- No TFR or NOTAM data. Both are listed as manual checks.
- The FAA obstacle file only lists charted obstacles; trees, poles and most power lines are not in it.
- US coverage only.
- The NWS hourly forecast reaches about 7 days ahead.
- No per-user rate limit yet.
