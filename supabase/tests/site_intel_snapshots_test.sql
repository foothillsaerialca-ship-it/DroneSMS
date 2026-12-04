-- File purpose: Verifies who can save and read site briefs (site_intel_snapshots) and that saved briefs cannot be changed.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: relies on the organization/membership triggers from earlier migrations to grant owners their role.
begin;
select plan(16);

insert into auth.users(id,email,aud,role) values
  ('11000000-0000-0000-0000-000000000001','brief-owner-a@example.test','authenticated','authenticated'),
  ('11000000-0000-0000-0000-000000000002','brief-owner-b@example.test','authenticated','authenticated'),
  ('11000000-0000-0000-0000-000000000003','brief-reader-a@example.test','authenticated','authenticated');

insert into public.organizations(id,name,owner_user_id) values
  ('21000000-0000-0000-0000-000000000001','Brief Tenant A','11000000-0000-0000-0000-000000000001'),
  ('21000000-0000-0000-0000-000000000002','Brief Tenant B','11000000-0000-0000-0000-000000000002');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000003','read_only','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','Brief Tenant A'),
  ('11000000-0000-0000-0000-000000000002','21000000-0000-0000-0000-000000000002','Brief Tenant B'),
  ('11000000-0000-0000-0000-000000000003','21000000-0000-0000-0000-000000000001','Brief Tenant A');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('31000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','Capitol Mall survey','Other','Sacramento, CA',current_date,'Planned'),
  ('31000000-0000-0000-0000-000000000002','21000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000002','Tenant B job','Other','Private site',current_date,'Planned');

-- Builds an insert statement for one snapshot; values that vary between tests are parameters.
create function pg_temp.snapshot_insert(org uuid, job uuid, author text, auth_status text default 'laanc_likely')
returns text language sql as $$
  select format(
    $f$insert into public.site_intel_snapshots
      (organization_id, job_id, created_by_user_id, request_key, latitude, longitude, location_source, matched_address,
       planning_date, time_zone, obstacle_radius_nm, authorization_status, brief_version, brief)
     values (%L, %L, %s, 'v1|coords:38.57816,-121.49956|date:today|r:1', 38.578163, -121.499555, 'address',
       '650 CAPITOL MALL, SACRAMENTO, CA, 95814', current_date, 'America/Los_Angeles', 1, %L, 1, '{"version":1}'::jsonb)$f$,
    org, job, author, auth_status)
$$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11000000-0000-0000-0000-000000000001","role":"authenticated","email":"brief-owner-a@example.test"}',true);

select lives_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','auth.uid()'),
  'an organization owner can save a brief for their job'
);
select lives_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','default'),
  'created_by_user_id defaults to the signed-in user'
);
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001'),
  2, 'the owner can read their organization''s saved briefs'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000002','31000000-0000-0000-0000-000000000002','auth.uid()'),
  'Your organization role is read-only for this operation.',
  'a user cannot save a brief into another organization'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','auth.uid()'),
  'P0001', 'The job does not belong to this organization.',
  'a brief cannot attach another organization''s job to your organization'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','''11000000-0000-0000-0000-000000000003'''),
  '42501', null,
  'a user cannot save a brief under someone else''s name'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','auth.uid()','approved'),
  '23514', null,
  'only known authorization statuses can be stored'
);
select throws_ok(
  $$update public.site_intel_snapshots set authorization_status='not_required_likely' where job_id='31000000-0000-0000-0000-000000000001'$$,
  '42501', null,
  'saved briefs cannot be edited from the browser'
);
select throws_ok(
  $$delete from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001'$$,
  '42501', null,
  'saved briefs cannot be deleted from the browser'
);

select set_config('request.jwt.claims','{"sub":"11000000-0000-0000-0000-000000000003","role":"authenticated","email":"brief-reader-a@example.test"}',true);
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001'),
  2, 'a read-only member can read their organization''s saved briefs'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','auth.uid()'),
  'P0001', 'Your organization role is read-only for this operation.',
  'a read-only member cannot save a brief'
);

select set_config('request.jwt.claims','{"sub":"11000000-0000-0000-0000-000000000002","role":"authenticated","email":"brief-owner-b@example.test"}',true);
select is(
  (select count(*)::integer from public.site_intel_snapshots),
  0, 'another organization cannot read these saved briefs'
);
reset role;

select ok(not has_table_privilege('anon','public.site_intel_snapshots','SELECT'),'signed-out visitors cannot read saved briefs');
select ok(not has_table_privilege('authenticated','public.site_intel_snapshots','UPDATE'),'the browser role has no update privilege');

select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','null'),
  'P0001', 'The job does not belong to this organization.',
  'the job check also applies to server-side writes'
);

delete from public.jobs where id='31000000-0000-0000-0000-000000000001';
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001'),
  0, 'deleting a job removes its saved briefs'
);

select * from finish();
rollback;
