-- Waiver, COA, and permit register, plus insurance certificates (Phase 3, docs/roadmap.md).
--
-- An operating authorization records its reference number, issuer, conditions, the dates it is in
-- effect, and optionally the pilots and aircraft it approves. Jobs link the authorizations they
-- rely on. Ready to Operate then requires every linked authorization to be in effect today, the
-- assigned RPIC to be approved on it, and every assigned drone to be approved on it, when the
-- authorization lists pilots or aircraft. Jobs with no linked authorization are unaffected.
--
-- Insurance policies record carrier, policy number, coverage, limits, and dates, with the clients
-- named as additional insureds. Insurance is shown on jobs and in the packet; it does not block
-- Ready to Operate.

create sequence if not exists public.operating_authorization_number_seq;

create table public.operating_authorizations (
  id uuid primary key default gen_random_uuid(),
  register_number bigint not null default nextval('public.operating_authorization_number_seq') unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- Must match authorizationTypes in src/app/frontend/features/compliance/lib/authorizations.ts.
  authorization_type text not null check (authorization_type in (
    'Part 107 waiver', 'Airspace authorization', 'COA', 'Section 44807 exemption', 'Agency or landowner permit', 'Other'
  )),
  reference_number text not null check (length(btrim(reference_number)) between 1 and 120),
  title text not null check (length(btrim(title)) between 1 and 200),
  issued_by text check (issued_by is null or length(issued_by) <= 200),
  waived_regulations text check (waived_regulations is null or length(waived_regulations) <= 500),
  conditions text check (conditions is null or length(conditions) <= 4000),
  effective_on date not null,
  expires_on date,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revoke_reason text,
  constraint operating_authorizations_dates check (expires_on is null or expires_on >= effective_on),
  constraint operating_authorizations_revoke_reason check (
    revoked_at is null or nullif(btrim(coalesce(revoke_reason, '')), '') is not null
  )
);

create table public.operating_authorization_pilots (
  authorization_id uuid not null references public.operating_authorizations(id) on delete cascade,
  personnel_id uuid not null references public.personnel(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  primary key (authorization_id, personnel_id)
);

create table public.operating_authorization_aircraft (
  authorization_id uuid not null references public.operating_authorizations(id) on delete cascade,
  equipment_id uuid not null references public.equipment(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  primary key (authorization_id, equipment_id)
);

create table public.job_authorizations (
  job_id uuid not null references public.jobs(id) on delete cascade,
  authorization_id uuid not null references public.operating_authorizations(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  linked_by uuid references auth.users(id) on delete set null,
  linked_at timestamptz not null default now(),
  primary key (job_id, authorization_id)
);

create index operating_authorizations_org_idx on public.operating_authorizations(organization_id, expires_on);
create index job_authorizations_authorization_idx on public.job_authorizations(authorization_id);

create table public.insurance_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- Must match coverageTypes in src/app/frontend/features/compliance/lib/authorizations.ts.
  coverage_type text not null check (coverage_type in (
    'Aviation liability', 'General liability', 'Hull / physical damage', 'Pollution / chemical liability', 'Workers compensation', 'Other'
  )),
  carrier text not null check (length(btrim(carrier)) between 1 and 200),
  policy_number text not null check (length(btrim(policy_number)) between 1 and 120),
  per_occurrence_limit numeric(14,2) check (per_occurrence_limit is null or per_occurrence_limit >= 0),
  aggregate_limit numeric(14,2) check (aggregate_limit is null or aggregate_limit >= 0),
  effective_on date not null,
  expires_on date not null,
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint insurance_policies_dates check (expires_on >= effective_on)
);

create table public.insurance_additional_insureds (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.insurance_policies(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_name text not null check (length(btrim(client_name)) between 1 and 200),
  endorsement_reference text check (endorsement_reference is null or length(endorsement_reference) <= 200),
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references auth.users(id) on delete set null
);

create index insurance_policies_org_idx on public.insurance_policies(organization_id, expires_on) where archived_at is null;
create index insurance_additional_insureds_policy_idx on public.insurance_additional_insureds(policy_id) where removed_at is null;

do $$
declare t text;
begin
  foreach t in array array['operating_authorizations', 'operating_authorization_pilots', 'operating_authorization_aircraft',
    'job_authorizations', 'insurance_policies', 'insurance_additional_insureds'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "Members view organization rows" on public.%I for select to authenticated using (organization_id = public.current_user_organization_id())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
revoke all on sequence public.operating_authorization_number_seq from anon, authenticated;

-- Creates (target_authorization_id null) or updates an authorization and replaces its pilot and aircraft lists.
-- Jobs relying on it have their Ready to Operate marked stale.
create or replace function public.save_operating_authorization(
  target_authorization_id uuid,
  authorization_type_value text,
  reference_number_value text,
  title_value text,
  effective_on_value date,
  expires_on_value date default null,
  issued_by_value text default null,
  waived_regulations_value text default null,
  conditions_value text default null,
  pilot_ids uuid[] default '{}',
  aircraft_ids uuid[] default '{}'
) returns public.operating_authorizations
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.operating_authorizations; linked_job uuid;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can maintain the authorization register.';
  end if;
  if nullif(btrim(coalesce(reference_number_value, '')), '') is null then raise exception 'Enter the authorization or waiver number.'; end if;
  if nullif(btrim(coalesce(title_value, '')), '') is null then raise exception 'Give the authorization a short title.'; end if;
  if effective_on_value is null then raise exception 'Enter the date the authorization takes effect.'; end if;
  if expires_on_value is not null and expires_on_value < effective_on_value then raise exception 'The expiry date must be on or after the effective date.'; end if;
  if exists (select 1 from unnest(coalesce(pilot_ids, '{}')) p where not exists (select 1 from public.personnel where id = p and organization_id = org)) then
    raise exception 'Approved pilots must come from your personnel.';
  end if;
  if exists (select 1 from unnest(coalesce(aircraft_ids, '{}')) a where not exists (select 1 from public.equipment where id = a and organization_id = org and equipment_type = 'Drone')) then
    raise exception 'Approved aircraft must be drones in your equipment.';
  end if;

  if target_authorization_id is null then
    insert into public.operating_authorizations(
      organization_id, authorization_type, reference_number, title, issued_by, waived_regulations, conditions,
      effective_on, expires_on, created_by, updated_by
    ) values (
      org, authorization_type_value, btrim(reference_number_value), btrim(title_value), nullif(btrim(coalesce(issued_by_value, '')), ''),
      nullif(btrim(coalesce(waived_regulations_value, '')), ''), nullif(btrim(coalesce(conditions_value, '')), ''),
      effective_on_value, expires_on_value, auth.uid(), auth.uid()
    ) returning * into result;
  else
    update public.operating_authorizations set
      authorization_type = authorization_type_value, reference_number = btrim(reference_number_value), title = btrim(title_value),
      issued_by = nullif(btrim(coalesce(issued_by_value, '')), ''), waived_regulations = nullif(btrim(coalesce(waived_regulations_value, '')), ''),
      conditions = nullif(btrim(coalesce(conditions_value, '')), ''), effective_on = effective_on_value, expires_on = expires_on_value,
      updated_by = auth.uid(), updated_at = now()
    where id = target_authorization_id and organization_id = org and revoked_at is null
    returning * into result;
    if result.id is null then raise exception 'Authorization not found, or it has been revoked.'; end if;
    delete from public.operating_authorization_pilots where authorization_id = result.id;
    delete from public.operating_authorization_aircraft where authorization_id = result.id;
    for linked_job in select job_id from public.job_authorizations where authorization_id = result.id loop
      perform public.mark_job_operation_readiness_stale(linked_job, 'A linked authorization changed');
    end loop;
  end if;

  insert into public.operating_authorization_pilots(authorization_id, personnel_id, organization_id)
  select distinct result.id, p, org from unnest(coalesce(pilot_ids, '{}')) p;
  insert into public.operating_authorization_aircraft(authorization_id, equipment_id, organization_id)
  select distinct result.id, a, org from unnest(coalesce(aircraft_ids, '{}')) a;
  return result;
end $$;

create or replace function public.revoke_operating_authorization(target_authorization_id uuid, reason text)
returns public.operating_authorizations
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.operating_authorizations; linked_job uuid;
begin
  select * into result from public.operating_authorizations
  where id = target_authorization_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Authorization not found.'; end if;
  if not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can maintain the authorization register.';
  end if;
  if result.revoked_at is not null then raise exception 'This authorization is already revoked.'; end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Give a reason, such as surrendered, superseded, or entered in error.'; end if;
  update public.operating_authorizations set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = btrim(reason)
  where id = target_authorization_id returning * into result;
  for linked_job in select job_id from public.job_authorizations where authorization_id = result.id loop
    perform public.mark_job_operation_readiness_stale(linked_job, 'A linked authorization was revoked');
  end loop;
  return result;
end $$;

create or replace function public.set_job_authorization(target_job_id uuid, target_authorization_id uuid, linked boolean)
returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare target_job public.jobs;
begin
  select * into target_job from public.jobs where id = target_job_id and organization_id = public.current_user_organization_id();
  if target_job.id is null then raise exception 'Job not found in your organization.'; end if;
  if not public.has_organization_role(target_job.organization_id, array['owner','admin','safety_manager','operator']::text[]) then
    raise exception 'Your organization role cannot change job authorizations.';
  end if;
  if linked then
    if not exists (
      select 1 from public.operating_authorizations
      where id = target_authorization_id and organization_id = target_job.organization_id and revoked_at is null
    ) then raise exception 'That authorization is not active in your register.'; end if;
    insert into public.job_authorizations(job_id, authorization_id, organization_id, linked_by)
    values (target_job.id, target_authorization_id, target_job.organization_id, auth.uid())
    on conflict do nothing;
  else
    delete from public.job_authorizations where job_id = target_job.id and authorization_id = target_authorization_id;
  end if;
  perform public.mark_job_operation_readiness_stale(target_job.id, 'Job authorizations changed');
end $$;

create or replace function public.save_insurance_policy(
  target_policy_id uuid,
  coverage_type_value text,
  carrier_value text,
  policy_number_value text,
  effective_on_value date,
  expires_on_value date,
  per_occurrence_limit_value numeric default null,
  aggregate_limit_value numeric default null,
  notes_value text default null
) returns public.insurance_policies
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.insurance_policies;
begin
  if org is null or not public.has_organization_role(org, array['owner','admin','safety_manager']::text[]) then
    raise exception 'Only an owner, admin, or Safety Manager can maintain insurance records.';
  end if;
  if nullif(btrim(coalesce(carrier_value, '')), '') is null then raise exception 'Enter the insurance carrier.'; end if;
  if nullif(btrim(coalesce(policy_number_value, '')), '') is null then raise exception 'Enter the policy number.'; end if;
  if effective_on_value is null or expires_on_value is null then raise exception 'Enter the policy period.'; end if;
  if expires_on_value < effective_on_value then raise exception 'The expiry date must be on or after the effective date.'; end if;
  if target_policy_id is null then
    insert into public.insurance_policies(
      organization_id, coverage_type, carrier, policy_number, per_occurrence_limit, aggregate_limit,
      effective_on, expires_on, notes, created_by, updated_by
    ) values (
      org, coverage_type_value, btrim(carrier_value), btrim(policy_number_value), per_occurrence_limit_value, aggregate_limit_value,
      effective_on_value, expires_on_value, nullif(btrim(coalesce(notes_value, '')), ''), auth.uid(), auth.uid()
    ) returning * into result;
  else
    update public.insurance_policies set
      coverage_type = coverage_type_value, carrier = btrim(carrier_value), policy_number = btrim(policy_number_value),
      per_occurrence_limit = per_occurrence_limit_value, aggregate_limit = aggregate_limit_value,
      effective_on = effective_on_value, expires_on = expires_on_value, notes = nullif(btrim(coalesce(notes_value, '')), ''),
      updated_by = auth.uid(), updated_at = now()
    where id = target_policy_id and organization_id = org and archived_at is null
    returning * into result;
    if result.id is null then raise exception 'Policy not found, or it has been archived.'; end if;
  end if;
  return result;
end $$;

create or replace function public.archive_insurance_policy(target_policy_id uuid)
returns public.insurance_policies
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.insurance_policies;
begin
  select * into result from public.insurance_policies
  where id = target_policy_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Policy not found.'; end if;
  if not public.has_organization_role(result.organization_id, array['owner','admin','safety_manager']::text[]) then
    raise exception 'Only an owner, admin, or Safety Manager can maintain insurance records.';
  end if;
  update public.insurance_policies set archived_at = coalesce(archived_at, now()), updated_by = auth.uid(), updated_at = now()
  where id = target_policy_id returning * into result;
  return result;
end $$;

create or replace function public.set_additional_insured(
  target_policy_id uuid,
  client_name_value text,
  endorsement_reference_value text default null,
  target_entry_id uuid default null
) returns public.insurance_additional_insureds
language plpgsql security definer set search_path = pg_catalog, public as $$
declare policy public.insurance_policies; result public.insurance_additional_insureds;
begin
  select * into policy from public.insurance_policies
  where id = target_policy_id and organization_id = public.current_user_organization_id();
  if policy.id is null then raise exception 'Policy not found.'; end if;
  if not public.has_organization_role(policy.organization_id, array['owner','admin','safety_manager']::text[]) then
    raise exception 'Only an owner, admin, or Safety Manager can maintain insurance records.';
  end if;
  -- With an entry id, the call removes that additional insured; the row is kept with its removal date.
  if target_entry_id is not null then
    update public.insurance_additional_insureds set removed_at = now(), removed_by = auth.uid()
    where id = target_entry_id and policy_id = policy.id and removed_at is null returning * into result;
    if result.id is null then raise exception 'Additional insured not found on this policy.'; end if;
    return result;
  end if;
  if nullif(btrim(coalesce(client_name_value, '')), '') is null then raise exception 'Enter the client named as additional insured.'; end if;
  insert into public.insurance_additional_insureds(policy_id, organization_id, client_name, endorsement_reference, added_by)
  values (policy.id, policy.organization_id, btrim(client_name_value), nullif(btrim(coalesce(endorsement_reference_value, '')), ''), auth.uid())
  returning * into result;
  return result;
end $$;

revoke all on function public.save_operating_authorization(uuid, text, text, text, date, date, text, text, text, uuid[], uuid[]) from public, anon;
revoke all on function public.revoke_operating_authorization(uuid, text) from public, anon;
revoke all on function public.set_job_authorization(uuid, uuid, boolean) from public, anon;
revoke all on function public.save_insurance_policy(uuid, text, text, text, date, date, numeric, numeric, text) from public, anon;
revoke all on function public.archive_insurance_policy(uuid) from public, anon;
revoke all on function public.set_additional_insured(uuid, text, text, uuid) from public, anon;
grant execute on function public.save_operating_authorization(uuid, text, text, text, date, date, text, text, text, uuid[], uuid[]) to authenticated;
grant execute on function public.revoke_operating_authorization(uuid, text) to authenticated;
grant execute on function public.set_job_authorization(uuid, uuid, boolean) to authenticated;
grant execute on function public.save_insurance_policy(uuid, text, text, text, date, date, numeric, numeric, text) to authenticated;
grant execute on function public.archive_insurance_policy(uuid) to authenticated;
grant execute on function public.set_additional_insured(uuid, text, text, uuid) to authenticated;

-- Ready to Operate checks every authorization the job relies on.
create or replace function public.z_enforce_authorization_readiness()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare problem text;
begin
  -- Only a fresh approval is checked; marking an approval stale must always succeed.
  if new.approved_at is null or not coalesce(new.fitness_for_duty_confirmed, false) or coalesce(new.approval_stale, false) then return new; end if;

  select a.reference_number || case
      when a.revoked_at is not null then ' has been revoked'
      when a.effective_on > current_date then ' is not in effect until ' || a.effective_on
      else ' expired on ' || a.expires_on end
  into problem
  from public.job_authorizations ja join public.operating_authorizations a on a.id = ja.authorization_id
  where ja.job_id = new.job_id
    and (a.revoked_at is not null or a.effective_on > current_date or (a.expires_on is not null and a.expires_on < current_date))
  order by a.reference_number limit 1;
  if problem is not null then raise exception 'Authorization %. Unlink it from the job or update the register.', problem; end if;

  select a.reference_number into problem
  from public.job_authorizations ja join public.operating_authorizations a on a.id = ja.authorization_id
  where ja.job_id = new.job_id
    and exists (select 1 from public.operating_authorization_pilots p where p.authorization_id = a.id)
    and not exists (select 1 from public.operating_authorization_pilots p where p.authorization_id = a.id and p.personnel_id = new.rpic_personnel_id)
  order by a.reference_number limit 1;
  if problem is not null then raise exception 'The assigned RPIC is not an approved pilot on authorization %.', problem; end if;

  select e.name || ' is not an approved aircraft on authorization ' || a.reference_number into problem
  from public.job_authorizations ja
  join public.operating_authorizations a on a.id = ja.authorization_id
  join public.job_equipment je on je.job_id = ja.job_id
  join public.equipment e on e.id = je.equipment_id and e.equipment_type = 'Drone'
  where ja.job_id = new.job_id
    and exists (select 1 from public.operating_authorization_aircraft x where x.authorization_id = a.id)
    and not exists (select 1 from public.operating_authorization_aircraft x where x.authorization_id = a.id and x.equipment_id = e.id)
  order by a.reference_number, e.name limit 1;
  if problem is not null then raise exception '%.', problem; end if;

  return new;
end $$;

revoke all on function public.z_enforce_authorization_readiness() from public, anon, authenticated;

create trigger zz_enforce_authorization_readiness
  before insert or update on public.job_operation_readiness
  for each row execute function public.z_enforce_authorization_readiness();

-- Fix: the regulatory readiness trigger re-ran its checks when an approval was only being marked stale,
-- so a change that should mark Ready to Operate stale (an aircraft edit, a revoked authorization) failed
-- instead whenever the job no longer passed. Recreated from 20261031000000_part107_operational_compliance_gates.sql
-- with only the stale early return added.
create or replace function public.z_enforce_regulatory_readiness()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  target_jha public.jha_assessments;
  blocked_equipment text;
begin
  -- Marking an approval stale must always succeed, even when the job no longer passes these checks.
  if new.approved_at is null or not coalesce(new.fitness_for_duty_confirmed, false) or coalesce(new.approval_stale, false) then return new; end if;

  select * into target_jha from public.jha_assessments where job_id = new.job_id;
  if target_jha.id is null or target_jha.status <> 'Complete' then
    raise exception 'Complete the JHA before Ready to Operate.';
  end if;
  if target_jha.visibility_distance_sm is null or target_jha.visibility_distance_sm < 3
    or target_jha.cloud_clearance_below_ft is null or target_jha.cloud_clearance_below_ft < 500
    or target_jha.cloud_horizontal_distance_ft is null or target_jha.cloud_horizontal_distance_ft < 2000
    or target_jha.wind_speed is null then
    raise exception 'The operation does not meet the recorded Part 107 visibility and cloud-clearance minimums.';
  end if;
  if (target_jha.faa_airspace_class in ('B', 'C', 'D')
      or (target_jha.faa_airspace_class = 'E' and coalesce(target_jha.additional_authorization_required, '') = 'Yes'))
    and (coalesce(target_jha.atc_authorization_status, '') <> 'Approved'
      or nullif(btrim(coalesce(target_jha.atc_authorization_reference, '')), '') is null
      or (target_jha.atc_authorization_expires_at is not null and target_jha.atc_authorization_expires_at < coalesce(target_jha.job_date, current_date))) then
    raise exception 'Prior ATC authorization is required for this controlled airspace operation. Record the approved authorization and reference.';
  end if;

  select e.name into blocked_equipment
  from public.job_equipment je
  join public.equipment e on e.id = je.equipment_id
  where je.job_id = new.job_id and e.equipment_type = 'Drone'
    and (e.airworthy_confirmed is distinct from true
      or e.remote_id_status is null
      or (e.maximum_wind_speed_mph is not null and target_jha.wind_speed > e.maximum_wind_speed_mph))
  order by e.name
  limit 1;
  if blocked_equipment is not null then
    raise exception '% needs an airworthiness confirmation and Remote ID determination, and the recorded wind must be within its manufacturer limit before flight.', blocked_equipment;
  end if;

  return new;
end
$function$;
