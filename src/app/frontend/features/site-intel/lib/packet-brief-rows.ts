/**
 * File purpose: Turns the site brief a JHA accepted into the extra rows the job packet shows in its Airspace Review and Site
 * Conditions sections, beside the JHA's own values, plus a line saying which brief they came from.
 * Fallback/error behavior: a source that was unavailable when the brief was run is shown as unavailable, never as clear.
 * Known issues: the rows describe the brief as it was run; the JHA values above them are what the crew accepted.
 */
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { authorizationStyle, formatInZone, formatPlanningDate, siteClockTime } from './site-brief-format.ts';

export type PacketRow = [string, string];
export type PacketBriefRows = { source: string; airspace: PacketRow[]; conditions: PacketRow[] };

function unavailable(error: string | undefined) {
  return `Not available when the brief was run${error ? ` (${error.replace(/\.$/, '')})` : ''}. Check it manually.`;
}

function restrictionRows(brief: SiteBrief): PacketRow[] {
  const section = brief.sections.restrictions;
  if (section.status !== 'ok' || !section.data) return [['Restriction Areas (FAA data)', unavailable(section.error)]];
  const areas = section.data.areas.map((area) => `${area.name}${area.detail ? ` (${area.detail})` : ''}`);
  const rows: PacketRow[] = [['Restriction Areas (FAA data)', areas.length ? areas.join('; ') : 'None found at the site']];
  const stadiums = section.data.stadiumsWithin3Nm.map((stadium) => `${stadium.name}, ${stadium.distanceNm} nm ${stadium.bearing}`);
  if (stadiums.length) rows.push(['Stadiums Within 3 nm', `${stadiums.join('; ')}. Restricted from one hour before to one hour after qualifying events.`]);
  return rows;
}

function obstacleRow(brief: SiteBrief): PacketRow {
  const section = brief.sections.obstacles;
  if (section.status !== 'ok' || !section.data) return ['Charted Obstacles', unavailable(section.error)];
  const { totalFound, searchRadiusNm, tallest, truncated } = section.data;
  if (!totalFound || !tallest) return ['Charted Obstacles', `None in the FAA obstacle file within ${searchRadiusNm} nm. Walk the site for uncharted obstacles.`];
  const tallestText = `${tallest.type.toLowerCase()} ${tallest.aglFt} ft AGL, ${tallest.distanceNm} nm ${tallest.bearing}${tallest.verified ? '' : ' (unverified)'}`;
  return ['Charted Obstacles', `${totalFound}${truncated ? '+' : ''} within ${searchRadiusNm} nm; tallest: ${tallestText}. Walk the site for uncharted obstacles.`];
}

function sunRow(brief: SiteBrief): PacketRow {
  const section = brief.sections.sun;
  if (section.status !== 'ok' || !section.data) return ['Sunrise / Sunset', unavailable(section.error)];
  const sun = section.data;
  return ['Sunrise / Sunset', `${formatPlanningDate(sun.date)}: civil dawn ${siteClockTime(sun.civilDawn)}, sunrise ${siteClockTime(sun.sunrise)}, sunset ${siteClockTime(sun.sunset)}, civil dusk ${siteClockTime(sun.civilDusk)} (site time)`];
}

function kpRow(brief: SiteBrief): PacketRow {
  const section = brief.sections.kp;
  if (section.status !== 'ok' || !section.data) return ['Kp Index', unavailable(section.error)];
  const { planningDateMax, next72hMax, current } = section.data;
  const value = planningDateMax ?? next72hMax ?? current?.kp ?? null;
  if (value === null) return ['Kp Index', 'No forecast available'];
  const when = planningDateMax !== null ? `forecast for ${formatPlanningDate(brief.planningDate)}` : next72hMax !== null ? 'forecast for the next 72 hours' : 'latest reading';
  return ['Kp Index', `Up to ${value} (${when})${value >= 5 ? '. Geomagnetic storm level: GNSS and compass may be degraded.' : ''}`];
}

export function packetBriefRows(brief: SiteBrief, savedAt: string): PacketBriefRows {
  const authorization = authorizationStyle(brief.authorization.status);
  return {
    source: `Values pre-filled from the site brief run ${formatInZone(savedAt, brief.timeZone)} for ${formatPlanningDate(brief.planningDate)} (FAA, National Weather Service and NOAA data) and accepted by the crew. The brief is a planning aid, not an FAA authorization, and does not include TFRs or NOTAMs.`,
    airspace: [
      ['Site Brief Summary', `${authorization.label}: ${brief.authorization.headline}`],
      ...restrictionRows(brief),
      obstacleRow(brief)
    ],
    conditions: [sunRow(brief), kpRow(brief)]
  };
}
