-- File purpose: Verifies equipment history logging and maintenance intervals: history rows for status and registration
-- changes, Safety Manager-only intervals, maintenance records with hours at service, usage since service, void instead of delete.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(13);

insert into auth.users(id,email,aud,role) values
  ('1a000000-0000-0000-0000-000000000001','mx-owner-a@example.test','authenticated','authenticated'),
  ('1a000000-0000-0000-0000-000000000002','mx-operator-a@example.test','authenticated','authenticated'),
  ('1a000000-0000-0000-0000-000000000003','mx-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2a000000-0000-0000-0000-000000000001','Mx Org A','1a000000-0000-0000-0000-000000000001'),
  ('2a000000-0000-0000-0000-000000000002','Mx Org B','1a000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1a000000-0000-0000-0000-000000000001','2a000000-0000-0000-0000-000000000001','Mx Org A'),
  ('1a000000-0000-0000-0000-000000000002','2a000000-0000-0000-0000-000000000001','Mx Org A'),
  ('1a000000-0000-0000-0000-000000000003','2a000000-0000-0000-0000-000000000002','Mx Org B');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  ('4a000000-0000-0000-0000-000000000001','2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000002','Pilot A','Remote Pilot in Command','mx-operator-a@example.test','Active');
insert into public.equipment(id,organization_id,user_id,name,equipment_type,faa_registration_number) values
  ('5a000000-0000-0000-0000-000000000001','2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000001','Sprayer 1','Drone','FA111');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('3a000000-0000-0000-0000-000000000001','2a000000-0000-0000-0000-000000000001','1a000000-0000-0000-0000-000000000001','A job','Other','Site A',current_date,'Planned');

select is((select change_type from public.equipment_history where equipment_id='5a000000-0000-0000-0000-000000000001'), 'Added', 'adding equipment starts its history');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
update public.equipment set status='Maintenance', faa_registration_number='FA222' where id='5a000000-0000-0000-0000-000000000001';
select is(
  (select array_agg(change_type || ':' || coalesce(old_value,'') || '>' || coalesce(new_value,'') order by change_type) from public.equipment_history
    where equipment_id='5a000000-0000-0000-0000-000000000001' and change_type <> 'Added'),
  array['FAA registration:FA111>FA222','Status:Available>Maintenance']::text[],
  'status and registration changes keep the old and new values'
);
select is((select changed_by from public.equipment_history where change_type='Status' and equipment_id='5a000000-0000-0000-0000-000000000001'),
  '1a000000-0000-0000-0000-000000000002'::uuid, 'the history records who changed it');
select throws_ok($$delete from public.equipment_history$$, '42501', null, 'history cannot be deleted directly');
select throws_ok(
  $$select public.save_maintenance_interval('5a000000-0000-0000-0000-000000000001','Motor inspection',25)$$,
  'P0001','Only a Safety Manager can set maintenance intervals.','an operator cannot set intervals'
);

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$select public.save_maintenance_interval('5a000000-0000-0000-0000-000000000001','Motor inspection')$$,
  'P0001','Set an interval in flight hours, flights, or days.','an interval needs a limit'
);
create temp table mx on commit drop as select
  (public.save_maintenance_interval('5a000000-0000-0000-0000-000000000001','Motor inspection',1.0,null,90)).id as interval_id;
grant select on mx to authenticated;

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
reset role;
-- Flights before the interval was set do not count. Take off at now(), the instant the interval was set in this
-- transaction: the earliest takeoff that counts, and always on current_date, so it stays before the maintenance
-- recorded for current_date + 1 below however close to midnight UTC the test runs.
insert into public.job_flights(organization_id,job_id,pilot_personnel_id,aircraft_equipment_id,takeoff_at,landed_at,logged_by) values
  ('2a000000-0000-0000-0000-000000000001','3a000000-0000-0000-0000-000000000001','4a000000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-000000000001',now(),now()+interval '40 minutes','1a000000-0000-0000-0000-000000000002'),
  ('2a000000-0000-0000-0000-000000000001','3a000000-0000-0000-0000-000000000001','4a000000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-000000000001',now(),now()+interval '32 minutes','1a000000-0000-0000-0000-000000000002');
set local role authenticated;
select is((select row(flights_since, flight_hours_since) from public.maintenance_interval_status where interval_id=(select interval_id from mx)),
  row(2, 1.2::numeric), 'usage since the interval was set adds up');

select throws_ok(
  $$select public.record_maintenance('5a000000-0000-0000-0000-000000000001',current_date,' ',(select interval_id from mx))$$,
  'P0001','Describe the maintenance performed.','maintenance needs a description'
);
create temp table rec on commit drop as select
  (public.record_maintenance('5a000000-0000-0000-0000-000000000001',current_date + 1,'Inspected all eight motors',(select interval_id from mx),'J. Tech')).id as record_id;
grant select on rec to authenticated;
select is((select aircraft_hours_at_service from public.maintenance_records where id=(select record_id from rec)), 1.2::numeric,
  'an operator records maintenance with the aircraft hours at service');
select is((select row(flights_since, last_performed_on) from public.maintenance_interval_status where interval_id=(select interval_id from mx)),
  row(0, current_date + 1), 'recording maintenance resets the interval');

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.void_maintenance_record((select record_id from rec),'Wrong aircraft')$$, 'a Safety Manager can void a record');
select is((select flights_since from public.maintenance_interval_status where interval_id=(select interval_id from mx)), 2,
  'a voided record no longer resets the interval');

select set_config('request.jwt.claims','{"sub":"1a000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*)::int from public.maintenance_intervals) + (select count(*)::int from public.equipment_history), 0,
  'another organization sees no intervals or history');

select * from finish();
rollback;
