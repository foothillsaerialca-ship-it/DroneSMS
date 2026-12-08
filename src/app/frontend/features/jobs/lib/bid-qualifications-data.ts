/**
 * File purpose: Loads what the bid qualification sections need for a proposal's crew and aircraft: personnel currency,
 * training, qualifications, aircraft registration and maintenance, insurance, authorizations, and (when chosen) the
 * 12-month safety record and safety objective results.
 * Fallback/error behavior: Every read is supplementary; a failed read leaves its part empty, and the safety record is
 * null when it cannot be read, so the proposal page warns and the PDF prints "available on request".
 * Known limitation: Reads go through the signed-in member's row-level security, so only the member's organization is visible.
 */
import { supabase } from '@frontend/lib/supabase';
import type { ProposalEquipmentAssignment, ProposalPersonnelAssignment } from '@frontend/features/jobs/lib/workflow-types';
import type { AdditionalInsured, InsurancePolicy, MaintenanceIntervalStatus } from '@frontend/features/compliance/lib/authorizations';
import type { Qualification, TrainingRecord } from '@frontend/features/personnel/lib/training';
import {
  indicatorValue,
  objectivePeriod,
  objectiveStatus,
  type PerformanceData,
  performancePeriods,
  type SafetyObjective,
  summarizePerformance,
} from '@frontend/features/sms/lib/safety-performance';
import type { BidAircraft, BidAuthorization, BidQualificationData, BidSafetyRecord } from '@frontend/features/jobs/lib/bid-qualifications';

type PersonnelRow = { id: string; full_name: string | null; role: string | null; part_107_certificate_number: string | null; part_107_expiration_date: string | null; training_expiration_date: string | null };
type AuthorizationRow = Omit<BidAuthorization, 'pilotIds' | 'aircraftIds'> & {
  operating_authorization_pilots: { personnel_id: string }[] | null;
  operating_authorization_aircraft: { equipment_id: string }[] | null;
};

const rows = <T,>(result: { data: unknown; error: unknown }) => (result.error ? [] : ((result.data ?? []) as T[]));
const none = Promise.resolve({ data: [], error: null });

async function performanceSummary(start: string, end: string) {
  const { data, error } = await supabase.rpc('safety_performance_data', { period_start: start, period_end: end });
  if (error) throw new Error(error.message);
  return summarizePerformance(data as unknown as PerformanceData);
}

/** The last 12 months and each active objective judged over its own period; null when it cannot be read. */
export async function loadBidSafetyRecord(today: string): Promise<BidSafetyRecord | null> {
  try {
    const period = performancePeriods(today).find((entry) => entry.key === 'last-12-months');
    if (!period) return null;
    const [summary, objectiveResult] = await Promise.all([
      performanceSummary(period.start, period.end),
      supabase.from('safety_objectives').select('id,title,description,indicator,comparison,target_value,review_period,retired_at').is('retired_at', null).order('created_at'),
    ]);
    const objectives = rows<SafetyObjective>(objectiveResult);
    const periods = [...new Set(objectives.map((objective) => objective.review_period))];
    const summaries = new Map(await Promise.all(periods.map(async (reviewPeriod) => {
      const range = objectivePeriod(reviewPeriod, today);
      return [reviewPeriod, { range, summary: await performanceSummary(range.start, range.end) }] as const;
    })));
    return {
      periodLabel: `Last 12 months (${period.start} to ${period.end})`,
      summary,
      objectives: objectives.map((objective) => {
        const judged = summaries.get(objective.review_period);
        const value = judged ? indicatorValue(objective.indicator, judged.summary) : null;
        return {
          title: objective.title, indicator: objective.indicator, comparison: objective.comparison, target: objective.target_value,
          periodLabel: judged?.range.label ?? objective.review_period, value, status: objectiveStatus(objective, value),
        };
      }),
    };
  } catch {
    return null;
  }
}

export async function loadBidQualificationData(input: {
  today: string;
  clientName: string | null;
  personnel: Pick<ProposalPersonnelAssignment, 'personnel_id' | 'personnel_name' | 'proposed_role'>[];
  equipment: Pick<ProposalEquipmentAssignment, 'equipment_id' | 'equipment_type'>[];
  includeSafetyRecord: boolean;
}): Promise<BidQualificationData> {
  const personnelIds = [...new Set(input.personnel.map((item) => item.personnel_id).filter(Boolean))];
  const aircraftIds = [...new Set(input.equipment.filter((item) => item.equipment_type === 'Drone').map((item) => item.equipment_id).filter(Boolean))];
  const [personnelResult, recordResult, qualificationResult, aircraftResult, maintenanceResult, policyResult, insuredResult, authorizationResult, safetyRecord] = await Promise.all([
    personnelIds.length ? supabase.from('personnel').select('id,full_name,role,part_107_certificate_number,part_107_expiration_date,training_expiration_date').in('id', personnelIds) : none,
    personnelIds.length
      ? supabase.from('training_records').select('id,personnel_id,course_name,training_category,aircraft_class,status,due_date,completed_on,completion_evidence,expires_on,validated_at,created_at').in('personnel_id', personnelIds).in('status', ['Assigned', 'Completed', 'Validated'])
      : none,
    personnelIds.length ? supabase.from('pilot_qualifications').select('id,personnel_id,aircraft_class,tier,max_wind_mph,notes,granted_at,revoked_at,revoke_reason').in('personnel_id', personnelIds).is('revoked_at', null) : none,
    aircraftIds.length ? supabase.from('equipment').select('id,name,make,model,serial_number,faa_registration_number,maintenance_due_date').in('id', aircraftIds) : none,
    aircraftIds.length ? supabase.from('maintenance_interval_status').select('*').in('equipment_id', aircraftIds) : none,
    supabase.from('insurance_policies').select('id,coverage_type,carrier,policy_number,per_occurrence_limit,aggregate_limit,effective_on,expires_on,notes,archived_at,certificate_path,certificate_file_name,certificate_mime_type,certificate_uploaded_at').is('archived_at', null).order('coverage_type'),
    supabase.from('insurance_additional_insureds').select('id,policy_id,client_name,endorsement_reference,removed_at').is('removed_at', null),
    supabase.from('operating_authorizations')
      .select('id,register_number,authorization_type,reference_number,title,issued_by,waived_regulations,conditions,effective_on,expires_on,revoked_at,revoke_reason,operating_authorization_pilots(personnel_id),operating_authorization_aircraft(equipment_id)')
      .is('revoked_at', null).order('register_number'),
    input.includeSafetyRecord ? loadBidSafetyRecord(input.today) : Promise.resolve(null),
  ]);

  const people = new Map(rows<PersonnelRow>(personnelResult).map((row) => [row.id, row]));
  const seen = new Set<string>();
  const crew = input.personnel.filter((item) => (seen.has(item.personnel_id) ? false : (seen.add(item.personnel_id), true))).map((item) => {
    const row = people.get(item.personnel_id);
    return {
      personnelId: item.personnel_id,
      name: row?.full_name?.trim() || item.personnel_name,
      proposedRole: item.proposed_role,
      person: {
        role: row?.role ?? '',
        part_107_certificate_number: row?.part_107_certificate_number ?? null,
        part_107_expiration_date: row?.part_107_expiration_date ?? null,
        training_expiration_date: row?.training_expiration_date ?? null,
      },
    };
  });
  const aircraftById = new Map(rows<BidAircraft>(aircraftResult).map((row) => [row.id, row]));

  return {
    today: input.today,
    clientName: input.clientName,
    crew,
    records: rows<TrainingRecord>(recordResult),
    qualifications: rows<Qualification>(qualificationResult),
    aircraft: aircraftIds.flatMap((id) => (aircraftById.has(id) ? [aircraftById.get(id) as BidAircraft] : [])),
    maintenance: rows<MaintenanceIntervalStatus>(maintenanceResult),
    policies: rows<InsurancePolicy>(policyResult),
    insureds: rows<AdditionalInsured>(insuredResult),
    authorizations: rows<AuthorizationRow>(authorizationResult).map(({ operating_authorization_pilots, operating_authorization_aircraft, ...item }) => ({
      ...item,
      pilotIds: (operating_authorization_pilots ?? []).map((row) => row.personnel_id),
      aircraftIds: (operating_authorization_aircraft ?? []).map((row) => row.equipment_id),
    })),
    safetyRecord,
  };
}
