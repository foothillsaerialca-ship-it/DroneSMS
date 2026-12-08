-- File purpose: Verifies training records and pilot qualifications: Safety Manager assignment, trainee completion
-- with evidence, validation by someone other than the trainee, history entries, the Part 107 recurrent date update,
-- qualification grants that supersede, no self-grants, revocation, and tenant isolation.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(18);

insert into auth.users(id,email,aud,role) values
  ('1a000000-0000-0000-0000-000000000001','tq-owner-a@example.test','authenticated','authenticated'),
  ('1a000000-0000-0000-0000-000000000002','tq-pilot-a@example.test','authenticated','authenticated'),
  ('1a000000-0000-0000-0000-000000000003','tq-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2a000000-0000-0000-0000-000000000001','Training Org A','1a000000-0000-0000-0000-000000000001'),
  ('2a000000-0000-0000-0000-000000000002','Training Org B','1a000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1a000000-0000-0000-0000-000000000001','2a000000-0000-0000-0000-000000000001','Training Org A'),
  ('1a000000-0000-0000-0000-000000000002','2a000000-0000-0000-0000-000000000001','Training Org A'),
  ('1a000000-0000-0000-0000-000000000003','2a000000-0000-0000-0000-000000000002','Training Org B');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status,part_107_expiration_date) values
  ('4a000000-0000-0000-0000-000000000001','2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000002','Pilot A','Remote Pilot in Command','tq-pilot-a@example.test','Active',current_date + 10),
  ('4a000000-0000-0000-0000-000000000002','2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000001','Owner A','Safety Manager','tq-owner-a@example.test','Active',null);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok(
  $$select public.assign_training('4a000000-0000-0000-0000-000000000001','Recurrent','Part 107 recurrent')$$,
  'P0001','Only a Safety Manager can assign training.','a pilot cannot assign training'
);

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
create temp table t on commit drop as select
  (public.assign_training('4a000000-0000-0000-0000-000000000001','FAA ALC-677 recurrent','Part 107 recurrent',current_date + 30)).id as recurrent_id;
grant select on t to authenticated;
select is((select status from public.training_records where id=(select recurrent_id from t)), 'Assigned', 'a Safety Manager assigns training');

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok(
  $$select public.complete_training((select recurrent_id from t), current_date, ' ')$$,
  'P0001','Describe the completion evidence, such as a certificate number or instructor.','completion needs evidence'
);
select is((select status from public.complete_training((select recurrent_id from t), current_date, 'FAA certificate 12345', current_date + 730)),
  'Completed', 'the trainee records completion');
select throws_ok(
  $$select public.validate_training((select recurrent_id from t), true)$$,
  'P0001','Only a Safety Manager can validate training.','the trainee cannot validate'
);

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select row(status, completion_evidence) from public.validate_training((select recurrent_id from t), false, 'Upload the certificate number from the FAA site')),
  row('Assigned'::text, null::text), 'returning training clears the completion');
select lives_ok($$select public.complete_training((select recurrent_id from t), current_date, 'FAA certificate 12345 (verified)', current_date + 730)$$,
  'a Safety Manager can also record completion');
select is((select status from public.validate_training((select recurrent_id from t), true, 'Checked on FAA site')), 'Validated', 'the Safety Manager validates');
select is((select part_107_expiration_date from public.personnel where id='4a000000-0000-0000-0000-000000000001'), current_date + 730,
  'validated Part 107 recurrent training moves the recurrent-training due date');
select is((select array_agg(event order by created_at) from public.training_record_events where training_record_id=(select recurrent_id from t)),
  array['Assigned','Completed','Returned','Completed','Validated'], 'every step is a separate history entry');

-- The Safety Manager cannot validate their own training.
update t set recurrent_id = (public.assign_training('4a000000-0000-0000-0000-000000000002','First aid','First aid / CPR')).id;
select lives_ok($$select public.complete_training((select recurrent_id from t), current_date, 'Red Cross card')$$, 'a Safety Manager records their own completion');
select throws_ok(
  $$select public.validate_training((select recurrent_id from t), true)$$,
  'P0001','Training must be validated by someone other than the trainee.','nobody validates their own training'
);

-- Qualifications.
select is((select tier from public.grant_pilot_qualification('4a000000-0000-0000-0000-000000000001','Heavy multirotor','Supervised',15)),
  'Supervised', 'a Safety Manager grants a tier with a wind limit');
select is((select tier from public.grant_pilot_qualification('4a000000-0000-0000-0000-000000000001','Heavy multirotor','Qualified',20)),
  'Qualified', 'a new grant for the same class');
select is((select count(*)::int from public.pilot_qualifications where personnel_id='4a000000-0000-0000-0000-000000000001' and revoked_at is null),
  1, 'supersedes the old grant, which is kept');
select throws_ok(
  $$select public.grant_pilot_qualification('4a000000-0000-0000-0000-000000000002','Small multirotor','Senior')$$,
  'P0001','You cannot grant your own qualification.','nobody grants their own qualification'
);
select is((select revoke_reason from public.revoke_pilot_qualification(
    (select id from public.pilot_qualifications where personnel_id='4a000000-0000-0000-0000-000000000001' and revoked_at is null), 'Failed proficiency check')),
  'Failed proficiency check', 'a qualification is revoked with a reason');

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.training_records) + (select count(*)::int from public.pilot_qualifications), 0,
  'another organization sees no training or qualifications');
reset role;

select * from finish();
rollback;
