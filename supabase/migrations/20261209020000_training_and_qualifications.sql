-- Training log and pilot qualification tiers (Phase 2, docs/roadmap.md).
--
-- Training: a Safety Manager assigns a course, the trainee (or a Safety Manager) records its
-- completion with evidence, and a Safety Manager who is not the trainee validates it or returns
-- it. Each step is a separate, append-only history entry. A validated Part 107 recurrent
-- training record with an expiry moves the person's recurrent-training due date forward, so the
-- existing Ready to Operate gate uses it.
--
-- Qualifications: a Safety Manager grants a pilot a tier for an aircraft class, optionally with
-- a wind limit. Granting a new tier for the same class supersedes the old grant; grants are
-- revoked, never deleted. Nobody can grant their own qualification.

-- Must match trainingCategories in src/app/frontend/features/personnel/lib/training.ts.
create table public.training_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  personnel_id uuid not null references public.personnel(id) on delete restrict,
  course_name text not null check (length(btrim(course_name)) between 1 and 200),
  training_category text not null check (training_category in (
    'Part 107 recurrent', 'Aircraft type', 'Company procedures', 'Emergency procedures',
    'First aid / CPR', 'Hazmat / chemical handling', 'Other'
  )),
  aircraft_class text check (aircraft_class is null or aircraft_class in (
    'Small multirotor', 'Heavy multirotor', 'VTOL', 'Fixed-wing', 'Tethered', 'Dock-based'
  )),
  status text not null default 'Assigned' check (status in ('Assigned', 'Completed', 'Validated', 'Cancelled')),
  due_date date,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  completed_on date,
  completion_evidence text check (completion_evidence is null or length(completion_evidence) <= 2000),
  expires_on date,
  completed_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  validated_by uuid references auth.users(id) on delete set null,
  validated_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint training_records_completion_recorded check (
    status not in ('Completed', 'Validated')
    or (completed_on is not null and nullif(btrim(coalesce(completion_evidence, '')), '') is not null)
  ),
  constraint training_records_validation_recorded check (status <> 'Validated' or validated_at is not null),
  constraint training_records_expiry_after_completion check (expires_on is null or completed_on is null or expires_on > completed_on)
);

create index training_records_person_idx on public.training_records(personnel_id, status);
create index training_records_org_idx on public.training_records(organization_id, status, due_date);

create table public.training_record_events (
  id uuid primary key default gen_random_uuid(),
  training_record_id uuid not null references public.training_records(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  event text not null check (event in ('Assigned', 'Completed', 'Validated', 'Returned', 'Cancelled')),
  note text,
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index training_record_events_record_idx on public.training_record_events(training_record_id, created_at);

create table public.pilot_qualifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  personnel_id uuid not null references public.personnel(id) on delete restrict,
  aircraft_class text not null check (aircraft_class in (
    'Small multirotor', 'Heavy multirotor', 'VTOL', 'Fixed-wing', 'Tethered', 'Dock-based'
  )),
  tier text not null check (tier in ('Supervised', 'Qualified', 'Senior')),
  max_wind_mph numeric check (max_wind_mph is null or (max_wind_mph > 0 and max_wind_mph <= 100)),
  notes text check (notes is null or length(notes) <= 2000),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revoke_reason text,
  constraint pilot_qualifications_revoke_reason check (
    revoked_at is null or nullif(btrim(coalesce(revoke_reason, '')), '') is not null
  )
);
create unique index pilot_qualifications_one_active on public.pilot_qualifications(personnel_id, aircraft_class) where revoked_at is null;
create index pilot_qualifications_org_idx on public.pilot_qualifications(organization_id);

comment on column public.pilot_qualifications.tier is
  'Supervised: flies this class only with a Qualified or Senior pilot present. Qualified: flies it independently. Senior: may supervise and train others.';

alter table public.training_records enable row level security;
alter table public.training_record_events enable row level security;
alter table public.pilot_qualifications enable row level security;
create policy "Members view organization training" on public.training_records
  for select to authenticated using (organization_id = public.current_user_organization_id());
create policy "Members view organization training history" on public.training_record_events
  for select to authenticated using (organization_id = public.current_user_organization_id());
create policy "Members view organization qualifications" on public.pilot_qualifications
  for select to authenticated using (organization_id = public.current_user_organization_id());
revoke all on public.training_records, public.training_record_events, public.pilot_qualifications from anon, authenticated;
grant select on public.training_records, public.training_record_events, public.pilot_qualifications to authenticated;

create or replace function public.log_training_event(target public.training_records, event_value text, note_value text)
returns void language sql security definer set search_path = pg_catalog, public as $$
  insert into public.training_record_events(training_record_id, organization_id, event, note, actor_user_id)
  values (target.id, target.organization_id, event_value, nullif(btrim(coalesce(note_value, '')), ''), auth.uid())
$$;
revoke all on function public.log_training_event(public.training_records, text, text) from public, anon, authenticated;

create or replace function public.assign_training(
  target_personnel_id uuid,
  course_name_value text,
  training_category_value text,
  due_date_value date default null,
  aircraft_class_value text default null,
  note text default null
) returns public.training_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  org_id uuid := public.current_user_organization_id();
  result public.training_records;
begin
  if org_id is null or not public.is_organization_safety_manager(org_id) then
    raise exception 'Only a Safety Manager can assign training.';
  end if;
  if not exists (select 1 from public.personnel where id = target_personnel_id and organization_id = org_id and archived_at is null) then
    raise exception 'Choose someone from your active personnel.';
  end if;
  if nullif(btrim(coalesce(course_name_value, '')), '') is null then raise exception 'Name the training.'; end if;
  insert into public.training_records(organization_id, personnel_id, course_name, training_category, aircraft_class, due_date, assigned_by)
  values (org_id, target_personnel_id, btrim(course_name_value), training_category_value, aircraft_class_value, due_date_value, auth.uid())
  returning * into result;
  perform public.log_training_event(result, 'Assigned', note);
  return result;
end $$;

-- The trainee or a Safety Manager records completion with evidence.
create or replace function public.complete_training(
  target_record_id uuid,
  completed_on_value date,
  evidence text,
  expires_on_value date default null
) returns public.training_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  result public.training_records;
  is_trainee boolean;
begin
  select * into result from public.training_records
  where id = target_record_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Training record not found.'; end if;
  is_trainee := exists (select 1 from public.personnel where id = result.personnel_id and user_id = auth.uid());
  if not is_trainee and not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only the trainee or a Safety Manager can record completion.';
  end if;
  if result.status <> 'Assigned' then raise exception 'This training is already %.', lower(result.status); end if;
  if completed_on_value is null or completed_on_value > current_date + 1 then raise exception 'Enter the date the training was completed.'; end if;
  if nullif(btrim(coalesce(evidence, '')), '') is null then raise exception 'Describe the completion evidence, such as a certificate number or instructor.'; end if;
  if expires_on_value is not null and expires_on_value <= completed_on_value then raise exception 'The expiry must be after the completion date.'; end if;
  update public.training_records set status = 'Completed', completed_on = completed_on_value,
    completion_evidence = btrim(evidence), expires_on = expires_on_value,
    completed_by = auth.uid(), completed_at = now(), updated_at = now()
  where id = target_record_id returning * into result;
  perform public.log_training_event(result, 'Completed', evidence);
  return result;
end $$;

-- A Safety Manager who is not the trainee validates the completion or returns it.
create or replace function public.validate_training(target_record_id uuid, accepted boolean, note text default null)
returns public.training_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.training_records;
begin
  select * into result from public.training_records
  where id = target_record_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can validate training.';
  end if;
  if exists (select 1 from public.personnel where id = result.personnel_id and user_id = auth.uid()) then
    raise exception 'Training must be validated by someone other than the trainee.';
  end if;
  if result.status <> 'Completed' then raise exception 'Only completed training can be validated.'; end if;
  if accepted then
    update public.training_records set status = 'Validated', validated_by = auth.uid(), validated_at = now(), updated_at = now()
    where id = target_record_id returning * into result;
    perform public.log_training_event(result, 'Validated', note);
    if result.training_category = 'Part 107 recurrent' and result.expires_on is not null then
      update public.personnel set part_107_expiration_date = greatest(coalesce(part_107_expiration_date, result.expires_on), result.expires_on), updated_at = now()
      where id = result.personnel_id;
    end if;
  else
    if nullif(btrim(coalesce(note, '')), '') is null then raise exception 'Explain what is missing before returning the training.'; end if;
    update public.training_records set status = 'Assigned', completed_on = null, completion_evidence = null, expires_on = null,
      completed_by = null, completed_at = null, updated_at = now()
    where id = target_record_id returning * into result;
    perform public.log_training_event(result, 'Returned', note);
  end if;
  return result;
end $$;

create or replace function public.cancel_training(target_record_id uuid, reason text)
returns public.training_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.training_records;
begin
  select * into result from public.training_records
  where id = target_record_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can cancel training.';
  end if;
  if result.status in ('Validated', 'Cancelled') then raise exception 'This training is already %.', lower(result.status); end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Give a reason for cancelling.'; end if;
  update public.training_records set status = 'Cancelled', cancelled_at = now(), updated_at = now()
  where id = target_record_id returning * into result;
  perform public.log_training_event(result, 'Cancelled', reason);
  return result;
end $$;

create or replace function public.grant_pilot_qualification(
  target_personnel_id uuid,
  aircraft_class_value text,
  tier_value text,
  max_wind_mph_value numeric default null,
  notes_value text default null
) returns public.pilot_qualifications
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  org_id uuid := public.current_user_organization_id();
  result public.pilot_qualifications;
begin
  if org_id is null or not public.is_organization_safety_manager(org_id) then
    raise exception 'Only a Safety Manager can grant qualifications.';
  end if;
  if not exists (select 1 from public.personnel where id = target_personnel_id and organization_id = org_id and archived_at is null) then
    raise exception 'Choose someone from your active personnel.';
  end if;
  if exists (select 1 from public.personnel where id = target_personnel_id and user_id = auth.uid()) then
    raise exception 'You cannot grant your own qualification.';
  end if;
  update public.pilot_qualifications set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'Superseded by a new grant'
  where personnel_id = target_personnel_id and aircraft_class = aircraft_class_value and revoked_at is null;
  insert into public.pilot_qualifications(organization_id, personnel_id, aircraft_class, tier, max_wind_mph, notes, granted_by)
  values (org_id, target_personnel_id, aircraft_class_value, tier_value, max_wind_mph_value, nullif(btrim(coalesce(notes_value, '')), ''), auth.uid())
  returning * into result;
  return result;
end $$;

create or replace function public.revoke_pilot_qualification(target_qualification_id uuid, reason text)
returns public.pilot_qualifications
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.pilot_qualifications;
begin
  select * into result from public.pilot_qualifications
  where id = target_qualification_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can revoke qualifications.';
  end if;
  if result.revoked_at is not null then raise exception 'This qualification is already revoked.'; end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Give a reason for revoking.'; end if;
  update public.pilot_qualifications set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = btrim(reason)
  where id = target_qualification_id returning * into result;
  return result;
end $$;

revoke all on function public.assign_training(uuid, text, text, date, text, text) from public, anon;
revoke all on function public.complete_training(uuid, date, text, date) from public, anon;
revoke all on function public.validate_training(uuid, boolean, text) from public, anon;
revoke all on function public.cancel_training(uuid, text) from public, anon;
revoke all on function public.grant_pilot_qualification(uuid, text, text, numeric, text) from public, anon;
revoke all on function public.revoke_pilot_qualification(uuid, text) from public, anon;
grant execute on function public.assign_training(uuid, text, text, date, text, text) to authenticated;
grant execute on function public.complete_training(uuid, date, text, date) to authenticated;
grant execute on function public.validate_training(uuid, boolean, text) to authenticated;
grant execute on function public.cancel_training(uuid, text) to authenticated;
grant execute on function public.grant_pilot_qualification(uuid, text, text, numeric, text) to authenticated;
grant execute on function public.revoke_pilot_qualification(uuid, text) to authenticated;
