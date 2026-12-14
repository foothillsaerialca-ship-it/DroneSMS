-- File purpose: Verifies that personnel records link to the login with the same confirmed email, that a changed
-- email removes the link, that only owners, admins and the linked person can change a record's email, and that RPIC and Safety Manager sign-offs refuse records with no linked login.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(20);

insert into auth.users(id,email,aud,role,email_confirmed_at) values
  ('1c000000-0000-0000-0000-000000000001','link-owner@example.test','authenticated','authenticated',now()),
  ('1c000000-0000-0000-0000-000000000002','link-pilot@example.test','authenticated','authenticated',null),
  ('1c000000-0000-0000-0000-000000000003','link-outsider@example.test','authenticated','authenticated',now()),
  ('1c000000-0000-0000-0000-000000000004','link-dup@example.test','authenticated','authenticated',now());
insert into public.organizations(id,name,owner_user_id) values
  ('2c000000-0000-0000-0000-000000000001','Link Org A','1c000000-0000-0000-0000-000000000001'),
  ('2c000000-0000-0000-0000-000000000002','Link Org B','1c000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000002','operator','active',now()),
  ('2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000004','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','Link Org A'),
  ('1c000000-0000-0000-0000-000000000002','2c000000-0000-0000-0000-000000000001','Link Org A'),
  ('1c000000-0000-0000-0000-000000000003','2c000000-0000-0000-0000-000000000002','Link Org B'),
  ('1c000000-0000-0000-0000-000000000004','2c000000-0000-0000-0000-000000000001','Link Org A');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  -- Case and spacing differ from the login email on purpose.
  ('4c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001',null,'Pat Pilot','Remote Pilot in Command',' Link-Pilot@Example.test ','Active'),
  ('4c000000-0000-0000-0000-000000000002','2c000000-0000-0000-0000-000000000001',null,'Sam Safety','Safety Manager','link-sm@example.test','Active'),
  ('4c000000-0000-0000-0000-000000000003','2c000000-0000-0000-0000-000000000002',null,'Pat In Org B','Crew Member','link-pilot@example.test','Active'),
  ('4c000000-0000-0000-0000-000000000004','2c000000-0000-0000-0000-000000000001',null,'Dup One','Crew Member','link-dup@example.test','Active'),
  ('4c000000-0000-0000-0000-000000000005','2c000000-0000-0000-0000-000000000001',null,'Dup Two','Crew Member','link-dup@example.test','Active');
insert into public.organization_safety_designations(organization_id,personnel_id,designated_by) values
  ('2c000000-0000-0000-0000-000000000001','4c000000-0000-0000-0000-000000000002','1c000000-0000-0000-0000-000000000001');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('3c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000001','Link job','Other','Site',current_date,'Planned');
insert into public.job_personnel(job_id,organization_id,personnel_id,assigned_role) values
  ('3c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','4c000000-0000-0000-0000-000000000001','RPIC');

-- Linking.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000002","role":"authenticated","email":"link-pilot@example.test"}',true);
select is(public.link_my_personnel_records(), 0, 'an account without a confirmed email links nothing');

reset role;
update auth.users set email_confirmed_at = now() where id = '1c000000-0000-0000-0000-000000000002';
set local role authenticated;
select is(public.link_my_personnel_records(), 1, 'a confirmed login links the matching record in its organization');
reset role;
select is((select user_id from public.personnel where id='4c000000-0000-0000-0000-000000000001'),
  '1c000000-0000-0000-0000-000000000002'::uuid, 'the email match ignores case and surrounding spaces');
select is((select user_id from public.personnel where id='4c000000-0000-0000-0000-000000000003'), null::uuid,
  'a matching record in an organization the login does not belong to stays unlinked');
set local role authenticated;
select is(public.link_my_personnel_records(), 0, 'linking again changes nothing');

select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000004","role":"authenticated"}',true);
select is(public.link_my_personnel_records(), 0, 'two records with the same email are left for the owner to resolve');

-- Email changes decide which login a record links to, so operators cannot make them on other people's records.
select throws_ok(
  $$update public.personnel set email='link-dup@example.test' where id='4c000000-0000-0000-0000-000000000001'$$,
  'P0001','Only an owner or admin can change this person''s email. People can change the email on their own linked record.',
  'an operator cannot move another person''s linked record to their own email'
);
select throws_ok(
  $$update public.personnel set email='link-dup@example.test' where id='4c000000-0000-0000-0000-000000000002'$$,
  'P0001','Only an owner or admin can change this person''s email. People can change the email on their own linked record.',
  'an operator cannot change the email on an unlinked record'
);
select lives_ok(
  $$update public.personnel set phone='555-0100', email=' LINK-SM@example.test' where id='4c000000-0000-0000-0000-000000000002'$$,
  'an operator can still edit other fields, and re-saving the same email is not a change'
);

select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$update public.personnel set user_id='1c000000-0000-0000-0000-000000000001' where id='4c000000-0000-0000-0000-000000000002'$$,
  'P0001','The user linked to a personnel record cannot be changed here.',
  'an owner cannot link a record to an account directly'
);

-- Sign-offs with a linked RPIC.
select throws_ok($$select public.accept_operational_jha_as_rpic('3c000000-0000-0000-0000-000000000001')$$,
  'P0001','Only the assigned RPIC can complete this acceptance.','someone else cannot accept as the linked RPIC');
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.accept_operational_jha_as_rpic('3c000000-0000-0000-0000-000000000001')$$,
  'P0001','Save the Operational JHA before accepting it.','the linked RPIC passes the identity check');
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select throws_ok($$select public.accept_operational_jha_as_rpic('3c000000-0000-0000-0000-000000000001')$$,
  'P0001','Job not found in your organization.','a login from another organization cannot accept');
select throws_ok($$select public.review_operational_jha_as_safety_manager('3c000000-0000-0000-0000-000000000001')$$,
  'P0001','Job not found in your organization.','a login from another organization cannot review');

-- Sign-offs with unlinked records: these used to let any caller through.
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.review_operational_jha_as_safety_manager('3c000000-0000-0000-0000-000000000001')$$,
  'P0001','Sam Safety is not linked to a login yet. They need to sign in with the email on their personnel record before reviewing.',
  'an unlinked Safety Manager record refuses the review');

select lives_ok($$update public.personnel set email='sam.safety@example.test' where id='4c000000-0000-0000-0000-000000000002'$$,
  'an owner can change the email on someone else''s record');
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
update public.personnel set email='new-pilot@example.test' where id='4c000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
reset role;
select is((select user_id from public.personnel where id='4c000000-0000-0000-0000-000000000001'), null::uuid,
  'a person changing the email on their own linked record removes the link');
set local role authenticated;
select throws_ok($$select public.accept_operational_jha_as_rpic('3c000000-0000-0000-0000-000000000001')$$,
  'P0001','Pat Pilot is not linked to a login yet. They need to sign in with the email on their personnel record before accepting.',
  'an unlinked RPIC record refuses the acceptance');
select throws_ok($$select public.confirm_job_ready_to_operate('3c000000-0000-0000-0000-000000000001', true)$$,
  'P0001','Pat Pilot is not linked to a login yet. They need to sign in with the email on their personnel record before recording Ready to Operate.',
  'an unlinked RPIC record refuses Ready to Operate');
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is(public.link_my_personnel_records(), 0, 'the old login does not relink to the changed email');

select * from finish();
rollback;
