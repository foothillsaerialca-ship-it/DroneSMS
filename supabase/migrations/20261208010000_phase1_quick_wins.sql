-- Phase 1 quick wins (docs/roadmap.md):
-- 1. A Just Culture statement joins the organization's SMS policy language.
-- 2. Management of Change gains a software, firmware, or automation update change type.
-- 3. The preflight checklist gains minimum safety-equipment items (first aid kit,
--    fire extinguisher, required PPE). They are required for new completions only;
--    checklists completed before this migration stay complete and Ready to Operate
--    is unaffected, because preflight_states_allow_completion is not changed.

alter table public.organizations
  add column if not exists just_culture_statement text;

alter table public.organizations
  alter column just_culture_statement set default 'We follow a Just Culture. Honest mistakes, near misses, and good-faith errors that are reported will not result in punitive action; they are opportunities to learn and to improve our controls. At-risk behavior is addressed through coaching and changes to procedures, training, or equipment. Reckless conduct, willful violations, and deliberate disregard of safety rules or regulations are not protected and are handled through the organization''s disciplinary process. Anyone may report a safety concern, including anonymously, without fear of reprisal.';

update public.organizations
set just_culture_statement = 'We follow a Just Culture. Honest mistakes, near misses, and good-faith errors that are reported will not result in punitive action; they are opportunities to learn and to improve our controls. At-risk behavior is addressed through coaching and changes to procedures, training, or equipment. Reckless conduct, willful violations, and deliberate disregard of safety rules or regulations are not protected and are handled through the organization''s disciplinary process. Anyone may report a safety concern, including anonymously, without fear of reprisal.'
where nullif(btrim(just_culture_statement), '') is null;

comment on column public.organizations.just_culture_statement is
  'SMS policy statement distinguishing honest mistakes, at-risk behavior, and reckless conduct, and protecting good-faith reporting.';

alter table public.management_of_change
  drop constraint if exists management_of_change_change_type_check;
alter table public.management_of_change
  add constraint management_of_change_change_type_check
  check (change_type in (
    'New operational capability', 'Equipment or configuration change', 'Change resulting from a safety event',
    'Organizational change', 'Software, firmware, or automation update', 'Other safety-relevant change'
  ));

CREATE OR REPLACE FUNCTION public.save_preflight_checklist(target_job_id uuid, states jsonb, checklist_notes text, requested_status text)
 RETURNS preflight_checklists
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  target_job public.jobs;
  assigned_rpic public.personnel;
  result public.preflight_checklists;
  completing boolean := requested_status = 'Complete';
begin
  select * into target_job from public.jobs
  where id=target_job_id and organization_id=public.current_user_organization_id();
  if target_job.id is null then raise exception 'Job not found in your organization.'; end if;
  if requested_status not in ('Draft','Complete') then raise exception 'Unsupported checklist status.'; end if;
  if not public.has_organization_role(target_job.organization_id, array['owner','admin','safety_manager','operator']::text[]) then
    raise exception 'Your organization role cannot edit preflight checklists.';
  end if;
  if jsonb_typeof(states) <> 'object' or exists (
    select 1 from jsonb_each_text(states) item
    where item.key <> all(array[
      'aircraft_selected','battery_condition_checked','propellers_inspected','firmware_app_status_checked',
      'gps_signal_confirmed','home_point_verified','storage_media_checked','weather_verified',
      'wind_conditions_acceptable','airspace_reviewed','laanc_confirmed_if_required','notam_tfr_checked',
      'visual_observer_assigned_if_needed','emergency_procedures_reviewed','crew_communications_confirmed','final_rpic_approval',
      'first_aid_kit_on_site','fire_extinguisher_on_site','required_ppe_worn'
    ]) or item.value not in ('confirmed','not_applicable','unresolved')
  ) then raise exception 'Checklist states contain unsupported keys or values.'; end if;

  select p.* into assigned_rpic
  from public.job_personnel jp join public.personnel p on p.id=jp.personnel_id and p.organization_id=jp.organization_id
  where jp.job_id=target_job_id and jp.assigned_role='RPIC' and p.status='Active';
  if completing then
    if not public.preflight_states_allow_completion(states) then raise exception 'Resolve every checklist item before completion.'; end if;
    -- Safety equipment items are required for new completions only. Checklists completed before
    -- these items existed stay valid, so preflight_states_allow_completion is unchanged.
    if exists (
      select 1 from unnest(array['first_aid_kit_on_site','fire_extinguisher_on_site','required_ppe_worn']) required(key)
      where coalesce(states->>required.key, '') not in ('confirmed','not_applicable')
    ) then raise exception 'Resolve every checklist item before completion.'; end if;
    if assigned_rpic.id is null or assigned_rpic.user_id is distinct from auth.uid() then
      raise exception 'Only the verified assigned RPIC can complete final preflight approval.';
    end if;
  end if;

  insert into public.preflight_checklists(
    job_id,organization_id,user_id,aircraft_selected,battery_condition_checked,propellers_inspected,
    firmware_app_status_checked,gps_signal_confirmed,home_point_verified,storage_media_checked,
    weather_verified,wind_conditions_acceptable,airspace_reviewed,laanc_confirmed_if_required,
    notam_tfr_checked,visual_observer_assigned_if_needed,emergency_procedures_reviewed,
    crew_communications_confirmed,final_rpic_approval,checklist_states,notes,status,
    rpic_personnel_id,approved_by_user_id,approved_at,approval_stale,updated_at
  ) values (
    target_job.id,target_job.organization_id,auth.uid(),states->>'aircraft_selected'='confirmed',states->>'battery_condition_checked'='confirmed',states->>'propellers_inspected'='confirmed',
    states->>'firmware_app_status_checked'='confirmed',states->>'gps_signal_confirmed'='confirmed',states->>'home_point_verified'='confirmed',states->>'storage_media_checked'='confirmed',
    states->>'weather_verified'='confirmed',states->>'wind_conditions_acceptable'='confirmed',states->>'airspace_reviewed'='confirmed',states->>'laanc_confirmed_if_required'='confirmed',
    states->>'notam_tfr_checked'='confirmed',states->>'visual_observer_assigned_if_needed'='confirmed',states->>'emergency_procedures_reviewed'='confirmed',
    states->>'crew_communications_confirmed'='confirmed',states->>'final_rpic_approval'='confirmed',states,nullif(trim(checklist_notes),''),requested_status,
    case when completing then assigned_rpic.id else null end, case when completing then auth.uid() else null end,
    case when completing then now() else null end,false,now()
  ) on conflict(job_id) do update set
    user_id=auth.uid(),aircraft_selected=excluded.aircraft_selected,battery_condition_checked=excluded.battery_condition_checked,
    propellers_inspected=excluded.propellers_inspected,firmware_app_status_checked=excluded.firmware_app_status_checked,
    gps_signal_confirmed=excluded.gps_signal_confirmed,home_point_verified=excluded.home_point_verified,
    storage_media_checked=excluded.storage_media_checked,weather_verified=excluded.weather_verified,
    wind_conditions_acceptable=excluded.wind_conditions_acceptable,airspace_reviewed=excluded.airspace_reviewed,
    laanc_confirmed_if_required=excluded.laanc_confirmed_if_required,notam_tfr_checked=excluded.notam_tfr_checked,
    visual_observer_assigned_if_needed=excluded.visual_observer_assigned_if_needed,
    emergency_procedures_reviewed=excluded.emergency_procedures_reviewed,
    crew_communications_confirmed=excluded.crew_communications_confirmed,final_rpic_approval=excluded.final_rpic_approval,
    checklist_states=excluded.checklist_states,notes=excluded.notes,status=excluded.status,
    rpic_personnel_id=excluded.rpic_personnel_id,approved_by_user_id=excluded.approved_by_user_id,
    approved_at=excluded.approved_at,approval_stale=false,updated_at=now()
  returning * into result;
  return result;
end
$function$;

revoke all on function public.save_preflight_checklist(uuid,jsonb,text,text) from public, anon;
grant execute on function public.save_preflight_checklist(uuid,jsonb,text,text) to authenticated;
