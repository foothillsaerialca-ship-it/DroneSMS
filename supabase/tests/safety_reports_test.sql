-- File purpose: Verifies quick safety reports: any member can submit, anonymous reports store no reporter,
-- named reporters see only their own reports, only Safety Managers acknowledge and close, and tenants stay apart.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(16);

insert into auth.users(id,email,aud,role) values
  ('16000000-0000-0000-0000-000000000001','sr-owner-a@example.test','authenticated','authenticated'),
  ('16000000-0000-0000-0000-000000000002','sr-crew-a@example.test','authenticated','authenticated'),
  ('16000000-0000-0000-0000-000000000003','sr-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('26000000-0000-0000-0000-000000000001','Reports Org A','16000000-0000-0000-0000-000000000001'),
  ('26000000-0000-0000-0000-000000000002','Reports Org B','16000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('26000000-0000-0000-0000-000000000001','16000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('16000000-0000-0000-0000-000000000001','26000000-0000-0000-0000-000000000001','Reports Org A'),
  ('16000000-0000-0000-0000-000000000002','26000000-0000-0000-0000-000000000001','Reports Org A'),
  ('16000000-0000-0000-0000-000000000003','26000000-0000-0000-0000-000000000002','Reports Org B');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('36000000-0000-0000-0000-000000000001','26000000-0000-0000-0000-000000000001','16000000-0000-0000-0000-000000000001','A job','Other','Site A',current_date,'Planned'),
  ('36000000-0000-0000-0000-000000000002','26000000-0000-0000-0000-000000000002','16000000-0000-0000-0000-000000000003','B job','Other','Site B',current_date,'Planned');

-- Crew member A reports.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
create temp table submitted on commit drop as
  select public.submit_safety_report('Near Miss','Helicopter crossed at 300 ft','Check the medevac route before launch',
    array['Airspace or air traffic'],current_date,'36000000-0000-0000-0000-000000000001',null,false) as named,
  public.submit_safety_report('Hazard','Loose guy wire near launch point','Mark it before the next job',
    array['Site or obstacles','Site or obstacles'],null,null,'North pad',true) as anonymous;
select ok((select (named->>'report_number')::bigint > 0 from submitted), 'a crew member can submit a named report');
select is((select (anonymous->>'is_anonymous')::boolean from submitted), true, 'and an anonymous one');
select is((select count(*)::int from public.safety_reports), 1, 'the reporter sees only their named report, not the anonymous one');
select throws_ok(
  $$select public.acknowledge_safety_report((select (named->>'id')::uuid from submitted),'Thanks')$$,
  'P0001','Only a Safety Manager can acknowledge safety reports.','a crew member cannot acknowledge'
);
select throws_ok(
  $$insert into public.safety_reports(organization_id,report_type,what_happened,what_we_should_know) values ('26000000-0000-0000-0000-000000000001','Hazard','x','y')$$,
  '42501', null, 'direct inserts are refused'
);
select throws_ok(
  $$select public.submit_safety_report('Hazard','x','y','{}',null,'36000000-0000-0000-0000-000000000002',null,false)$$,
  'P0001','The job is not part of your organization.','a report cannot link another tenant''s job'
);
select throws_ok(
  $$select public.submit_safety_report('Hazard','  ','y')$$,
  'P0001','Describe what happened.','both prompts are required'
);
reset role;

select is(
  (select row(reporter_user_id, hazard_categories) from public.safety_reports where id=(select (anonymous->>'id')::uuid from submitted)),
  row(null::uuid, array['Site or obstacles']::text[]),
  'an anonymous report stores no reporter and duplicate categories collapse'
);

-- Owner A reviews.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"16000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select count(*)::int from public.safety_reports), 2, 'the Safety Manager sees every report in the organization');
select throws_ok(
  $$select public.close_safety_report((select (anonymous->>'id')::uuid from submitted),'Done')$$,
  'P0001','Acknowledge the report before closing it.','a report is acknowledged before it closes'
);
select throws_ok(
  $$select public.acknowledge_safety_report((select (named->>'id')::uuid from submitted),' ')$$,
  'P0001','Write an acknowledgment for the reporter.','an acknowledgment needs a message'
);
select is(
  (select status from public.acknowledge_safety_report((select (named->>'id')::uuid from submitted),'Thanks — adding a route check to planning.')),
  'Acknowledged','the Safety Manager acknowledges the report'
);
select is(
  (select status from public.close_safety_report((select (named->>'id')::uuid from submitted),'Medevac route added to the site brief checklist.')),
  'Closed','and closes it with a summary'
);

-- Owner B sees nothing from A.
select set_config('request.jwt.claims','{"sub":"16000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.safety_reports), 0, 'another organization sees none of these reports');
select throws_ok(
  $$select public.acknowledge_safety_report((select (anonymous->>'id')::uuid from submitted),'Not mine')$$,
  'P0001','Only a Safety Manager can acknowledge safety reports.','and cannot act on them'
);

-- Crew member A follows up.
select set_config('request.jwt.claims','{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is(
  (select acknowledgment_message || ' / ' || closure_summary from public.safety_reports),
  'Thanks — adding a route check to planning. / Medevac route added to the site brief checklist.',
  'the reporter sees the acknowledgment and the closing summary'
);
reset role;

select * from finish();
rollback;
