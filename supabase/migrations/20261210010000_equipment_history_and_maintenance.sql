-- Equipment history and maintenance intervals (Phase 3, docs/roadmap.md).
--
-- Equipment rows are still edited directly, but changes to status, registration, serial number,
-- Remote ID, airworthiness, and aircraft class are now logged to equipment_history by a trigger,
-- so earlier values are kept instead of being overwritten without a trace.
--
-- Maintenance intervals are set per aircraft by flight hours, number of flights, or days, and are
-- reset by recording maintenance. Hours and flights come from the non-voided flight log. Overdue
-- maintenance stays a reminder, as decided in 20261023000000_overdue_maintenance_reminder_only.sql;
-- it does not block Ready to Operate.

create table public.equipment_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  equipment_id uuid not null references public.equipment(id) on delete cascade,
  change_type text not null check (change_type in (
    'Added', 'Status', 'FAA registration', 'Serial number', 'Remote ID', 'Airworthiness', 'Aircraft class'
  )),
  old_value text,
  new_value text,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default clock_timestamp()
);

create index equipment_history_equipment_idx on public.equipment_history(equipment_id, changed_at);

comment on table public.equipment_history is
  'Append-only log of equipment status, registration, and airworthiness changes, written by a trigger.';

alter table public.equipment_history enable row level security;
create policy "Members view organization equipment history" on public.equipment_history
  for select to authenticated using (organization_id = public.current_user_organization_id());
revoke all on public.equipment_history from anon, authenticated;
grant select on public.equipment_history to authenticated;

create or replace function public.log_equipment_history()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.equipment_history(organization_id, equipment_id, change_type, new_value, changed_by)
    values (new.organization_id, new.id, 'Added', new.status, auth.uid());
    return new;
  end if;
  if new.status is distinct from old.status then
    insert into public.equipment_history(organization_id, equipment_id, change_type, old_value, new_value, changed_by)
    values (new.organization_id, new.id, 'Status', old.status, new.status, auth.uid());
  end if;
  if new.faa_registration_number is distinct from old.faa_registration_number then
    insert into public.equipment_history(organization_id, equipment_id, change_type, old_value, new_value, changed_by)
    values (new.organization_id, new.id, 'FAA registration', old.faa_registration_number, new.faa_registration_number, auth.uid());
  end if;
  if new.serial_number is distinct from old.serial_number then
    insert into public.equipment_history(organization_id, equipment_id, change_type, old_value, new_value, changed_by)
    values (new.organization_id, new.id, 'Serial number', old.serial_number, new.serial_number, auth.uid());
  end if;
  if new.remote_id_status is distinct from old.remote_id_status then
    insert into public.equipment_history(organization_id, equipment_id, change_type, old_value, new_value, changed_by)
    values (new.organization_id, new.id, 'Remote ID', old.remote_id_status, new.remote_id_status, auth.uid());
  end if;
  if new.airworthy_confirmed is distinct from old.airworthy_confirmed then
    insert into public.equipment_history(organization_id, equipment_id, change_type, old_value, new_value, changed_by)
    values (new.organization_id, new.id, 'Airworthiness',
      case old.airworthy_confirmed when true then 'Confirmed' when false then 'Not confirmed' end,
      case new.airworthy_confirmed when true then 'Confirmed' when false then 'Not confirmed' end, auth.uid());
  end if;
  if new.aircraft_class is distinct from old.aircraft_class then
    insert into public.equipment_history(organization_id, equipment_id, change_type, old_value, new_value, changed_by)
    values (new.organization_id, new.id, 'Aircraft class', old.aircraft_class, new.aircraft_class, auth.uid());
  end if;
  return new;
end $$;

revoke all on function public.log_equipment_history() from public, anon, authenticated;

create trigger zz_log_equipment_history
  after insert or update on public.equipment
  for each row execute function public.log_equipment_history();

-- Existing equipment starts its history with its current values.
insert into public.equipment_history(organization_id, equipment_id, change_type, new_value, changed_at)
select organization_id, id, 'Added', status, created_at from public.equipment;

create table public.maintenance_intervals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  equipment_id uuid not null references public.equipment(id) on delete cascade,
  task_name text not null check (length(btrim(task_name)) between 1 and 200),
  interval_flight_hours numeric(7,1) check (interval_flight_hours is null or interval_flight_hours > 0),
  interval_flights integer check (interval_flights is null or interval_flights > 0),
  interval_days integer check (interval_days is null or interval_days > 0),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  retired_by uuid references auth.users(id) on delete set null,
  constraint maintenance_intervals_has_limit check (
    interval_flight_hours is not null or interval_flights is not null or interval_days is not null
  )
);

create index maintenance_intervals_equipment_idx on public.maintenance_intervals(equipment_id) where retired_at is null;

create table public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  equipment_id uuid not null references public.equipment(id) on delete cascade,
  interval_id uuid references public.maintenance_intervals(id) on delete restrict,
  performed_on date not null,
  description text not null check (length(btrim(description)) between 1 and 2000),
  performed_by_name text check (performed_by_name is null or length(performed_by_name) <= 200),
  aircraft_hours_at_service numeric(9,1) not null default 0,
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text,
  constraint maintenance_records_void_has_reason check (
    voided_at is null or nullif(btrim(coalesce(void_reason, '')), '') is not null
  )
);

create index maintenance_records_equipment_idx on public.maintenance_records(equipment_id, performed_on desc);
create index maintenance_records_interval_idx on public.maintenance_records(interval_id, performed_on desc) where voided_at is null;

comment on table public.maintenance_records is
  'Maintenance performed on equipment. Never edited or deleted; mistakes are voided with a reason.';

alter table public.maintenance_intervals enable row level security;
alter table public.maintenance_records enable row level security;
create policy "Members view organization maintenance intervals" on public.maintenance_intervals
  for select to authenticated using (organization_id = public.current_user_organization_id());
create policy "Members view organization maintenance records" on public.maintenance_records
  for select to authenticated using (organization_id = public.current_user_organization_id());
revoke all on public.maintenance_intervals, public.maintenance_records from anon, authenticated;
grant select on public.maintenance_intervals, public.maintenance_records to authenticated;

-- Safety Managers set intervals; a new interval replaces nothing, and retiring keeps its records.
create or replace function public.save_maintenance_interval(
  target_equipment_id uuid,
  task_name_value text,
  interval_flight_hours_value numeric default null,
  interval_flights_value integer default null,
  interval_days_value integer default null,
  notes_value text default null
) returns public.maintenance_intervals
language plpgsql security definer set search_path = pg_catalog, public as $$
declare target public.equipment; result public.maintenance_intervals;
begin
  select * into target from public.equipment
  where id = target_equipment_id and organization_id = public.current_user_organization_id();
  if target.id is null then raise exception 'Equipment not found in your organization.'; end if;
  if not public.is_organization_safety_manager(target.organization_id) then
    raise exception 'Only a Safety Manager can set maintenance intervals.';
  end if;
  if nullif(btrim(coalesce(task_name_value, '')), '') is null then raise exception 'Name the maintenance task.'; end if;
  if interval_flight_hours_value is null and interval_flights_value is null and interval_days_value is null then
    raise exception 'Set an interval in flight hours, flights, or days.';
  end if;
  insert into public.maintenance_intervals(
    organization_id, equipment_id, task_name, interval_flight_hours, interval_flights, interval_days, notes, created_by
  ) values (
    target.organization_id, target.id, btrim(task_name_value), interval_flight_hours_value, interval_flights_value,
    interval_days_value, nullif(btrim(coalesce(notes_value, '')), ''), auth.uid()
  ) returning * into result;
  return result;
end $$;

create or replace function public.retire_maintenance_interval(target_interval_id uuid)
returns public.maintenance_intervals
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.maintenance_intervals;
begin
  select * into result from public.maintenance_intervals
  where id = target_interval_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Maintenance interval not found.'; end if;
  if not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can retire maintenance intervals.';
  end if;
  if result.retired_at is not null then raise exception 'This interval is already retired.'; end if;
  update public.maintenance_intervals set retired_at = now(), retired_by = auth.uid()
  where id = target_interval_id returning * into result;
  return result;
end $$;

-- Anyone who can log flights can record maintenance. The aircraft's logged hours are stored with it.
create or replace function public.record_maintenance(
  target_equipment_id uuid,
  performed_on_value date,
  description_value text,
  target_interval_id uuid default null,
  performed_by_name_value text default null
) returns public.maintenance_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare target public.equipment; result public.maintenance_records; hours numeric;
begin
  select * into target from public.equipment
  where id = target_equipment_id and organization_id = public.current_user_organization_id();
  if target.id is null then raise exception 'Equipment not found in your organization.'; end if;
  if not public.has_organization_role(target.organization_id, array['owner','admin','safety_manager','operator']::text[]) then
    raise exception 'Your organization role cannot record maintenance.';
  end if;
  if performed_on_value is null then raise exception 'Enter the date the maintenance was done.'; end if;
  if performed_on_value > current_date + 1 then raise exception 'Maintenance cannot be recorded in the future.'; end if;
  if nullif(btrim(coalesce(description_value, '')), '') is null then raise exception 'Describe the maintenance performed.'; end if;
  if target_interval_id is not null and not exists (
    select 1 from public.maintenance_intervals where id = target_interval_id and equipment_id = target.id and retired_at is null
  ) then raise exception 'That maintenance interval is not active on this equipment.'; end if;
  select coalesce(round(sum(duration_minutes) / 60.0, 1), 0) into hours from public.job_flights
  where aircraft_equipment_id = target.id and voided_at is null and takeoff_at < (performed_on_value + 1)::timestamptz;
  insert into public.maintenance_records(
    organization_id, equipment_id, interval_id, performed_on, description, performed_by_name, aircraft_hours_at_service, recorded_by
  ) values (
    target.organization_id, target.id, target_interval_id, performed_on_value, btrim(description_value),
    nullif(btrim(coalesce(performed_by_name_value, '')), ''), hours, auth.uid()
  ) returning * into result;
  return result;
end $$;

create or replace function public.void_maintenance_record(target_record_id uuid, reason text)
returns public.maintenance_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.maintenance_records;
begin
  select * into result from public.maintenance_records
  where id = target_record_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Maintenance record not found.'; end if;
  if result.recorded_by is distinct from auth.uid() and not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only the person who recorded this maintenance or a Safety Manager can void it.';
  end if;
  if result.voided_at is not null then raise exception 'This record is already voided.'; end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Give a reason for voiding the record.'; end if;
  update public.maintenance_records set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(reason)
  where id = target_record_id returning * into result;
  return result;
end $$;

revoke all on function public.save_maintenance_interval(uuid, text, numeric, integer, integer, text) from public, anon;
revoke all on function public.retire_maintenance_interval(uuid) from public, anon;
revoke all on function public.record_maintenance(uuid, date, text, uuid, text) from public, anon;
revoke all on function public.void_maintenance_record(uuid, text) from public, anon;
grant execute on function public.save_maintenance_interval(uuid, text, numeric, integer, integer, text) to authenticated;
grant execute on function public.retire_maintenance_interval(uuid) to authenticated;
grant execute on function public.record_maintenance(uuid, date, text, uuid, text) to authenticated;
grant execute on function public.void_maintenance_record(uuid, text) to authenticated;

-- Usage since each active interval was last serviced (or since it was set, if never).
-- Flights from the service date onward count toward the next interval, which errs toward early service.
create view public.maintenance_interval_status with (security_invoker = true) as
  select i.id as interval_id, i.organization_id, i.equipment_id, i.task_name,
    i.interval_flight_hours, i.interval_flights, i.interval_days,
    last.performed_on as last_performed_on,
    coalesce(last.performed_on, i.created_at::date) as counting_from,
    coalesce(usage.flight_hours, 0) as flight_hours_since,
    coalesce(usage.flight_count, 0) as flights_since,
    (current_date - coalesce(last.performed_on, i.created_at::date)) as days_since
  from public.maintenance_intervals i
  left join lateral (
    select r.performed_on from public.maintenance_records r
    where r.interval_id = i.id and r.voided_at is null
    order by r.performed_on desc, r.recorded_at desc limit 1
  ) last on true
  left join lateral (
    select round(sum(f.duration_minutes) / 60.0, 1) as flight_hours, count(*)::int as flight_count
    from public.job_flights f
    where f.aircraft_equipment_id = i.equipment_id and f.voided_at is null
      and f.takeoff_at >= coalesce(last.performed_on::timestamptz, i.created_at)
  ) usage on true
  where i.retired_at is null;

revoke all on public.maintenance_interval_status from anon, authenticated;
grant select on public.maintenance_interval_status to authenticated;
