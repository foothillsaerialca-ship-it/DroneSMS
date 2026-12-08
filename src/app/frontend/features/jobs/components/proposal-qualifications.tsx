/**
 * File purpose: "Qualifications to include" on the proposal form: one checkbox per bid qualification section, with the
 * warnings for each chosen section (missing, expired, or due data) for the proposal's current crew and aircraft.
 * Fallback/error behavior: Warnings are advisory and never block saving; if the data cannot be loaded, a note says so.
 * Known limitation: Warnings reflect the records when they were last loaded; they reload when the crew, aircraft,
 * client, or chosen sections change.
 */
import { useEffect, useMemo, useState } from 'react';
import { localToday } from '@frontend/features/compliance/lib/authorizations';
import {
  type BidQualificationData,
  qualificationSections,
  type QualificationSectionKey,
  qualificationWarnings,
} from '@frontend/features/jobs/lib/bid-qualifications';
import { loadBidQualificationData } from '@frontend/features/jobs/lib/bid-qualifications-data';
import type { ProposalEquipmentAssignment, ProposalPersonnelAssignment } from '@frontend/features/jobs/lib/workflow-types';

type Props = {
  selected: QualificationSectionKey[];
  onChange: (next: QualificationSectionKey[]) => void;
  personnel: ProposalPersonnelAssignment[];
  equipment: ProposalEquipmentAssignment[];
  clientName: string;
  disabled?: boolean;
};

export function ProposalQualifications({ selected, onChange, personnel, equipment, clientName, disabled }: Props) {
  const [data, setData] = useState<BidQualificationData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const includeSafetyRecord = selected.includes('safety_record');
  // Reload only when something the warnings depend on changes, not on every render.
  const key = useMemo(() => JSON.stringify({
    personnel: personnel.map((item) => [item.personnel_id, item.proposed_role]),
    equipment: equipment.map((item) => [item.equipment_id, item.equipment_type]),
    client: clientName.trim(),
    includeSafetyRecord,
    any: selected.length > 0,
  }), [personnel, equipment, clientName, includeSafetyRecord, selected.length]);

  useEffect(() => {
    if (!selected.length) return;
    let active = true;
    const timer = window.setTimeout(() => {
      loadBidQualificationData({ today: localToday(), clientName: clientName.trim() || null, personnel, equipment, includeSafetyRecord })
        .then((result) => { if (active) { setData(result); setLoadFailed(false); } })
        .catch(() => { if (active) setLoadFailed(true); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
    // The key captures every input that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function toggle(sectionKey: QualificationSectionKey) {
    onChange(selected.includes(sectionKey) ? selected.filter((item) => item !== sectionKey) : [...selected, sectionKey]);
  }

  return (
    <fieldset className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <legend className="px-1 text-base font-semibold text-brand-900">Qualifications to Include</legend>
      <p className="mt-1 text-sm text-slate-600">
        For bids that ask for qualifications. Each section you choose is added to the proposal PDF after the acceptance page, using the crew and aircraft above.
      </p>
      <ul className="mt-3 space-y-2">
        {qualificationSections.map((section) => {
          const checked = selected.includes(section.key);
          const warnings = checked && data ? qualificationWarnings(section.key, data) : [];
          return (
            <li key={section.key} className="rounded-lg border border-slate-200 p-3 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checked} disabled={disabled} onChange={() => toggle(section.key)} />
                <span>
                  <span className="font-medium text-slate-900">{section.label}</span>
                  <span className="block text-xs text-slate-500">{section.description}</span>
                </span>
              </label>
              {warnings.length ? (
                <ul className="ml-6 mt-2 list-disc space-y-0.5 pl-4 text-xs text-amber-900" aria-label={`${section.label} warnings`}>
                  {warnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      {selected.length && loadFailed ? <p className="mt-2 text-xs text-slate-500">The records behind these sections could not be checked right now. They are read again when the PDF is generated.</p> : null}
    </fieldset>
  );
}
