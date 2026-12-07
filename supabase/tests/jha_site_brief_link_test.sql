-- File purpose: Verifies that a JHA can record the saved site brief its values came from, only for its own job, and that
-- the link alone does not mark Safety Manager review or RPIC acceptance stale.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(5);

insert into auth.users(id,email,aud,role) values
  ('14000000-0000-0000-0000-000000000001','jha-brief@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('24000000-0000-0000-0000-000000000001','JHA Brief Org','14000000-0000-0000-0000-000000000001');
insert into public.profiles(id,organization_id,company_name) values
  ('14000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000001','JHA Brief Org');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('34000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001','Job one','Other','Site one',current_date,'Planned'),
  ('34000000-0000-0000-0000-000000000002','24000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001','Job two','Other','Site two',current_date,'Planned');
insert into public.site_intel_snapshots
  (id, organization_id, job_id, created_by_user_id, request_key, latitude, longitude, location_source, planning_date, time_zone,
   obstacle_radius_nm, authorization_status, brief_version, brief)
values
  ('44000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001',
   '14000000-0000-0000-0000-000000000001','k',38.5,-121.4,'address',current_date,'America/Los_Angeles',1,'laanc_likely',1,'{"version":1}');
-- A JHA on each job, already reviewed and accepted.
insert into public.jha_assessments(job_id,organization_id,user_id,safety_manager_reviewed_at,rpic_accepted_at) values
  ('34000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001',now(),now()),
  ('34000000-0000-0000-0000-000000000002','24000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001',now(),now());

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"14000000-0000-0000-0000-000000000001","role":"authenticated","email":"jha-brief@example.test"}',true);
select lives_ok(
  $$update public.jha_assessments set site_brief_snapshot_id='44000000-0000-0000-0000-000000000001' where job_id='34000000-0000-0000-0000-000000000001'$$,
  'a JHA can record a brief saved to its own job'
);
select throws_ok(
  $$update public.jha_assessments set site_brief_snapshot_id='44000000-0000-0000-0000-000000000001' where job_id='34000000-0000-0000-0000-000000000002'$$,
  'P0001', 'The site brief does not belong to this job.',
  'a JHA cannot record another job''s brief'
);
select is(
  (select row(safety_manager_review_stale, rpic_acceptance_stale) from public.jha_assessments where job_id='34000000-0000-0000-0000-000000000001'),
  row(false, false),
  'recording the brief alone does not mark the review or acceptance stale'
);
reset role;

delete from public.site_intel_snapshots where id='44000000-0000-0000-0000-000000000001';
select is(
  (select site_brief_snapshot_id from public.jha_assessments where job_id='34000000-0000-0000-0000-000000000001'),
  null, 'deleting the brief clears the link'
);
select ok(
  (select safety_manager_reviewed_at is not null from public.jha_assessments where job_id='34000000-0000-0000-0000-000000000001'),
  'and leaves the JHA otherwise as it was'
);

select * from finish();
rollback;
