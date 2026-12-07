/**
 * File purpose: Turns a site brief into suggested values for the proposal's Airspace Review fields.
 * Fallback/error behavior: uses the same rules as the JHA airspace suggestions, translated to the proposal's own options;
 * a field gets no suggestion when the brief could not determine it.
 * Known issues: the proposal has only Yes or No for LAANC and additional authorization, so "Not Applicable" becomes "No";
 * the note under each suggestion keeps the reason.
 */
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { jhaSuggestions, type SuggestionField } from './jha-suggestions.ts';

export type ProposalAirspaceField = 'airspaceClass' | 'relevantAirportHeliport' | 'laancRequired' | 'additionalAuthorizationRequired' | 'knownAirspaceRestrictions';
export type ProposalSuggestion = { field: ProposalAirspaceField; label: string; value: string; note: string };

/** JHA field to proposal field, with the proposal form's labels. */
const FIELDS: Partial<Record<SuggestionField, [ProposalAirspaceField, string]>> = {
  faaAirspaceClass: ['airspaceClass', 'Airspace Classification'],
  relevantAirportHeliport: ['relevantAirportHeliport', 'Relevant Airport / Heliport'],
  laancRequired: ['laancRequired', 'LAANC Required'],
  additionalAuthorizationRequired: ['additionalAuthorizationRequired', 'Additional Authorization Required'],
  knownAirspaceRestrictions: ['knownAirspaceRestrictions', 'Known Airspace Restrictions / TFR Considerations']
};

function proposalValue(field: ProposalAirspaceField, value: string) {
  if (field === 'airspaceClass') return `Class ${value}`;
  if (field === 'laancRequired' || field === 'additionalAuthorizationRequired') return value === 'Yes' ? 'Yes' : 'No';
  return value;
}

export function proposalSuggestions(brief: SiteBrief): ProposalSuggestion[] {
  return jhaSuggestions(brief, 'airspace').flatMap((item) => {
    const mapped = FIELDS[item.field];
    if (!mapped) return [];
    const [field, label] = mapped;
    return [{ field, label, value: proposalValue(field, item.value), note: item.note }];
  });
}
