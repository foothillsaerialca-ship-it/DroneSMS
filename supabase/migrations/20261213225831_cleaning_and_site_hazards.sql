-- File purpose: Adds cleaning-operation and ground/site hazards to the system Hazard Library, and extends
-- Chemical Exposure from Agricultural to Cleaning Operations. The cleaning hazards apply to Cleaning
-- Operations jobs; the ground/site hazards apply to every job type (is_universal).
-- Fallback/error behavior: Rows are inserted only when no system hazard with the same name exists, so
-- re-running the migration does not create duplicates. The Chemical Exposure update targets the system row only.
-- Known limitation: Must stay aligned with fallbackHazardLibrary in
-- src/app/frontend/features/safety/lib/preliminary-hazard-library.ts, which the client uses to restore
-- system hazard mappings.
insert into public.hazard_library (hazard_name, category, default_mitigation, mitigations, service_types, is_universal, is_system_hazard)
select seed.hazard_name, seed.category, seed.default_mitigation, array[seed.default_mitigation], seed.service_types, seed.is_universal, true
from (
  values
    ('High-Pressure Fluid Injection', 'Cleaning Operations', 'Keep personnel clear of pressurized equipment, lines, and spray. Depressurize the system before servicing, adjusting, or disconnecting components.', array['Cleaning Operations']::text[], false),
    ('High-Pressure Hose Rupture', 'Cleaning Operations', 'Inspect hoses, fittings, and couplings before use. Remove and replace damaged or worn components before pressurizing the system.', array['Cleaning Operations']::text[], false),
    ('Water Intrusion into Building', 'Cleaning Operations', 'Identify openings, vents, and compromised seals before washing. Protect or avoid them and adjust spray direction and pressure to prevent water entry.', array['Cleaning Operations']::text[], false),
    ('Damage to Sensitive Surfaces', 'Cleaning Operations', 'Confirm chemical and pressure compatibility with each surface. Conduct an approved test cleaning in an inconspicuous area before full application.', array['Cleaning Operations']::text[], false),
    ('Electrical Contact', 'Cleaning Operations', 'Identify energized equipment, fixtures, and outlets before washing. Maintain safe clearance and restrict spray near electrical components.', array['Cleaning Operations']::text[], false),
    ('Wastewater Recovery Equipment Failure', 'Cleaning Operations', 'Monitor recovery equipment throughout the job. Suspend washing until wastewater recovery is restored.', array['Cleaning Operations']::text[], false),
    ('Slips, Trips, and Falls', 'Ground / Site', 'Route hoses and cables away from walkways, restrict access to wet areas, and maintain clear crew walking paths.', '{}'::text[], true),
    ('Overhead Obstructions', 'Ground / Site', 'Identify power lines, trees, lighting fixtures, and other overhead obstructions before launch. Brief their locations and plan flight paths with safe clearance.', '{}'::text[], true),
    ('Inadequate Emergency Access', 'Ground / Site', 'Identify emergency access routes before work begins and keep them clear of equipment, hoses, vehicles, and barricades.', '{}'::text[], true),
    ('Inadequate Exclusion-Zone Coverage', 'Ground / Site', 'Assess barricade placement and exclusion-zone coverage against the flight and work area before flight. Adjust the zone if coverage is incomplete.', '{}'::text[], true),
    ('Operator Fatigue', 'Crew Coordination', 'Complete fitness-for-duty checks before operations and schedule regular breaks. Stop operations if a crew member shows signs of fatigue.', '{}'::text[], true)
) as seed(hazard_name, category, default_mitigation, service_types, is_universal)
where not exists (
  select 1
  from public.hazard_library existing
  where existing.organization_id is null
    and lower(existing.hazard_name) = lower(seed.hazard_name)
);

update public.hazard_library
set category = 'Chemical Hazards',
    default_mitigation = 'Review SDS information for chemicals in use and, for agricultural sites, chemical application history. Use required PPE and avoid contact with treated areas until safe entry is confirmed.',
    mitigations = array['Review SDS information for chemicals in use and, for agricultural sites, chemical application history. Use required PPE and avoid contact with treated areas until safe entry is confirmed.'],
    service_types = array['Agricultural','Cleaning Operations']::text[],
    updated_at = now()
where organization_id is null
  and is_system_hazard
  and lower(hazard_name) = 'chemical exposure';
