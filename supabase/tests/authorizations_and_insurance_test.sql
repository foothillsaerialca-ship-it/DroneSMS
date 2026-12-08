-- File purpose: Verifies the authorization register and insurance records: Safety Manager-only register writes, job links,
-- Ready to Operate checks for expired, revoked, pilot, and aircraft limits, stale readiness on change, and insurance roles.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: Ready to Operate passing the authorization checks is shown by reaching the next (JHA) check.
begin;
select plan(17);

insert into auth.users(id,email,aud,role) values
  ('1b000000-0000-0000-0000-000000000001','az-owner-a@example.test','authenticated','authenticated'),
  ('1b000000-0000-0000-0000-000000000002','az-operator-a@example.test','authenticated','authenticated'),
  ('1b000000-0000-0000-0000-000000000003','az-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2b000000-0000-0000-0000-000000000001','Auth Org A','1b000000-0000-0000-0000-000000000001'),
  ('2b000000-0000-0000-0000-000000000002','Auth Org B','1b000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','Auth Org A'),
  ('1b000000-0000-0000-0000-000000000002','2b000000-0000-0000-0000-000000000001','Auth Org A'),
  ('1b000000-0000-0000-0000-000000000003','2b000000-0000-0000-0000-000000000002','Auth Org B');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  ('4b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002','Pilot A','Remote Pilot in Command','az-operator-a@example.test','Active'),
  ('4b000000-0000-0000-0000-000000000002','2b000000-0000-0000-0000-000000000001',null,'Pilot C','Remote Pilot in Command','pilot-c@example.test','Active');
insert into public.equipment(id,organization_id,user_id,name,equipment_type) values
  ('5b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000001','Sprayer 1','Drone'),
  ('5b000000-0000-0000-0000-000000000002','2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000001','Mapper 2','Drone');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('3b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000001','Night job','Other','Site A',current_date,'Planned');
insert into public.job_equipment(organization_id,job_id,equipment_id) values
  ('2b000000-0000-0000-0000-000000000001','3b000000-0000-0000-0000-000000000001','5b000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1b000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_operating_authorization(null,'Part 107 waiver','107W-2026-001','Night ops',current_date)$$,
  'P0001','Only a Safety Manager can maintain the authorization register.','an operator cannot add authorizations'
);
select throws_ok(
  $$select public.save_insurance_policy(null,'Aviation liability','Carrier','P-1',current_date,current_date+365)$$,
  'P0001','Only an owner, admin, or Safety Manager can maintain insurance records.','an operator cannot add insurance'
);

select set_config('request.jwt.claims','{"sub":"1b000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_operating_authorization(null,'Part 107 waiver','107W-1','Night ops',current_date,current_date-1)$$,
  'P0001','The expiry date must be on or after the effective date.','expiry cannot precede the effective date'
);
create temp table az on commit drop as select
  (public.save_operating_authorization(null,'Part 107 waiver','107W-2026-001','Operations over people',current_date-30,current_date+300,'FAA','107.39','Category 2 only',
    array['4b000000-0000-0000-0000-000000000002']::uuid[], array['5b000000-0000-0000-0000-000000000002']::uuid[])).id as auth_id;
grant select on az to authenticated;
select is((select count(*)::int from public.operating_authorization_pilots where authorization_id=(select auth_id from az)), 1, 'approved pilots are stored');

select set_config('request.jwt.claims','{"sub":"1b000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select lives_ok($$select public.set_job_authorization('3b000000-0000-0000-0000-000000000001',(select auth_id from az),true)$$, 'an operator links an authorization to a job');
select throws_ok($$delete from public.job_authorizations$$, '42501', null, 'links cannot be changed directly');
reset role;

-- Ready to Operate: the RPIC is not on the waiver's pilot list.
select throws_ok(
  $$insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at)
    values('3b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','4b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002',true,now())$$,
  'P0001','The assigned RPIC is not an approved pilot on authorization 107W-2026-001.','the RPIC must be an approved pilot'
);
insert into public.operating_authorization_pilots(authorization_id,personnel_id,organization_id)
  select auth_id,'4b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001' from az;
select throws_ok(
  $$insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at)
    values('3b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','4b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002',true,now())$$,
  'P0001','Sprayer 1 is not an approved aircraft on authorization 107W-2026-001.','every drone must be an approved aircraft'
);
insert into public.operating_authorization_aircraft(authorization_id,equipment_id,organization_id)
  select auth_id,'5b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001' from az;
select throws_ok(
  $$insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at)
    values('3b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','4b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002',true,now())$$,
  'P0001','Complete the JHA before Ready to Operate.','with pilot and aircraft approved, the authorization checks pass'
);
update public.operating_authorizations set expires_on = current_date - 1, effective_on = current_date - 60 where id=(select auth_id from az);
select throws_ok(
  $$insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at)
    values('3b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','4b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002',true,now())$$,
  'P0001', format('Authorization 107W-2026-001 expired on %s. Unlink it from the job or update the register.', current_date - 1),
  'an expired authorization blocks Ready to Operate'
);
update public.operating_authorizations set expires_on = current_date + 300 where id=(select auth_id from az);

-- An approved readiness record goes stale when a linked authorization is revoked.
alter table public.job_operation_readiness disable trigger zz_enforce_regulatory_readiness;
insert into public.job_operation_readiness(job_id,organization_id,rpic_personnel_id,approved_by_user_id,fitness_for_duty_confirmed,approved_at)
  values('3b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','4b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002',true,now());
alter table public.job_operation_readiness enable trigger zz_enforce_regulatory_readiness;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1b000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.revoke_operating_authorization((select auth_id from az),' ')$$, 'P0001',
  'Give a reason, such as surrendered, superseded, or entered in error.', 'revoking needs a reason');
select lives_ok($$select public.revoke_operating_authorization((select auth_id from az),'Superseded by 107W-2027-004')$$, 'a Safety Manager revokes an authorization');
select is((select stale_reason from public.job_operation_readiness where job_id='3b000000-0000-0000-0000-000000000001'),
  'A linked authorization was revoked', 'revoking marks linked jobs'' Ready to Operate stale');
select throws_ok($$select public.set_job_authorization('3b000000-0000-0000-0000-000000000001',(select auth_id from az),true)$$, 'P0001',
  'That authorization is not active in your register.', 'a revoked authorization cannot be linked');

-- Insurance with an additional insured, removed later but kept on record.
create temp table pol on commit drop as select
  (public.save_insurance_policy(null,'Aviation liability','Global Aerospace','AV-123',current_date-10,current_date+355,1000000,2000000)).id as policy_id;
grant select on pol to authenticated;
create temp table ai on commit drop as select (public.set_additional_insured((select policy_id from pol),'Caltrans District 3','CG 20 26')).id as entry_id;
grant select on ai to authenticated;
select lives_ok($$select public.set_additional_insured((select policy_id from pol),null,null,(select entry_id from ai))$$, 'an additional insured can be removed');
select isnt((select removed_at from public.insurance_additional_insureds where id=(select entry_id from ai)), null, 'a removed additional insured stays on record');

select set_config('request.jwt.claims','{"sub":"1b000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.operating_authorizations) + (select count(*)::int from public.insurance_policies), 0,
  'another organization sees no authorizations or policies');

select * from finish();
rollback;
