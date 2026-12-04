/**
 * File purpose: Displays a site brief: authorization summary, warnings, each source section, manual checks and disclaimer.
 * Fallback/error behavior: an unavailable section shows its reason and a "check manually" note instead of data.
 * Known issues: long obstacle and forecast lists are shortened on screen; the full lists stay in the saved brief.
 */
import type { ReactNode } from 'react';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import {
  authorizationStyle, formatCoordinates, formatInZone, formatPlanningDate, NOT_AVAILABLE, SECTION_ORDER, siteClockTime, warningClassName, withUnit
} from '../lib/site-brief-format';

const SHOWN_OBSTACLES = 10;
const SHOWN_AIRPORTS = 6;

function Card({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label={title}>
      <h3 className="text-base font-semibold text-brand-900">{title}</h3>
      <div className="mt-3 text-sm text-slate-700">{children}</div>
      {footer ? <div className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-500">{footer}</div> : null}
    </section>
  );
}

function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
          <dd className="mt-0.5 text-slate-800">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SectionBody({ brief, sectionKey }: { brief: SiteBrief; sectionKey: keyof SiteBrief['sections'] }) {
  const sections = brief.sections;
  switch (sectionKey) {
    case 'airspace': {
      const data = sections.airspace.data;
      if (!data) return null;
      return (
        <div className="space-y-2">
          <p>
            <span className="font-medium">At the surface: </span>
            {data.surfaceAreas.length ? data.surfaceAreas.map((area) => `Class ${area.class}${area.ident ? ` (${area.ident})` : ''}`).join(', ') : 'No controlled airspace (Class G)'}
          </p>
          {data.overlyingAreas.length ? (
            <p><span className="font-medium">Above: </span>{data.overlyingAreas.map((area) => `Class ${area.class} from ${area.floorFt} ft`).join(', ')}</p>
          ) : null}
        </div>
      );
    }
    case 'laancGrid': {
      const cell = sections.laancGrid.data?.cell;
      if (cell === undefined) return null;
      if (cell === null) return <p>No UAS Facility Map grid covers this point.</p>;
      return (
        <Facts rows={[
          ['Grid ceiling', `${cell.ceilingFt} ft AGL`],
          ['Airport', cell.airportName ? `${cell.airportName}${cell.airportId ? ` (${cell.airportId})` : ''}` : cell.airportId ?? NOT_AVAILABLE],
          ['LAANC', cell.laancEnabled ? [cell.part107AutoApproval ? 'Automatic approval' : null, cell.part107FurtherCoordination ? 'Further coordination' : null, cell.recreational ? 'Recreational' : null].filter(Boolean).join(', ') || 'Enabled' : 'Not available here'],
          ['Map effective', cell.mapEffectiveDate ?? NOT_AVAILABLE]
        ]} />
      );
    }
    case 'restrictions': {
      const data = sections.restrictions.data;
      if (!data) return null;
      if (!data.areas.length && !data.stadiumsWithin3Nm.length) return <p>No prohibited, restricted, special use or national security areas, and no stadiums within 3 nm.</p>;
      return (
        <ul className="list-disc space-y-1 pl-5">
          {data.areas.map((area) => <li key={`${area.kind}-${area.name}`}><span className="font-medium">{area.name}</span>{area.detail ? `: ${area.detail}` : ''}</li>)}
          {data.stadiumsWithin3Nm.map((stadium) => <li key={stadium.name}>{stadium.name}, {stadium.distanceNm} nm {stadium.bearing}</li>)}
        </ul>
      );
    }
    case 'obstacles': {
      const data = sections.obstacles.data;
      if (!data) return null;
      if (!data.totalFound) return <p>No charted obstacles within {data.searchRadiusNm} nm.</p>;
      return (
        <div className="space-y-2">
          <p>{data.totalFound} charted obstacle{data.totalFound === 1 ? '' : 's'} within {data.searchRadiusNm} nm{data.truncated ? ' (list may be incomplete)' : ''}.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="py-1 pr-3 font-medium">Type</th><th className="py-1 pr-3 font-medium">Height AGL</th><th className="py-1 pr-3 font-medium">Distance</th><th className="py-1 pr-3 font-medium">Lighting</th><th className="py-1 font-medium">Verified</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.obstacles.slice(0, SHOWN_OBSTACLES).map((obstacle) => (
                  <tr key={obstacle.oasNumber || `${obstacle.distanceNm}-${obstacle.aglFt}`}>
                    <td className="py-1 pr-3">{obstacle.type}</td>
                    <td className="py-1 pr-3">{obstacle.aglFt} ft</td>
                    <td className="py-1 pr-3">{obstacle.distanceNm} nm {obstacle.bearing}</td>
                    <td className="py-1 pr-3">{obstacle.lighting}</td>
                    <td className="py-1">{obstacle.verified ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.tallest ? <p className="text-slate-600">Tallest: {data.tallest.type.toLowerCase()} {data.tallest.aglFt} ft AGL, {data.tallest.distanceNm} nm {data.tallest.bearing}.</p> : null}
          <p className="text-xs text-slate-500">Only charted obstacles are listed. Trees, poles, wires and most power lines are not in the FAA file.</p>
        </div>
      );
    }
    case 'airports': {
      const data = sections.airports.data;
      if (!data) return null;
      if (!data.airports.length) return <p>No airports or heliports within {data.searchRadiusNm} nm.</p>;
      return (
        <ul className="space-y-1">
          {data.airports.slice(0, SHOWN_AIRPORTS).map((airport) => (
            <li key={airport.ident}>
              <span className="font-medium">{airport.name}</span> ({airport.ident}), {airport.type.toLowerCase()}{airport.privateUse ? ', private' : ''}: {airport.distanceNm} nm {airport.bearing}
            </li>
          ))}
        </ul>
      );
    }
    case 'weather': {
      const data = sections.weather.data;
      if (!data) return null;
      const { observation, forecast } = data;
      return (
        <div className="space-y-3">
          {observation ? (
            <div>
              <p className="font-medium">Latest observation: {observation.station}{observation.stationName ? ` (${observation.stationName})` : ''}{observation.distanceNm !== null ? `, ${observation.distanceNm} nm away` : ''}</p>
              <p className="text-slate-600">
                {formatInZone(observation.observedAt, brief.timeZone)}. {observation.description ?? ''} Wind {withUnit(observation.windMph, 'mph')}{observation.windGustMph ? `, gusts ${observation.windGustMph} mph` : ''}. Visibility {withUnit(observation.visibilityMi, 'mi')}. Ceiling {observation.lowestCeilingFt !== null ? `${observation.lowestCeilingFt} ft` : 'none reported'}.
              </p>
            </div>
          ) : null}
          {forecast.coverage === 'covered' ? (
            <>
              <Facts rows={[
                ['Max wind', withUnit(forecast.maxWindMph, 'mph')],
                ['Max gust', withUnit(forecast.maxGustMph, 'mph')],
                ['Lowest visibility', withUnit(forecast.minVisibilityMi, 'mi')],
                ['Max precipitation chance', withUnit(forecast.maxPrecipitationChance, '%')]
              ]} />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[26rem] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr><th className="py-1 pr-3 font-medium">Time</th><th className="py-1 pr-3 font-medium">Wind</th><th className="py-1 pr-3 font-medium">Gust</th><th className="py-1 pr-3 font-medium">Visibility</th><th className="py-1 font-medium">Forecast</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {forecast.hours.map((hour) => (
                      <tr key={hour.startTime}>
                        <td className="py-1 pr-3">{siteClockTime(hour.startTime)}</td>
                        <td className="py-1 pr-3">{hour.windMph !== null ? `${hour.windMph} mph ${hour.windDirection ?? ''}` : '—'}</td>
                        <td className="py-1 pr-3">{hour.windGustMph !== null ? `${hour.windGustMph} mph` : '—'}</td>
                        <td className="py-1 pr-3">{hour.visibilityMi !== null ? `${hour.visibilityMi} mi` : '—'}</td>
                        <td className="py-1">{hour.shortForecast}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p>{forecast.coverage === 'past_date' ? 'The planning date has passed, so no forecast is shown.' : 'The hourly forecast does not reach the planning date yet. Run the brief again within seven days of the flight.'}</p>
          )}
        </div>
      );
    }
    case 'sun': {
      const data = sections.sun.data;
      if (!data) return null;
      return (
        <Facts rows={[
          ['Civil dawn', siteClockTime(data.civilDawn)],
          ['Sunrise', siteClockTime(data.sunrise)],
          ['Sunset', siteClockTime(data.sunset)],
          ['Civil dusk', siteClockTime(data.civilDusk)]
        ]} />
      );
    }
    case 'kp': {
      const data = sections.kp.data;
      if (!data) return null;
      return (
        <Facts rows={[
          ['Current', data.current ? `${data.current.kp}${data.current.observed ? '' : ' (estimated)'}` : NOT_AVAILABLE],
          ['Highest on planning date', data.planningDateMax !== null ? String(data.planningDateMax) : NOT_AVAILABLE]
        ]} />
      );
    }
    default:
      return null;
  }
}

export function SiteBriefView({ brief }: { brief: SiteBrief }) {
  const authorization = authorizationStyle(brief.authorization.status);
  return (
    <div className="space-y-4">
      <section className={`rounded-xl border p-4 sm:p-5 ${authorization.className}`} aria-label="Authorization summary">
        <p className="text-xs font-semibold uppercase tracking-wide">{authorization.label}</p>
        <h2 className="mt-1 text-lg font-semibold">{brief.authorization.headline}</h2>
        <p className="mt-1 text-sm">{brief.authorization.detail}</p>
        <p className="mt-3 text-xs opacity-80">
          {brief.location.matchedAddress ?? formatCoordinates(brief.location.latitude, brief.location.longitude)}
          {' · '}Planning date {formatPlanningDate(brief.planningDate)} · Generated {formatInZone(brief.generatedAt, brief.timeZone)}
        </p>
      </section>

      {brief.warnings.length ? (
        <section aria-label="Warnings" className="space-y-2">
          {brief.warnings.map((warning) => (
            <p key={`${warning.section}-${warning.message}`} className={`rounded-lg border px-3 py-2 text-sm ${warningClassName(warning.severity)}`}>
              <span className="font-semibold">{warning.severity === 'warning' ? 'Warning: ' : 'Caution: '}</span>{warning.message}
            </p>
          ))}
        </section>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {SECTION_ORDER.map(({ key, title }) => {
          const section = brief.sections[key];
          return (
            <Card
              key={key}
              title={title}
              footer={<>Source: <a className="underline" href={section.source.url} target="_blank" rel="noreferrer">{section.source.name}</a> · Fetched {formatInZone(section.fetchedAt, brief.timeZone)}</>}
            >
              {section.status === 'ok' ? <SectionBody brief={brief} sectionKey={key} /> : (
                <p className="text-amber-900">Could not be checked ({section.error ?? 'source unavailable'}). Check it manually.</p>
              )}
            </Card>
          );
        })}
      </div>

      <Card title="Check before flight">
        <ul className="list-disc space-y-1 pl-5">
          {brief.manualChecks.map((check) => <li key={check}>{check}</li>)}
        </ul>
      </Card>

      <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">{brief.disclaimer}</p>
    </div>
  );
}
