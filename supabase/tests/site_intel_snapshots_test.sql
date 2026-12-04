-- File purpose: Verifies who can read saved site briefs (site_intel_snapshots), that only the server can save them, and
-- that saved briefs cannot be changed, backdated or attached to another organization's job.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: the caller's write role is checked by the site-intel Edge Function before it saves with the service role.
begin;
select plan(17);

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
create function pg_temp.snapshot_insert(org uuid, job uuid, author text, auth_status text default 'laanc_likely', saved_at text default 'now()')
returns text language sql as $$
  select format(
    $f$insert into public.site_intel_snapshots
      (organization_id, job_id, created_by_user_id, created_at, request_key, latitude, longitude, location_source, matched_address,
       planning_date, time_zone, obstacle_radius_nm, authorization_status, brief_version, brief)
     values (%L, %L, %s, %s, 'v1|coords:38.57816,-121.49956|date:today|r:1', 38.578163, -121.499555, 'address',
       '650 CAPITOL MALL, SACRAMENTO, CA, 95814', current_date, 'America/Los_Angeles', 1, %L, 1, '{"version":1}'::jsonb)$f$,
    org, job, author, saved_at, auth_status)
$$;

-- The site-intel Edge Function saves with the service role.
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select lives_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','''11000000-0000-0000-0000-000000000001'''),
  'the server can save a brief for a job'
);
select lives_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','''11000000-0000-0000-0000-000000000001''','laanc_likely','''2099-01-01T00:00:00Z'''),
  'a requested future save time is accepted but ignored'
);
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001' and created_at > now() + interval '1 minute'),
  0, 'the database sets the save time, so a brief cannot be future-dated'
);
select is(
  (select count(distinct created_by_user_id)::integer from public.site_intel_snapshots where created_by_user_id='11000000-0000-0000-0000-000000000001'),
  1, 'the server records who requested the brief'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','''11000000-0000-0000-0000-000000000001'''),
  'P0001', 'The job does not belong to this organization.',
  'even the server cannot attach another organization''s job'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','null','approved'),
  '23514', null,
  'only known authorization statuses can be stored'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11000000-0000-0000-0000-000000000001","role":"authenticated","email":"brief-owner-a@example.test"}',true);
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001'),
  2, 'the owner can read their organization''s saved briefs'
);
select throws_ok(
  pg_temp.snapshot_insert('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','auth.uid()'),
  '42501', null,
  'a member cannot write a brief directly, so briefs cannot be fabricated'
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

select set_config('request.jwt.claims','{"sub":"11000000-0000-0000-0000-000000000002","role":"authenticated","email":"brief-owner-b@example.test"}',true);
select is(
  (select count(*)::integer from public.site_intel_snapshots),
  0, 'another organization cannot read these saved briefs'
);
reset role;

select ok(not has_table_privilege('anon','public.site_intel_snapshots','SELECT'),'signed-out visitors cannot read saved briefs');
select ok(not has_table_privilege('authenticated','public.site_intel_snapshots','INSERT'),'the browser role has no insert privilege');
select ok(not has_table_privilege('authenticated','public.site_intel_snapshots','UPDATE'),'the browser role has no update privilege');

set local role service_role;
update public.site_intel_snapshots set created_at = '2000-01-01T00:00:00Z' where job_id='31000000-0000-0000-0000-000000000001';
reset role;
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001' and created_at < now() - interval '1 day'),
  0, 'the save time cannot be changed afterwards'
);

delete from public.jobs where id='31000000-0000-0000-0000-000000000001';
select is(
  (select count(*)::integer from public.site_intel_snapshots where job_id='31000000-0000-0000-0000-000000000001'),
  0, 'deleting a job removes its saved briefs'
);

select * from finish();
rollback;
