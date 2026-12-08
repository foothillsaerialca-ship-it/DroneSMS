-- File purpose: Verifies the Part 107 recurrent default expiry: completing that training without an expiry records
-- the last day of the 24th calendar month after completion, validating it moves the recurrent-training due date,
-- an expiry entered by hand is kept, and other categories get no default.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(7);

insert into auth.users(id,email,aud,role) values
  ('1b000000-0000-0000-0000-000000000001','pr-owner@example.test','authenticated','authenticated'),
  ('1b000000-0000-0000-0000-000000000002','pr-pilot@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2b000000-0000-0000-0000-000000000001','Recurrent Org','1b000000-0000-0000-0000-000000000001');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','Recurrent Org'),
  ('1b000000-0000-0000-0000-000000000002','2b000000-0000-0000-0000-000000000001','Recurrent Org');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status,part_107_expiration_date) values
  ('4b000000-0000-0000-0000-000000000001','2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000002','Pilot R','Remote Pilot in Command','pr-pilot@example.test','Active','2027-01-31'),
  ('4b000000-0000-0000-0000-000000000002','2b000000-0000-0000-0000-000000000001','1b000000-0000-0000-0000-000000000001','Owner R','Safety Manager','pr-owner@example.test','Active',null);

select is(public.part_107_recurrent_expiry('2026-01-31'), '2028-01-31'::date, 'the expiry is the end of the 24th calendar month after completion');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1b000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
create temp table r on commit drop as select
  (public.assign_training('4b000000-0000-0000-0000-000000000001','FAA ALC-677','Part 107 recurrent')).id as recurrent_id,
  (public.assign_training('4b000000-0000-0000-0000-000000000001','FAA ALC-677 again','Part 107 recurrent')).id as manual_id,
  (public.assign_training('4b000000-0000-0000-0000-000000000001','CPR','First aid / CPR')).id as other_id;
grant select on r to authenticated;

select is((select expires_on from public.complete_training((select recurrent_id from r), '2026-12-08', 'FAA certificate 1')),
  '2028-12-31'::date, 'completing Part 107 recurrent without an expiry records the default');
select is((select expires_on from public.complete_training((select manual_id from r), '2026-12-08', 'FAA certificate 2', '2028-06-30')),
  '2028-06-30'::date, 'an expiry entered by hand is kept');
select is((select expires_on from public.complete_training((select other_id from r), '2026-12-08', 'Red Cross card')),
  null::date, 'other categories get no default expiry');

select is((select status from public.validate_training((select recurrent_id from r), true, 'Checked')), 'Validated', 'the Safety Manager validates');
select is((select part_107_expiration_date from public.personnel where id='4b000000-0000-0000-0000-000000000001'), '2028-12-31'::date,
  'validating moves the recurrent-training due date to the default expiry');
select is((select expires_on from public.training_records where id=(select recurrent_id from r)), '2028-12-31'::date, 'the record keeps its expiry');

select * from finish();
rollback;
