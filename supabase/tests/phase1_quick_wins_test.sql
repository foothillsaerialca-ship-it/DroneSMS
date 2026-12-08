-- File purpose: Verifies the Phase 1 quick wins: the Just Culture default, the new Management of Change
-- change type, and the preflight safety-equipment items that new completions require while checklists
-- completed earlier stay valid.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(7);

insert into auth.users(id,email,aud,role) values
  ('15000000-0000-0000-0000-000000000001','quick-wins@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('25000000-0000-0000-0000-000000000001','Quick Wins Org','15000000-0000-0000-0000-000000000001');
insert into public.profiles(id,organization_id,company_name) values
  ('15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','Quick Wins Org');
insert into public.personnel(id,organization_id,user_id,created_by_user_id,full_name,email,role,status) values
  ('45000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000001','Quick Wins Pilot','quick-wins@example.test','Remote Pilot in Command','Active');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('35000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000001','Job','Other','Site',current_date,'Planned');
insert into public.job_personnel(job_id,organization_id,personnel_id,assigned_role) values
  ('35000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','45000000-0000-0000-0000-000000000001','RPIC');

select ok(
  (select just_culture_statement like 'We follow a Just Culture.%' from public.organizations where id='25000000-0000-0000-0000-000000000001'),
  'a new organization starts with the default Just Culture statement'
);

create temp table base_states as select jsonb_object_agg(key, 'confirmed') as states from unnest(array[
  'aircraft_selected','battery_condition_checked','propellers_inspected','firmware_app_status_checked',
  'gps_signal_confirmed','home_point_verified','storage_media_checked','weather_verified',
  'wind_conditions_acceptable','airspace_reviewed','laanc_confirmed_if_required','notam_tfr_checked',
  'visual_observer_assigned_if_needed','emergency_procedures_reviewed','crew_communications_confirmed','final_rpic_approval'
]) key;
grant select on base_states to authenticated;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"15000000-0000-0000-0000-000000000001","role":"authenticated","email":"quick-wins@example.test"}',true);
select throws_ok(
  $$select public.save_preflight_checklist('35000000-0000-0000-0000-000000000001',(select states from base_states),null,'Complete')$$,
  'P0001', 'Resolve every checklist item before completion.',
  'a new completion requires the safety-equipment items'
);
select throws_ok(
  $$select public.save_preflight_checklist('35000000-0000-0000-0000-000000000001',
    (select states || '{"first_aid_kit_on_site":"confirmed","fire_extinguisher_on_site":"confirmed","required_ppe_worn":"unresolved"}' from base_states),null,'Complete')$$,
  'P0001', 'Resolve every checklist item before completion.',
  'an unresolved safety-equipment item blocks completion'
);
select is(
  (select status from public.save_preflight_checklist('35000000-0000-0000-0000-000000000001',
    (select states || '{"first_aid_kit_on_site":"confirmed","fire_extinguisher_on_site":"not_applicable","required_ppe_worn":"confirmed"}' from base_states),null,'Complete')),
  'Complete', 'the checklist completes once the safety-equipment items are resolved'
);
select throws_ok(
  $$select public.save_preflight_checklist('35000000-0000-0000-0000-000000000001','{"unknown_item":"confirmed"}',null,'Draft')$$,
  'P0001', 'Checklist states contain unsupported keys or values.',
  'unknown checklist keys are still refused'
);
reset role;

select ok(
  public.preflight_states_allow_completion((select states from base_states)),
  'a checklist completed before the new items still satisfies the readiness rule'
);

insert into public.management_of_change(organization_id,title,source,change_type,initiated_by) values
  ('25000000-0000-0000-0000-000000000001','Autopilot firmware 2.4','Equipment','Software, firmware, or automation update','15000000-0000-0000-0000-000000000001');
select is(
  (select count(*)::int from public.management_of_change where title='Autopilot firmware 2.4'),
  1, 'Management of Change accepts the software, firmware, or automation update change type'
);

select * from finish();
rollback;
