-- File purpose: Adds general flight hazards to the system Hazard Library. Eight apply to every job type
-- (is_universal); hose entanglement and excessive operating weight are mapped to the job types that carry
-- hoses or liquid payloads.
-- Fallback/error behavior: Rows are inserted only when no system hazard with the same name exists, so
-- re-running the migration or an earlier manual entry does not create duplicates or overwrite edits.
-- Known limitation: Must stay aligned with fallbackHazardLibrary in
-- src/app/frontend/features/safety/lib/preliminary-hazard-library.ts.
insert into public.hazard_library (hazard_name, category, default_mitigation, mitigations, service_types, is_universal, is_system_hazard)
select seed.hazard_name, seed.category, seed.default_mitigation, array[seed.default_mitigation], seed.service_types, seed.is_universal, true
from (
  values
    ('Loss of Command and Control', 'Aircraft / Systems', 'Verify the command and control link, lost-link behavior, and emergency landing areas before flight.', '{}'::text[], true),
    ('Aircraft Collision with Structure', 'Flight Operations', 'Maintain aircraft-specific separation from structures and monitor aircraft position throughout the flight.', '{}'::text[], true),
    ('Uncontrolled Aircraft Descent', 'Flight Operations', 'Establish an exclusion zone beneath the flight area and identify emergency landing areas before flight.', '{}'::text[], true),
    ('Battery Thermal Runaway', 'Aircraft / Systems', 'Inspect batteries before use, monitor battery condition during operations, and isolate damaged or swollen units.', '{}'::text[], true),
    ('Battery Depletion', 'Aircraft / Systems', 'Monitor battery levels throughout the flight and land at the established reserve.', '{}'::text[], true),
    ('GNSS Degradation', 'Aircraft / Systems', 'Monitor positioning quality during flight. Stop operations if positioning becomes unreliable.', '{}'::text[], true),
    ('Remote ID Malfunction', 'Aircraft / Systems', 'Verify Remote ID functionality before flight and resolve any discrepancies before launch.', '{}'::text[], true),
    ('Manned Aircraft Conflict', 'Airspace', 'Monitor the airspace continuously and yield right of way to manned aircraft.', '{}'::text[], true),
    ('Hose Entanglement', 'Cleaning Operations', 'Assign dedicated hose management and maintain clear crew communication throughout the operation.', array['Cleaning Operations']::text[], false),
    ('Excessive Aircraft Operating Weight', 'Flight Operations', 'Verify all-up weight, including attached equipment and liquid, is within aircraft limits before flight.', array['Cleaning Operations','Agricultural']::text[], false)
) as seed(hazard_name, category, default_mitigation, service_types, is_universal)
where not exists (
  select 1
  from public.hazard_library existing
  where existing.organization_id is null
    and lower(existing.hazard_name) = lower(seed.hazard_name)
);
