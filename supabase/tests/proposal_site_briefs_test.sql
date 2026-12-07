-- File purpose: Verifies that a saved site brief can belong to a proposal, that it stays in the proposal's organization,
-- and that converting the proposal to a job links its briefs to the new job.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: saving is done as the service role, as the site-intel Edge Function does.
begin;
select plan(10);

insert into auth.users(id,email,aud,role) values
  ('12000000-0000-0000-0000-000000000001','proposal-brief-a@example.test','authenticated','authenticated'),
  ('12000000-0000-0000-0000-000000000002','proposal-brief-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('22000000-0000-0000-0000-000000000001','Proposal Brief Tenant A','12000000-0000-0000-0000-000000000001'),
  ('22000000-0000-0000-0000-000000000002','Proposal Brief Tenant B','12000000-0000-0000-0000-000000000002');
insert into public.profiles(id,organization_id,company_name) values
  ('12000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','Proposal Brief Tenant A'),
  ('12000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000002','Proposal Brief Tenant B');
insert into public.proposals(id,organization_id,user_id,client_name,proposal_name,service_type,site_address) values
  ('42000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','Client A','Capitol Mall survey','Other','650 Capitol Mall, Sacramento, CA 95814'),
  ('42000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000002','Client B','Tenant B survey','Other','Private site');

create function pg_temp.brief_insert(org uuid, job text, proposal text)
returns text language sql as $$
  select format(
    $f$insert into public.site_intel_snapshots
      (organization_id, job_id, proposal_id, created_by_user_id, request_key, latitude, longitude, location_source, matched_address,
       planning_date, time_zone, obstacle_radius_nm, authorization_status, brief_version, brief)
     values (%L, %s, %s, '12000000-0000-0000-0000-000000000001', 'v1|address:650 capitol mall|date:today|r:1', 38.578163, -121.499555,
       'address', '650 CAPITOL MALL, SACRAMENTO, CA, 95814', current_date, 'America/Los_Angeles', 1, 'laanc_likely', 1, '{"version":1}'::jsonb)$f$,
    org, job, proposal)
$$;

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select lives_ok(
  pg_temp.brief_insert('22000000-0000-0000-0000-000000000001','null','''42000000-0000-0000-0000-000000000001'''),
  'the server can save a brief for a proposal, before any job exists'
);
select throws_ok(
  pg_temp.brief_insert('22000000-0000-0000-0000-000000000001','null','''42000000-0000-0000-0000-000000000002'''),
  'P0001', 'The proposal does not belong to this organization.',
  'even the server cannot attach another organization''s proposal'
);
select throws_ok(
  pg_temp.brief_insert('22000000-0000-0000-0000-000000000001','null','null'),
  '23514', null,
  'a brief must belong to a job or a proposal'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"12000000-0000-0000-0000-000000000001","role":"authenticated","email":"proposal-brief-a@example.test"}',true);
select is(
  (select count(*)::integer from public.site_intel_snapshots where proposal_id='42000000-0000-0000-0000-000000000001'),
  1, 'members can read their proposal''s saved briefs'
);
select throws_ok(
  pg_temp.brief_insert('22000000-0000-0000-0000-000000000001','null','''42000000-0000-0000-0000-000000000001'''),
  '42501', null,
  'members still cannot write a proposal brief directly'
);

create temp table converted on commit drop as select (public.convert_proposal_to_job('42000000-0000-0000-0000-000000000001')).id as job_id;
select is(
  (select count(*)::integer from public.site_intel_snapshots s join converted c on s.job_id = c.job_id
    where s.proposal_id='42000000-0000-0000-0000-000000000001'),
  1, 'converting the proposal links its brief to the new job'
);
select set_config('request.jwt.claims','{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated","email":"proposal-brief-b@example.test"}',true);
select is(
  (select count(*)::integer from public.site_intel_snapshots),
  0, 'another organization cannot read the proposal''s briefs'
);
reset role;

-- A check that read the proposal before conversion but saves after it is still linked to the job.
set local role service_role;
select lives_ok(
  pg_temp.brief_insert('22000000-0000-0000-0000-000000000001','null','''42000000-0000-0000-0000-000000000001'''),
  'a proposal-only save after conversion is accepted'
);
reset role;
select is(
  (select count(*)::integer from public.site_intel_snapshots
    where proposal_id='42000000-0000-0000-0000-000000000001' and job_id is null),
  0, 'a brief saved to a converted proposal is linked to its job as it is saved'
);

-- A brief run on the proposal after conversion is saved to both, as the Edge Function does.
select set_config('test.converted_job', (select job_id::text from converted), true);
set local role service_role;
select lives_ok(
  pg_temp.brief_insert('22000000-0000-0000-0000-000000000001', format('%L', current_setting('test.converted_job')), '''42000000-0000-0000-0000-000000000001'''),
  'a brief can belong to the proposal and its job at once'
);
reset role;

select * from finish();
rollback;
