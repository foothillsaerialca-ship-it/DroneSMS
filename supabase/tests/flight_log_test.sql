-- File purpose: Verifies the job flight log: writer roles only, valid pilot and aircraft, sane times, anomaly
-- descriptions, void instead of delete, hours views that skip voided flights, and tenant isolation.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(14);

insert into auth.users(id,email,aud,role) values
  ('19000000-0000-0000-0000-000000000001','fl-owner-a@example.test','authenticated','authenticated'),
  ('19000000-0000-0000-0000-000000000002','fl-operator-a@example.test','authenticated','authenticated'),
  ('19000000-0000-0000-0000-000000000003','fl-readonly-a@example.test','authenticated','authenticated'),
  ('19000000-0000-0000-0000-000000000004','fl-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('29000000-0000-0000-0000-000000000001','Flights Org A','19000000-0000-0000-0000-000000000001'),
  ('29000000-0000-0000-0000-000000000002','Flights Org B','19000000-0000-0000-0000-000000000004');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000002','operator','active',now()),
  ('29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000003','read_only','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('19000000-0000-0000-0000-000000000001','29000000-0000-0000-0000-000000000001','Flights Org A'),
  ('19000000-0000-0000-0000-000000000002','29000000-0000-0000-0000-000000000001','Flights Org A'),
  ('19000000-0000-0000-0000-000000000003','29000000-0000-0000-0000-000000000001','Flights Org A'),
  ('19000000-0000-0000-0000-000000000004','29000000-0000-0000-0000-000000000002','Flights Org B');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  ('49000000-0000-0000-0000-000000000001','29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000002','Pilot A','Remote Pilot in Command','fl-operator-a@example.test','Active'),
  ('49000000-0000-0000-0000-000000000002','29000000-0000-0000-0000-000000000002','19000000-0000-0000-0000-000000000004','Pilot B','Remote Pilot in Command','fl-owner-b@example.test','Active');
insert into public.equipment(id,organization_id,user_id,name,equipment_type,aircraft_class) values
  ('59000000-0000-0000-0000-000000000001','29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000001','Sprayer 1','Drone','Heavy multirotor'),
  ('59000000-0000-0000-0000-000000000002','29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000001','Spare battery','Battery',null);
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('39000000-0000-0000-0000-000000000001','29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000001','A job','Other','Site A',current_date,'Planned');

select throws_ok(
  $$insert into public.equipment(organization_id,user_id,name,equipment_type,aircraft_class) values
    ('29000000-0000-0000-0000-000000000001','19000000-0000-0000-0000-000000000001','Blimp','Drone','Blimp')$$,
  '23514', null, 'aircraft classes come from the list'
);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"19000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
create temp table f on commit drop as select
  (public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000001','59000000-0000-0000-0000-000000000001',
    now() - interval '3 hours', now() - interval '2 hours 30 minutes')).id as first_id;
grant select on f to authenticated;
alter table f add column second_id uuid;
update f set second_id = (public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000001','59000000-0000-0000-0000-000000000001',
  now() - interval '2 hours', now() - interval '1 hour 30 minutes', true, 'Compass warning on climb-out', null)).id;
select is((select duration_minutes from public.job_flights where id=(select first_id from f)), 30.0::numeric, 'an operator logs a flight and its duration is computed');
select is((select row(flight_count, flight_hours) from public.pilot_flight_hours where personnel_id='49000000-0000-0000-0000-000000000001'),
  row(2, 1.0::numeric), 'pilot hours add up');
select throws_ok(
  $$select public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000001','59000000-0000-0000-0000-000000000002',now()-interval '1 hour',now())$$,
  'P0001','Choose an aircraft from your equipment.','only drones can be logged as aircraft'
);
select throws_ok(
  $$select public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000002','59000000-0000-0000-0000-000000000001',now()-interval '1 hour',now())$$,
  'P0001','Choose a pilot from your personnel.','another organization''s pilot is refused'
);
select throws_ok(
  $$select public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000001','59000000-0000-0000-0000-000000000001',now(),now()-interval '1 hour')$$,
  'P0001','Landing must be after takeoff.','landing must follow takeoff'
);
select throws_ok(
  $$select public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000001','59000000-0000-0000-0000-000000000001',now()-interval '1 hour',now(),true,' ')$$,
  'P0001','Describe the anomaly.','an anomaly needs a description'
);
select throws_ok(
  $$delete from public.job_flights$$, '42501', null, 'flights cannot be deleted directly'
);

select set_config('request.jwt.claims','{"sub":"19000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select throws_ok(
  $$select public.log_job_flight('39000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000001','59000000-0000-0000-0000-000000000001',now()-interval '1 hour',now())$$,
  'P0001','Your organization role cannot log flights.','a read-only member cannot log flights'
);
select throws_ok(
  $$select public.void_job_flight((select first_id from f),'Duplicate')$$,
  'P0001','Only the person who logged this flight or a Safety Manager can void it.','others cannot void a flight'
);

select set_config('request.jwt.claims','{"sub":"19000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select void_reason from public.void_job_flight((select first_id from f),'Logged twice')), 'Logged twice', 'a Safety Manager voids a flight with a reason');
select is((select row(flight_count, flight_hours) from public.aircraft_flight_hours where equipment_id='59000000-0000-0000-0000-000000000001'),
  row(1, 0.5::numeric), 'voided flights stop counting toward aircraft hours');
select is((select count(*)::int from public.job_flights), 2, 'the voided flight is kept');

select set_config('request.jwt.claims','{"sub":"19000000-0000-0000-0000-000000000004","role":"authenticated"}',true);
select is((select count(*)::int from public.pilot_flight_hours) + (select count(*)::int from public.job_flights), 0, 'another organization sees no flights or hours');
reset role;

select * from finish();
rollback;
