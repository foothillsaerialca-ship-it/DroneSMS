-- File purpose: Verifies safety objectives, the safety performance counts, uniform hazard categories on safety events,
-- and quarterly safety bulletins: Safety Manager-only writes, organization scoping, and de-identified published content.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(27);

insert into auth.users(id,email,aud,role) values
  ('1c000000-0000-0000-0000-000000000001','sp-owner-a@example.test','authenticated','authenticated'),
  ('1c000000-0000-0000-0000-000000000002','sp-operator-a@example.test','authenticated','authenticated'),
  ('1c000000-0000-0000-0000-000000000003','sp-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2c000000-0000-0000-0000-000000000001','Perf Org A','1c000000-0000-0000-0000-000000000001'),
  ('2c000000-0000-0000-0000-000000000002','Perf Org B','1c000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','Perf Org A'),
  ('1c000000-0000-0000-0000-000000000002','2c000000-0000-0000-0000-000000000001','Perf Org A'),
  ('1c000000-0000-0000-0000-000000000003','2c000000-0000-0000-0000-000000000002','Perf Org B');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  ('4c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000002','Pilot A','Remote Pilot in Command','sp-operator-a@example.test','Active');
insert into public.equipment(id,organization_id,user_id,name,equipment_type) values
  ('5c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000001','Mapper 1','Drone');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('3c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000001','Roof survey','Inspection','Site A',current_date,'Planned');
insert into public.job_flights(organization_id,job_id,pilot_personnel_id,aircraft_equipment_id,takeoff_at,landed_at,had_anomaly,anomaly_description,logged_by) values
  ('2c000000-0000-0000-0000-000000000001','3c000000-0000-0000-0000-000000000001','4c000000-0000-0000-0000-000000000001','5c000000-0000-0000-0000-000000000001',
   now() - interval '3 hours', now() - interval '2 hours', true, 'Compass warning', '1c000000-0000-0000-0000-000000000002'),
  ('2c000000-0000-0000-0000-000000000001','3c000000-0000-0000-0000-000000000001','4c000000-0000-0000-0000-000000000001','5c000000-0000-0000-0000-000000000001',
   now() - interval '90 minutes', now() - interval '60 minutes', false, null, '1c000000-0000-0000-0000-000000000002');
insert into public.job_safety_events(organization_id,job_id,created_by,category,description,outcome,occurred_at,
  serious_injury,loss_of_consciousness,non_suas_property_damage_cost_usd,non_suas_property_total_loss,
  non_suas_property_fair_market_value_usd,faa_reportability_assessed,hazard_categories) values
  ('2c000000-0000-0000-0000-000000000001','3c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000002',
   'Equipment','Lost link','Resolved',current_date,false,false,0,false,0,true,array['Aircraft or equipment']);
insert into public.safety_reports(id,organization_id,report_type,what_happened,what_we_should_know,job_id,is_anonymous,reporter_user_id,
  status,acknowledgment_message,acknowledged_at,closure_summary,closed_at,contributing_factors) values
  ('6c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','Near Miss','Jane nearly hit the Smith barn','Check obstacles',
   null,true,null,'Closed','Thanks',now(),'Walk the site for obstacles before every launch.',now(),array['Planning or site assessment']),
  ('6c000000-0000-0000-0000-000000000002','2c000000-0000-0000-0000-000000000001','Hazard','Loose gravel at the pad','Bring a mat',
   '3c000000-0000-0000-0000-000000000001',false,'1c000000-0000-0000-0000-000000000002','Closed','Thanks',now(),'Use a landing mat on gravel.',now(),'{}'),
  ('6c000000-0000-0000-0000-000000000003','2c000000-0000-0000-0000-000000000001','Hazard','Old tree near the pad','Trim it',
   null,false,'1c000000-0000-0000-0000-000000000002','New',null,null,null,null,'{}');
update public.safety_reports set occurred_on = current_date - 400 where id = '6c000000-0000-0000-0000-000000000003';
insert into public.corrective_actions(organization_id,source_type,title,action_type,status,completion_notes,completed_at,created_by) values
  ('2c000000-0000-0000-0000-000000000001','Other','Add obstacle walk to the preflight checklist','Procedure or checklist change','Complete','Done',now(),
   '1c000000-0000-0000-0000-000000000001');
insert into public.corrective_actions(id,organization_id,source_type,safety_report_id,title,action_type,status,created_by) values
  ('7c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','Safety Report','6c000000-0000-0000-0000-000000000001',
   'Brief Jane about the Smith barn','Training','Open','1c000000-0000-0000-0000-000000000001'),
  ('7c000000-0000-0000-0000-000000000002','2c000000-0000-0000-0000-000000000001','Safety Report','6c000000-0000-0000-0000-000000000001',
   'Add an obstacle walk to site surveys','Procedure or checklist change','Open','1c000000-0000-0000-0000-000000000001');
insert into public.corrective_actions(organization_id,source_type,title,action_type,status,due_date,completion_notes,completed_at,created_by) values
  ('2c000000-0000-0000-0000-000000000001','Other','Done early','Training','Complete',current_date + 10,'Done',now(),'1c000000-0000-0000-0000-000000000001'),
  ('2c000000-0000-0000-0000-000000000001','Other','Due later','Training','Open',current_date + 20,null,null,'1c000000-0000-0000-0000-000000000001'),
  ('2c000000-0000-0000-0000-000000000001','Other','Missed','Training','Open',current_date - 1,null,null,'1c000000-0000-0000-0000-000000000001');

select throws_ok(
  $$insert into public.job_safety_events(organization_id,job_id,created_by,category,description,outcome,occurred_at,
      serious_injury,loss_of_consciousness,non_suas_property_damage_cost_usd,non_suas_property_total_loss,
      non_suas_property_fair_market_value_usd,faa_reportability_assessed,hazard_categories)
    values('2c000000-0000-0000-0000-000000000001','3c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000002',
      'Equipment','x','Resolved',current_date,false,false,0,false,0,true,array['Gremlins'])$$,
  '23514', null, 'safety events use the safety report hazard categories'
);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_safety_objective(null,'Fewer events','Safety events per 100 flight hours','At most',2,'Quarter')$$,
  'P0001','Only a Safety Manager can set safety objectives.','an operator cannot set objectives'
);
select throws_ok($$insert into public.safety_objectives(organization_id,title,indicator,comparison,target_value,review_period)
  values('2c000000-0000-0000-0000-000000000001','x','Safety reports submitted','At least',1,'Quarter')$$, '42501', null, 'objectives cannot be written directly');

create temp table perf on commit drop as
  select public.safety_performance_data(current_date - 30, current_date) as data;
select is((select jsonb_array_length(data -> 'flights') from perf), 1, 'flights are grouped by job and aircraft');
select is((select (data -> 'flights' -> 0 ->> 'minutes')::numeric from perf), 90.0, 'flight minutes are summed');
select is((select (data -> 'flights' -> 0 ->> 'anomalies')::int from perf), 1, 'flight anomalies are counted');
select is((select (data -> 'jobs' -> 0 ->> 'safety_events')::int from perf), 1, 'safety events are counted per job');
select is((select (data -> 'unlinked' ->> 'near_misses')::int from perf), 1, 'near misses without a job are counted');
select ok((select data::text not like '%Smith barn%' from perf), 'performance data contains no report text');
select is((select (data -> 'corrective_actions' ->> 'due_in_period')::int
    from (select public.safety_performance_data(current_date - 30, current_date + 30) as data) d), 2,
  'deadlines still ahead count only once the action is done');
select is((select (data -> 'corrective_actions' ->> 'completed_on_time')::int
    from (select public.safety_performance_data(current_date - 30, current_date + 30) as data) d), 1,
  'an action finished before its deadline is on time');
select is((select (public.safety_performance_data(current_date - 30, current_date) -> 'unlinked' ->> 'reports')::int), 2,
  'reports submitted count by submission date, even when the occurrence was earlier');
select throws_ok($$select public.safety_bulletin_draft(date_trunc('quarter', current_date)::date)$$,
  'P0001','Only a Safety Manager can prepare a safety bulletin.','an operator cannot prepare a bulletin');

select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select jsonb_array_length(public.safety_performance_data(current_date - 30, current_date) -> 'flights')), 0,
  'another organization sees none of these flights');

select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_safety_objective(null,'On time','Corrective actions completed on time (%)','At least',120,'Quarter')$$,
  '23514', null, 'a percentage target cannot exceed 100'
);
select is((public.save_safety_objective(null,'Fewer events','Safety events per 100 flight hours','At most',2,'Quarter')).comparison, 'At most', 'a Safety Manager sets an objective');
select throws_ok($$select public.safety_bulletin_draft((date_trunc('quarter', current_date) + interval '1 month')::date)$$,
  'P0001','Choose the first day of a calendar quarter.','bulletins cover calendar quarters');
select is((select jsonb_array_length(public.safety_bulletin_draft(date_trunc('quarter', current_date)::date) -> 'lessons')), 2,
  'the draft lists lessons from reports closed in the quarter');

create temp table bulletin on commit drop as
  select * from public.publish_safety_bulletin(
    date_trunc('quarter', current_date)::date, 'Q bulletin', 'What we learned',
    array['6c000000-0000-0000-0000-000000000001']::uuid[], array['7c000000-0000-0000-0000-000000000002']::uuid[],
    jsonb_build_object('6c000000-0000-0000-0000-000000000001', 'Survey the area for structures before launch.'));
grant select on bulletin to authenticated;
select is((select jsonb_array_length(content -> 'lessons') from bulletin), 1, 'only the lessons the Safety Manager chose are published');
select is((select content -> 'lessons' -> 0 ->> 'lesson' from bulletin), 'Survey the area for structures before launch.', 'a rewritten lesson replaces the closure summary');
select is((select jsonb_array_length(l -> 'actions')
    from jsonb_array_elements(public.safety_bulletin_draft(date_trunc('quarter', current_date)::date) -> 'lessons') l
    where l ->> 'report_id' = '6c000000-0000-0000-0000-000000000001'), 2,
  'the draft shows each lesson''s corrective actions for review');
select is((select content -> 'lessons' -> 0 -> 'actions' -> 0 ->> 'title' from bulletin), 'Add an obstacle walk to site surveys',
  'only the lesson actions the Safety Manager kept are published');
select ok((select content::text not like '%6c000000%' and content::text not like '%7c000000%' and content::text not like '%Smith%' from bulletin),
  'published content has no record ids or reporter text');
select throws_ok(
  $$select public.publish_safety_bulletin(date_trunc('quarter', current_date)::date, 'Again')$$,
  'P0001','A bulletin is already published for this quarter. Withdraw it before publishing again.','one bulletin per quarter'
);
select public.withdraw_safety_bulletin((select id from bulletin), 'Wrong lesson');
select throws_ok(
  $$select public.publish_safety_bulletin(date_trunc('quarter', current_date)::date, 'Empty', null,
    array['6c000000-0000-0000-0000-000000000002']::uuid[], '{}'::uuid[], jsonb_build_object('6c000000-0000-0000-0000-000000000002', '  '))$$,
  'P0001','A published lesson cannot be empty. Rewrite it or leave it out.','a cleared lesson is never replaced by the original text'
);
select is((select jsonb_array_length(content -> 'lessons') from public.publish_safety_bulletin(date_trunc('quarter', current_date)::date, 'Corrected', 'Second try')), 0,
  'a withdrawn bulletin can be replaced, and lessons nobody chose are left out');
select is((select jsonb_array_length(content -> 'improvements') from public.safety_bulletins where title = 'Corrected'), 0,
  'improvements nobody chose are left out');

select * from finish();
rollback;
