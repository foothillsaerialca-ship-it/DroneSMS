-- File purpose: Verifies the post-incident checklist on Safety Events: valid answers only, writer roles only, and tenant isolation.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(10);

insert into auth.users(id,email,aud,role) values
  ('18000000-0000-0000-0000-000000000001','pi-owner-a@example.test','authenticated','authenticated'),
  ('18000000-0000-0000-0000-000000000002','pi-viewer-a@example.test','authenticated','authenticated'),
  ('18000000-0000-0000-0000-000000000003','pi-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('28000000-0000-0000-0000-000000000001','Incident Org A','18000000-0000-0000-0000-000000000001'),
  ('28000000-0000-0000-0000-000000000002','Incident Org B','18000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('28000000-0000-0000-0000-000000000001','18000000-0000-0000-0000-000000000002','read_only','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('18000000-0000-0000-0000-000000000001','28000000-0000-0000-0000-000000000001','Incident Org A'),
  ('18000000-0000-0000-0000-000000000002','28000000-0000-0000-0000-000000000001','Incident Org A'),
  ('18000000-0000-0000-0000-000000000003','28000000-0000-0000-0000-000000000002','Incident Org B');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('38000000-0000-0000-0000-000000000001','28000000-0000-0000-0000-000000000001','18000000-0000-0000-0000-000000000001','A job','Other','Site A',current_date,'Planned');

-- A legacy event recorded before reportability assessment existed (inserted with the trigger off,
-- as the Part 107 migration left existing rows).
alter table public.job_safety_events disable trigger zz_validate_safety_event_reportability;
insert into public.job_safety_events(id,organization_id,job_id,created_by,category,description,outcome,faa_reportability_assessed) values
  ('58000000-0000-0000-0000-000000000009','28000000-0000-0000-0000-000000000001','38000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001','Operational','Legacy event','Resolved',false);
alter table public.job_safety_events enable trigger zz_validate_safety_event_reportability;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"18000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is(
  (select post_incident_checklist->>'site_secured' from public.save_post_incident_checklist('58000000-0000-0000-0000-000000000009','{"site_secured":"done"}')),
  'done', 'the checklist can be saved on a legacy event that predates reportability assessment'
);
select is((select faa_reportability_assessed from public.job_safety_events where id='58000000-0000-0000-0000-000000000009'),
  false, 'saving it does not mark the legacy event as assessed');
select throws_ok(
  $$insert into public.job_safety_events(organization_id,job_id,created_by,category,description,outcome,faa_reportability_assessed) values
    ('28000000-0000-0000-0000-000000000001','38000000-0000-0000-0000-000000000001','18000000-0000-0000-0000-000000000001','Operational','x','Resolved',false)$$,
  'P0001','Assess Part 107 reportability before creating a Safety Event.','new events must still be assessed'
);
insert into public.job_safety_events(id,organization_id,job_id,created_by,category,description,outcome,occurred_at,
  serious_injury,loss_of_consciousness,non_suas_property_damage_cost_usd,non_suas_property_total_loss,
  non_suas_property_fair_market_value_usd,faa_reportability_assessed,post_incident_checklist) values
  ('58000000-0000-0000-0000-000000000001','28000000-0000-0000-0000-000000000001','38000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001','Equipment','Hard landing after motor failure','Operation Terminated',now(),
   false,false,0,false,0,true,'{"scene_made_safe":"done","injured_people_cared_for":"not_applicable"}');
select is((select post_incident_checklist->>'scene_made_safe' from public.job_safety_events where id='58000000-0000-0000-0000-000000000001'),
  'done', 'the checklist can be started when the event is recorded');
select is(
  (select post_incident_checklist from public.save_post_incident_checklist('58000000-0000-0000-0000-000000000001',
    '{"scene_made_safe":"done","photos_taken":"done"}','Photos in the job folder')),
  '{"scene_made_safe":"done","photos_taken":"done"}'::jsonb, 'the checklist can be updated later'
);
select is((select post_incident_notes from public.job_safety_events where id='58000000-0000-0000-0000-000000000001'),
  'Photos in the job folder', 'notes are saved with it');
select throws_ok(
  $$select public.save_post_incident_checklist('58000000-0000-0000-0000-000000000001','{"scene_made_safe":"maybe"}')$$,
  'P0001','The post-incident checklist has an unknown item or answer.','only done or not applicable are accepted'
);
select throws_ok(
  $$insert into public.job_safety_events(organization_id,job_id,created_by,category,description,outcome,occurred_at,
    serious_injury,loss_of_consciousness,non_suas_property_damage_cost_usd,non_suas_property_total_loss,
    non_suas_property_fair_market_value_usd,faa_reportability_assessed,post_incident_checklist) values
    ('28000000-0000-0000-0000-000000000001','38000000-0000-0000-0000-000000000001','18000000-0000-0000-0000-000000000001',
     'Equipment','x','Resolved',now(),false,false,0,false,0,true,'{"made_up_item":"done"}')$$,
  '23514', null, 'unknown items are refused on insert too'
);

select set_config('request.jwt.claims','{"sub":"18000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_post_incident_checklist('58000000-0000-0000-0000-000000000001','{}')$$,
  'P0001','Your organization role is read-only for this operation.','a read-only member cannot change the checklist'
);

select set_config('request.jwt.claims','{"sub":"18000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_post_incident_checklist('58000000-0000-0000-0000-000000000001','{}')$$,
  'P0001','Safety event not found.','another organization cannot change it'
);
reset role;

select * from finish();
rollback;
