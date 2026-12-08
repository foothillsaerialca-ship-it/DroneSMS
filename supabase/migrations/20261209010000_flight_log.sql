-- Flight log per job and aircraft classes (Phase 2, docs/roadmap.md).
--
-- Each flight records who flew, which aircraft, takeoff and landing times, and any anomaly.
-- Flights are evidence: they are never edited or deleted. A mistaken entry is voided with a
-- reason, and voided flights stop counting toward hours. Flight hours per pilot and per
-- aircraft come from the views at the end of this file.
--
-- Aircraft gain an aircraft class, which pilot qualification tiers are granted against.

-- Must match aircraftClasses in src/app/frontend/features/equipment/lib/aircraft-classes.ts.
alter table public.equipment
  add column aircraft_class text check (aircraft_class is null or aircraft_class in (
    'Small multirotor', 'Heavy multirotor', 'VTOL', 'Fixed-wing', 'Tethered', 'Dock-based'
  ));

comment on column public.equipment.aircraft_class is
  'Aircraft class for drones, used to match pilot qualification tiers. Null for other equipment.';

create sequence if not exists public.job_flight_number_seq;

create table public.job_flights (
  id uuid primary key default gen_random_uuid(),
  flight_number bigint not null default nextval('public.job_flight_number_seq') unique,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  job_id uuid not null references public.jobs(id) on delete restrict,
  pilot_personnel_id uuid not null references public.personnel(id) on delete restrict,
  aircraft_equipment_id uuid not null references public.equipment(id) on delete restrict,
  takeoff_at timestamptz not null,
  landed_at timestamptz not null,
  duration_minutes numeric(7,1) generated always as (round((extract(epoch from (landed_at - takeoff_at)) / 60.0)::numeric, 1)) stored,
  had_anomaly boolean not null default false,
  anomaly_description text,
  notes text check (notes is null or length(notes) <= 2000),
  logged_by uuid references auth.users(id) on delete set null,
  logged_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text,
  constraint job_flights_landing_after_takeoff check (landed_at > takeoff_at),
  constraint job_flights_reasonable_duration check (landed_at - takeoff_at <= interval '24 hours'),
  constraint job_flights_anomaly_described check (
    not had_anomaly or nullif(btrim(coalesce(anomaly_description, '')), '') is not null
  ),
  constraint job_flights_anomaly_length check (anomaly_description is null or length(anomaly_description) <= 2000),
  constraint job_flights_void_has_reason check (
    voided_at is null or nullif(btrim(coalesce(void_reason, '')), '') is not null
  )
);

create index job_flights_job_idx on public.job_flights(job_id, takeoff_at);
create index job_flights_pilot_idx on public.job_flights(pilot_personnel_id) where voided_at is null;
create index job_flights_aircraft_idx on public.job_flights(aircraft_equipment_id) where voided_at is null;
create index job_flights_org_idx on public.job_flights(organization_id, takeoff_at desc);

comment on table public.job_flights is
  'Per-flight log for jobs. Entries are never edited or deleted; mistakes are voided with a reason.';

alter table public.job_flights enable row level security;
create policy "Members view organization flights" on public.job_flights
  for select to authenticated using (organization_id = public.current_user_organization_id());
revoke all on public.job_flights from anon, authenticated;
grant select on public.job_flights to authenticated;
revoke all on sequence public.job_flight_number_seq from anon, authenticated;

create or replace function public.log_job_flight(
  target_job_id uuid,
  pilot_personnel_id_value uuid,
  aircraft_equipment_id_value uuid,
  takeoff_at_value timestamptz,
  landed_at_value timestamptz,
  had_anomaly_value boolean default false,
  anomaly_description_value text default null,
  notes_value text default null
) returns public.job_flights
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  target_job public.jobs;
  result public.job_flights;
begin
  select * into target_job from public.jobs
  where id = target_job_id and organization_id = public.current_user_organization_id();
  if target_job.id is null then raise exception 'Job not found in your organization.'; end if;
  if not public.has_organization_role(target_job.organization_id, array['owner','admin','safety_manager','operator']::text[]) then
    raise exception 'Your organization role cannot log flights.';
  end if;
  if not exists (select 1 from public.personnel where id = pilot_personnel_id_value and organization_id = target_job.organization_id) then
    raise exception 'Choose a pilot from your personnel.';
  end if;
  if not exists (
    select 1 from public.equipment
    where id = aircraft_equipment_id_value and organization_id = target_job.organization_id and equipment_type = 'Drone'
  ) then raise exception 'Choose an aircraft from your equipment.'; end if;
  if takeoff_at_value is null or landed_at_value is null then raise exception 'Record the takeoff and landing times.'; end if;
  if landed_at_value <= takeoff_at_value then raise exception 'Landing must be after takeoff.'; end if;
  if landed_at_value - takeoff_at_value > interval '24 hours' then raise exception 'A single flight cannot be longer than 24 hours.'; end if;
  if landed_at_value > now() + interval '10 minutes' then raise exception 'Flights cannot be logged in the future.'; end if;
  if coalesce(had_anomaly_value, false) and nullif(btrim(coalesce(anomaly_description_value, '')), '') is null then
    raise exception 'Describe the anomaly.';
  end if;

  insert into public.job_flights(
    organization_id, job_id, pilot_personnel_id, aircraft_equipment_id, takeoff_at, landed_at,
    had_anomaly, anomaly_description, notes, logged_by
  ) values (
    target_job.organization_id, target_job.id, pilot_personnel_id_value, aircraft_equipment_id_value,
    takeoff_at_value, landed_at_value, coalesce(had_anomaly_value, false),
    case when coalesce(had_anomaly_value, false) then btrim(anomaly_description_value) end,
    nullif(btrim(coalesce(notes_value, '')), ''), auth.uid()
  ) returning * into result;
  return result;
end $$;

-- The person who logged a flight or a Safety Manager can void it; the row is kept.
create or replace function public.void_job_flight(target_flight_id uuid, reason text)
returns public.job_flights
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.job_flights;
begin
  select * into result from public.job_flights
  where id = target_flight_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Flight not found.'; end if;
  if result.logged_by is distinct from auth.uid() and not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only the person who logged this flight or a Safety Manager can void it.';
  end if;
  if result.voided_at is not null then raise exception 'This flight is already voided.'; end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Give a reason for voiding the flight.'; end if;
  update public.job_flights set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(reason)
  where id = target_flight_id returning * into result;
  return result;
end $$;

revoke all on function public.log_job_flight(uuid, uuid, uuid, timestamptz, timestamptz, boolean, text, text) from public, anon;
revoke all on function public.void_job_flight(uuid, text) from public, anon;
grant execute on function public.log_job_flight(uuid, uuid, uuid, timestamptz, timestamptz, boolean, text, text) to authenticated;
grant execute on function public.void_job_flight(uuid, text) to authenticated;

-- Flight totals. security_invoker keeps the caller's row-level security on job_flights.
create view public.pilot_flight_hours with (security_invoker = true) as
  select pilot_personnel_id as personnel_id, organization_id,
    count(*)::int as flight_count,
    round(sum(duration_minutes) / 60.0, 1) as flight_hours,
    max(landed_at) as last_flight_at
  from public.job_flights where voided_at is null
  group by pilot_personnel_id, organization_id;

create view public.aircraft_flight_hours with (security_invoker = true) as
  select aircraft_equipment_id as equipment_id, organization_id,
    count(*)::int as flight_count,
    round(sum(duration_minutes) / 60.0, 1) as flight_hours,
    max(landed_at) as last_flight_at
  from public.job_flights where voided_at is null
  group by aircraft_equipment_id, organization_id;

revoke all on public.pilot_flight_hours, public.aircraft_flight_hours from anon, authenticated;
grant select on public.pilot_flight_hours, public.aircraft_flight_hours to authenticated;
