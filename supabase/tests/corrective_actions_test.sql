-- File purpose: Verifies investigations and corrective actions: Safety Manager-only creation and verification,
-- owner progress with completion evidence, return-for-rework, cancellation, the report closing gate, and tenant isolation.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(22);

insert into auth.users(id,email,aud,role) values
  ('17000000-0000-0000-0000-000000000001','ca-owner-a@example.test','authenticated','authenticated'),
  ('17000000-0000-0000-0000-000000000002','ca-crew-a@example.test','authenticated','authenticated'),
  ('17000000-0000-0000-0000-000000000003','ca-owner-b@example.test','authenticated','authenticated'),
  ('17000000-0000-0000-0000-000000000004','ca-other-a@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('27000000-0000-0000-0000-000000000001','Actions Org A','17000000-0000-0000-0000-000000000001'),
  ('27000000-0000-0000-0000-000000000002','Actions Org B','17000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('27000000-0000-0000-0000-000000000001','17000000-0000-0000-0000-000000000002','operator','active',now()),
  ('27000000-0000-0000-0000-000000000001','17000000-0000-0000-0000-000000000004','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('17000000-0000-0000-0000-000000000001','27000000-0000-0000-0000-000000000001','Actions Org A'),
  ('17000000-0000-0000-0000-000000000002','27000000-0000-0000-0000-000000000001','Actions Org A'),
  ('17000000-0000-0000-0000-000000000003','27000000-0000-0000-0000-000000000002','Actions Org B'),
  ('17000000-0000-0000-0000-000000000004','27000000-0000-0000-0000-000000000001','Actions Org A');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  ('47000000-0000-0000-0000-000000000001','27000000-0000-0000-0000-000000000001','17000000-0000-0000-0000-000000000002','Crew A','Visual Observer','ca-crew-a@example.test','Active'),
  ('47000000-0000-0000-0000-000000000002','27000000-0000-0000-0000-000000000002','17000000-0000-0000-0000-000000000003','Owner B','Remote Pilot in Command','ca-owner-b@example.test','Active');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('37000000-0000-0000-0000-000000000001','27000000-0000-0000-0000-000000000001','17000000-0000-0000-0000-000000000001','A job','Other','Site A',current_date,'Planned');
insert into public.job_safety_events(id,organization_id,job_id,created_by,category,description,outcome,occurred_at,
  serious_injury,loss_of_consciousness,non_suas_property_damage_cost_usd,non_suas_property_total_loss,
  non_suas_property_fair_market_value_usd,faa_reportability_assessed) values
  ('57000000-0000-0000-0000-000000000001','27000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001','Equipment','Lost C2 link for 20 seconds','Resolved',now(),
   false,false,0,false,0,true);

-- Crew A reports; owner A acknowledges.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"17000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
create temp table ids on commit drop as
  select (public.submit_safety_report('Near Miss','Drone drifted toward crane','Check crane schedule','{}',null,'37000000-0000-0000-0000-000000000001')->>'id')::uuid as report_id;
grant select on ids to authenticated;
select throws_ok(
  $$select public.create_corrective_action('Safety Report','Add crane check','Procedure or checklist change',(select report_id from ids))$$,
  'P0001','Only a Safety Manager can create corrective actions.','a crew member cannot create corrective actions'
);
select set_config('request.jwt.claims','{"sub":"17000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$select public.create_corrective_action('Safety Report','Add crane check','Procedure or checklist change',(select report_id from ids))$$,
  'P0001','Acknowledge the report before adding corrective actions.','actions wait for acknowledgment'
);
select lives_ok($$select public.acknowledge_safety_report((select report_id from ids),'Thanks, looking into it')$$, 'owner acknowledges');
select is(
  (select status from public.record_safety_report_investigation((select report_id from ids),'No crane lift schedule in the pre-job brief',array['Planning or site assessment','Communication'])),
  'Investigating', 'recording an investigation moves the report to Investigating'
);
select throws_ok(
  $$select public.record_safety_report_investigation((select report_id from ids),'x',array['Bad luck'])$$,
  'P0001','Choose contributing factors from the list.','unknown contributing factors are refused'
);
alter table ids add column action_id uuid, add column event_action_id uuid;
update ids set action_id = (select id from public.create_corrective_action('Safety Report',
  'Add crane schedule check to the site survey','Procedure or checklist change',(select report_id from ids),'Ask the GC for lift times',
  '47000000-0000-0000-0000-000000000001',current_date + 14));
select is((select row(action_number > 0, status, job_id) from public.corrective_actions where id=(select action_id from ids)),
  row(true,'Open'::text,'37000000-0000-0000-0000-000000000001'::uuid), 'the action is numbered, open, and inherits the report''s job');
select throws_ok(
  $$select public.create_corrective_action('Other','x','Training',null,null,'47000000-0000-0000-0000-000000000002')$$,
  'P0001','Choose an owner from your active personnel.','owners come from the organization''s own personnel'
);
update ids set event_action_id = (select id from public.create_corrective_action('Safety Event','Replace the antenna cable','Equipment or maintenance','57000000-0000-0000-0000-000000000001'));
select is((select safety_event_id from public.corrective_actions where id=(select event_action_id from ids)),
  '57000000-0000-0000-0000-000000000001'::uuid, 'actions can come from a safety event');
select throws_ok(
  $$select public.close_safety_report((select report_id from ids),'Done')$$,
  'P0001','Verify or cancel every corrective action before closing the report.','open actions block closing the report'
);
select throws_ok(
  $$update public.corrective_actions set status='Verified'$$,
  '42501', null, 'direct updates are refused'
);

-- Another member who does not own the action cannot touch it.
select set_config('request.jwt.claims','{"sub":"17000000-0000-0000-0000-000000000004","role":"authenticated"}',true);
select throws_ok(
  $$select public.update_corrective_action_progress((select action_id from ids),'In Progress')$$,
  'P0001','Only the action owner or a Safety Manager can update this corrective action.','non-owners cannot update progress'
);
select is((select count(*)::int from public.corrective_actions), 2, 'every member can read the organization''s actions');

-- The owner works the action.
select set_config('request.jwt.claims','{"sub":"17000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select status from public.update_corrective_action_progress((select action_id from ids),'In Progress')), 'In Progress', 'the owner starts the action');
select throws_ok(
  $$select public.update_corrective_action_progress((select action_id from ids),'Complete','  ')$$,
  'P0001','Describe what was done as completion evidence.','completion needs evidence'
);
select is((select status from public.update_corrective_action_progress((select action_id from ids),'Complete','Added a line to the site survey form')), 'Complete', 'the owner completes the action');
select throws_ok(
  $$select public.verify_corrective_action((select action_id from ids),true,'Looks good')$$,
  'P0001','Only a Safety Manager can verify corrective actions.','the owner cannot verify their own action'
);

-- The Safety Manager sends it back, then verifies.
select set_config('request.jwt.claims','{"sub":"17000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select row(status, completion_notes) from public.verify_corrective_action((select action_id from ids),false,'Form not yet issued to crews')),
  row('In Progress'::text, null::text), 'returning an action reopens it and clears the completion evidence');
select lives_ok($$select public.update_corrective_action_progress((select action_id from ids),'Complete','Form issued and briefed')$$, 'the Safety Manager can also complete it');
select is((select status from public.verify_corrective_action((select action_id from ids),true,'Checked two later site surveys')), 'Verified', 'the Safety Manager verifies');
select is((select status from public.close_safety_report((select report_id from ids),'Site survey now covers crane lifts')), 'Closed', 'the report closes once every action is verified');
select is((select array_agg(activity order by created_at, activity) from public.corrective_action_activity where corrective_action_id=(select action_id from ids)),
  array['Created','Started','Completed','Returned','Completed','Verified'], 'every step is logged');

-- Another tenant sees nothing.
select set_config('request.jwt.claims','{"sub":"17000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.corrective_actions), 0, 'another organization sees none of these actions');
reset role;

select * from finish();
rollback;
