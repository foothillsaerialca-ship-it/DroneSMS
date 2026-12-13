-- File purpose: Links personnel records to the logins of the people they describe, and makes the RPIC and
-- Safety Manager sign-off checks refuse when the assigned person's record has no linked login.
--   * link_my_personnel_records(): called by the app when someone signs in. It links unlinked personnel records
--     whose email matches the caller's confirmed login email, in organizations where the caller is an active member.
--   * protect_personnel_identity_binding(): changing a linked record's email now removes its login link, so a
--     record can't keep pointing at a login that no longer matches it.
--   * accept_operational_jha_as_rpic, review_operational_jha_as_safety_manager, confirm_job_ready_to_operate:
--     compared the linked login with "<>", which lets any caller through when the record has no login (NULL).
--     They now use IS DISTINCT FROM and explain how to link when the record is unlinked. The RPIC and Safety
--     Manager functions also now require the caller to be a member of the job's organization.
-- Fallback/error behavior: Linking is best-effort and returns how many records it linked. It skips an
-- organization where the caller is already linked or where more than one unlinked record shares the email,
-- rather than guessing. Accounts without a confirmed email are never linked.
-- Known limitation: A crew member's record must carry the email they sign in with; owners fix mismatches by
-- editing the record's email, after which the next sign-in links it.

create or replace function public.link_my_personnel_records()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  caller uuid := auth.uid();
  verified_email text;
  linked_count integer := 0;
begin
  if caller is null then return 0; end if;

  -- Trust only a confirmed address from the account record, not the email claim in the session token.
  select lower(btrim(u.email)) into verified_email
  from auth.users u
  where u.id = caller and u.email_confirmed_at is not null;
  if coalesce(verified_email, '') = '' then return 0; end if;

  perform set_config('app.personnel_identity_write', 'on', true);

  with candidates as (
    select p.id, count(*) over (partition by p.organization_id) as matches_in_org
    from public.personnel p
    where p.user_id is null
      and p.archived_at is null
      and lower(btrim(p.email)) = verified_email
      and public.is_organization_member(p.organization_id)
      and not exists (
        select 1 from public.personnel already
        where already.organization_id = p.organization_id and already.user_id = caller
      )
  )
  update public.personnel p
  set user_id = caller, updated_at = now()
  from candidates c
  where p.id = c.id and c.matches_in_org = 1;
  get diagnostics linked_count = row_count;

  perform set_config('app.personnel_identity_write', 'off', true);
  return linked_count;
end
$$;

comment on function public.link_my_personnel_records() is
  'Links the caller''s confirmed login to unlinked personnel records with the same email in organizations they belong to. Returns the number linked.';
revoke all on function public.link_my_personnel_records() from public, anon;
grant execute on function public.link_my_personnel_records() to authenticated;

create or replace function public.protect_personnel_identity_binding()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.user_id is distinct from old.user_id
     and current_setting('app.personnel_identity_write', true) is distinct from 'on' then
    raise exception 'Personnel account identity must be changed through the verified claim workflow.';
  end if;
  -- A link is proof that the record's email belongs to that login. A new email breaks that proof.
  -- guard_personnel_user_link runs before this trigger (triggers fire in name order), so it sees the user's
  -- own update, not this reset.
  if old.user_id is not null
     and lower(btrim(coalesce(new.email, ''))) is distinct from lower(btrim(coalesce(old.email, ''))) then
    new.user_id := null;
  end if;
  new.organization_id := old.organization_id;
  new.created_by_user_id := old.created_by_user_id;
  return new;
end
$$;

create or replace function public.accept_operational_jha_as_rpic(p_job_id uuid)
returns public.jha_assessments language plpgsql security definer set search_path = pg_catalog, public as $$
declare accepting_rpic public.personnel; result public.jha_assessments;
begin
  select p.* into accepting_rpic from public.job_personnel jp
  join public.personnel p on p.id = jp.personnel_id and p.organization_id = jp.organization_id
  where jp.job_id = p_job_id and jp.assigned_role = 'RPIC' and p.status = 'Active'
  order by jp.created_at limit 1;
  if not public.is_organization_member((select j.organization_id from public.jobs j where j.id = p_job_id)) then raise exception 'Job not found in your organization.'; end if;
  if accepting_rpic.id is null then raise exception 'RPIC not assigned to this job.'; end if;
  if accepting_rpic.user_id is null then raise exception '% is not linked to a login yet. They need to sign in with the email on their personnel record before accepting.', accepting_rpic.full_name; end if;
  if accepting_rpic.user_id is distinct from auth.uid() then raise exception 'Only the assigned RPIC can complete this acceptance.'; end if;
  update public.jha_assessments set rpic_personnel_id = accepting_rpic.id,
    rpic_user_id = auth.uid(), rpic_name = accepting_rpic.full_name,
    rpic_accepted_at = now(), rpic_acceptance_stale = false, rpic_role_label = 'RPIC', updated_at = now()
  where job_id = p_job_id and organization_id = accepting_rpic.organization_id returning * into result;
  if result.id is null then raise exception 'Save the Operational JHA before accepting it.'; end if;
  return result;
end; $$;

create or replace function public.review_operational_jha_as_safety_manager(p_job_id uuid)
returns public.jha_assessments language plpgsql security definer set search_path = pg_catalog, public as $$
declare reviewer public.personnel; result public.jha_assessments;
begin
  select p.* into reviewer from public.organization_safety_designations d
  join public.jobs j on j.organization_id = d.organization_id
  join public.personnel p on p.id = d.personnel_id and p.organization_id = d.organization_id
  where j.id = p_job_id and p.status = 'Active';
  if not public.is_organization_member((select j.organization_id from public.jobs j where j.id = p_job_id)) then raise exception 'Job not found in your organization.'; end if;
  if reviewer.id is null then raise exception 'Safety Manager not designated. Configure a Safety Manager in SMS.'; end if;
  if reviewer.user_id is null then raise exception '% is not linked to a login yet. They need to sign in with the email on their personnel record before reviewing.', reviewer.full_name; end if;
  if reviewer.user_id is distinct from auth.uid() then raise exception 'Only the designated Safety Manager can complete this review.'; end if;
  update public.jha_assessments set safety_manager_personnel_id = reviewer.id,
    safety_manager_user_id = auth.uid(), safety_manager_name = reviewer.full_name,
    safety_manager_reviewed_at = now(), safety_manager_review_stale = false,
    safety_manager_role_label = case when exists (select 1 from public.job_personnel jp where jp.job_id = p_job_id and jp.personnel_id = reviewer.id and jp.assigned_role = 'RPIC') then 'Safety Manager / RPIC' else 'Safety Manager' end, updated_at = now()
  where job_id = p_job_id and organization_id = reviewer.organization_id returning * into result;
  if result.id is null then raise exception 'Save the Operational JHA before reviewing it.'; end if;
  return result;
end; $$;

create or replace function public.confirm_job_ready_to_operate(target_job_id uuid, fitness_confirmed boolean)
returns public.job_operation_readiness
language plpgsql security definer set search_path = pg_catalog, public as $$
declare target_job public.jobs; jha public.jha_assessments; preflight public.preflight_checklists; assigned_rpic public.personnel; result public.job_operation_readiness; blocked text;
begin
  select * into target_job from public.jobs where id=target_job_id and organization_id=public.current_user_organization_id(); if not found then raise exception 'Job not found in your organization.'; end if;
  select p.* into assigned_rpic from public.job_personnel jp join public.personnel p on p.id=jp.personnel_id and p.organization_id=jp.organization_id where jp.job_id=target_job_id and jp.assigned_role='RPIC' and p.status='Active' order by jp.created_at limit 1;
  if assigned_rpic.id is null then raise exception 'Assign an active RPIC before recording readiness.'; end if; if assigned_rpic.user_id is null then raise exception '% is not linked to a login yet. They need to sign in with the email on their personnel record before recording Ready to Operate.', assigned_rpic.full_name; end if;
  if assigned_rpic.user_id is distinct from auth.uid() then raise exception 'Only the assigned RPIC can record Ready to Operate.'; end if;
  if not fitness_confirmed then insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at,approval_stale,stale_at,stale_reason) values(target_job_id,target_job.organization_id,assigned_rpic.id,auth.uid(),false,null,false,null,null) on conflict(job_id) do update set rpic_personnel_id=excluded.rpic_personnel_id,approved_by_user_id=excluded.approved_by_user_id,fitness_for_duty_confirmed=false,approved_at=null,approval_stale=false,stale_at=null,stale_reason=null,updated_at=now() returning * into result; return result; end if;
  select * into jha from public.jha_assessments where job_id=target_job_id; if jha.id is null or jha.status<>'Complete' then raise exception 'Complete the JHA before Ready to Operate.'; end if;
  if jha.safety_manager_reviewed_at is null or jha.safety_manager_review_stale then raise exception 'Current Safety Manager Review is required.'; end if; if jha.rpic_accepted_at is null or jha.rpic_acceptance_stale or jha.rpic_personnel_id<>assigned_rpic.id then raise exception 'Current acceptance by the assigned RPIC is required.'; end if; if not jha.controls_in_place then raise exception 'Confirm required controls are in place.'; end if;
  select * into preflight from public.preflight_checklists where job_id=target_job_id; if preflight.id is null or preflight.status<>'Complete' or not public.preflight_states_allow_completion(preflight.checklist_states) then raise exception 'Complete the pre-flight checklist.'; end if;
  if target_job.crew_acknowledgment_required_at is not null and exists(select 1 from public.job_personnel a join public.personnel p on p.id=a.personnel_id where a.job_id=target_job_id and a.assigned_role in ('Pilot','Visual Observer','Payload Operator','Ground Crew') and p.status<>'Inactive' and not exists(select 1 from public.crew_briefing_acknowledgments c where c.assignment_id=a.id and c.assigned_role=a.assigned_role and c.briefing_version=jha.briefing_version and c.status in ('Acknowledged','Manual Field Briefing'))) then raise exception 'Every assigned non-RPIC operational crew member needs a current Crew Briefing acknowledgment or Manual Field Briefing.'; end if;

  if nullif(btrim(coalesce(assigned_rpic.part_107_certificate_number,'')),'') is null then
    raise exception 'The assigned RPIC needs a Part 107 certificate number in Personnel.';
  end if;
  if assigned_rpic.part_107_expiration_date is null or assigned_rpic.part_107_expiration_date < current_date then
    raise exception 'The assigned RPIC needs a current Part 107 recurrent-training due date in Personnel.';
  end if;
  select e.name || ' is marked ' || e.status into blocked from public.job_equipment je join public.equipment e on e.id=je.equipment_id
    where je.job_id=target_job_id and e.status in ('Maintenance','Inactive','Retired') order by e.name limit 1;
  if blocked is not null then raise exception '%. Remove it from the job or update its status.', blocked; end if;
  select e.name into blocked from public.job_equipment je join public.equipment e on e.id=je.equipment_id
    where je.job_id=target_job_id and e.equipment_type='Drone' and nullif(btrim(coalesce(e.faa_registration_number,'')),'') is null order by e.name limit 1;
  if blocked is not null then raise exception '% needs an FAA registration number in Equipment.', blocked; end if;
  select p.full_name into blocked from public.job_personnel jp join public.personnel p on p.id=jp.personnel_id
    where jp.job_id=target_job_id and p.training_expiration_date < current_date
      and not exists(select 1 from public.job_readiness_overrides o where o.job_id=target_job_id and o.item_type='training_expired' and o.item_id=p.id and o.item_date=p.training_expiration_date)
    order by p.full_name limit 1;
  if blocked is not null then raise exception '% has expired training and needs a Safety Manager override.', blocked; end if;

  insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at,approval_stale,stale_at,stale_reason) values(target_job_id,target_job.organization_id,assigned_rpic.id,auth.uid(),true,now(),false,null,null) on conflict(job_id) do update set rpic_personnel_id=excluded.rpic_personnel_id,approved_by_user_id=excluded.approved_by_user_id,fitness_for_duty_confirmed=true,approved_at=now(),approval_stale=false,stale_at=null,stale_reason=null,updated_at=now() returning * into result; return result;
end $$;
