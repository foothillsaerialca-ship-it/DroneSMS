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

With a `jobId` or `proposalId`, the brief is saved to that job or proposal in `site_intel_snapshots`. Without one, nothing is saved.

## Request

`POST` with a signed-in user's access token (`Authorization: Bearer <token>`). Send JSON:

| Field | Required | Notes |
| --- | --- | --- |
| `latitude`, `longitude` | One of these or `address` | Decimal degrees. |
| `address` | | US street address, geocoded by the Census Bureau. Ignored when coordinates are given. |
| `date` | No | Local planning date at the site, `YYYY-MM-DD`. Defaults to today at the site. |
| `obstacleRadiusNm` | No | 0.1 to 3 nautical miles. Default 1. |
| `jobId` | No | Saves the brief to this job. The signed-in user must be able to see the job. |
| `proposalId` | No | Saves the brief to this proposal instead (not with `jobId`). If the proposal has become a job, the brief is saved to both. |
| `refresh` | No | `true` builds a new brief instead of reusing one saved in the last 15 minutes. Default `false`. |

```js
const { data, error } = await supabase.functions.invoke('site-intel', { body: { latitude: 38.545, longitude: -121.44 } });
```

## Response

Version 1 of the contract is defined in `lib/types.ts` (`SiteBrief`):

- **`authorization`**: a status and plain-language summary. Statuses are `restricted`, `near_boundary`, `authorization_required_no_laanc`, `laanc_further_coordination`, `laanc_likely`, `not_required_likely` and `unknown`. Wording is always "likely"; it never states that a flight is authorized.
- **`warnings`**: factual cautions and warnings, such as visibility below the Part 107 minimum, nearby heliports, tall obstacles, stadium restrictions and sources that could not be checked.
- **`manualChecks`**: what the brief cannot cover, including TFRs, NOTAMs, the authorization itself and uncharted obstacles.
- **`sections`**: one entry per source. Each has a `status` (`ok` or `unavailable`), source name and link, fetch time, and `data` or `error`. One failed source never hides the others. Missing airspace data gives `unknown`, never `not_required_likely`.

## Saving to a job or proposal

When a request includes `jobId` or `proposalId`:

1. The job or proposal is looked up with the signed-in user's own access. One they cannot see returns 404 before any source is queried.
2. If the same request (location, date and radius) was saved for it in the last 15 minutes, that brief is returned with `snapshot.reused: true`. Without a `date`, the saved brief is reused only if it is still the same day at the site. `refresh: true` skips this.
3. Otherwise the brief is built and saved. The response includes `snapshot: { id, createdAt, reused: false }`.
4. If saving fails, the brief is still returned, with `snapshot: null` and a `snapshotError` such as "Your organization role is read-only for this operation." Internal database messages are not shown.

Saved briefs are server-authored, so a member cannot store a brief that did not come from this function:

- The job lookup and reuse check run with the user's own access, so row-level security applies.
- The function checks the user's write role with `has_organization_role`. Read-only members get the brief but it is not saved.
- The save itself uses the service role, recording the user in `created_by_user_id`. Browsers have no insert, update or delete privilege on the table.
- The database sets `created_at`, so a brief cannot be backdated or future-dated.
- The job and proposal must belong to the brief's organization, for every writer. Every brief belongs to a job, a proposal or both.
- Members of the organization can read its saved briefs. Rows are removed with their job or proposal.
- Converting a proposal to a job links the proposal's briefs to the new job, so the JHA starts from them.

The rules are in `supabase/migrations/20261204222832_site_intel_snapshots.sql` , `supabase/migrations/20261204225746_server_authored_site_briefs.sql` and `supabase/migrations/20261207052033_proposal_site_briefs.sql`. Supabase supplies `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions automatically; without it, briefs are returned but not saved.

A saved brief takes about 5 KB of database storage.

Errors:

| Status | Meaning |
| --- | --- |
| 400 | Invalid request. |
| 404 | `jobId` or `proposalId` given, but it does not exist or the user cannot see it. |
| 401 | Not signed in. |
| 413 | Request body over 4 KB. |
| 422 | Address not found. |
| 502 | Geocoder unavailable. |
| 503 | `jobId` or `proposalId` given, but it could not be checked. |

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

Database permissions for saved briefs are tested in `supabase/tests/site_intel_snapshots_test.sql` (`supabase test db`). `src/app/backend/site-intel/*.test.ts` runs with `npm test` against recorded responses in `src/test/fixtures/site-intel/`, so it never reaches the network. To refresh the recordings after a source changes format, run:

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
