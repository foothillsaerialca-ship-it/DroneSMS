-- File purpose: Verifies the internal audit program (Safety Manager-only, findings become corrective actions, nonconformities
-- block completion) and safety meeting records (who may record or void, attendee scoping, meeting schedule).
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: none.
begin;
select plan(19);

insert into auth.users(id,email,aud,role) values
  ('1d000000-0000-0000-0000-000000000001','ia-owner-a@example.test','authenticated','authenticated'),
  ('1d000000-0000-0000-0000-000000000002','ia-operator-a@example.test','authenticated','authenticated'),
  ('1d000000-0000-0000-0000-000000000003','ia-owner-b@example.test','authenticated','authenticated'),
  ('1d000000-0000-0000-0000-000000000004','ia-viewer-a@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2d000000-0000-0000-0000-000000000001','Audit Org A','1d000000-0000-0000-0000-000000000001'),
  ('2d000000-0000-0000-0000-000000000002','Audit Org B','1d000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2d000000-0000-0000-0000-000000000001','1d000000-0000-0000-0000-000000000002','operator','active',now()),
  ('2d000000-0000-0000-0000-000000000001','1d000000-0000-0000-0000-000000000004','read_only','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1d000000-0000-0000-0000-000000000001','2d000000-0000-0000-0000-000000000001','Audit Org A'),
  ('1d000000-0000-0000-0000-000000000002','2d000000-0000-0000-0000-000000000001','Audit Org A'),
  ('1d000000-0000-0000-0000-000000000003','2d000000-0000-0000-0000-000000000002','Audit Org B'),
  ('1d000000-0000-0000-0000-000000000004','2d000000-0000-0000-0000-000000000001','Audit Org A');
insert into public.personnel(id,organization_id,user_id,full_name,role,email,status) values
  ('4d000000-0000-0000-0000-000000000001','2d000000-0000-0000-0000-000000000001','1d000000-0000-0000-0000-000000000002','Pilot A','Remote Pilot in Command','ia-operator-a@example.test','Active'),
  ('4d000000-0000-0000-0000-000000000002','2d000000-0000-0000-0000-000000000002','1d000000-0000-0000-0000-000000000003','Owner B','Remote Pilot in Command','ia-owner-b@example.test','Active');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1d000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.save_internal_audit(null,'Annual audit',current_date)$$,
  'P0001','Only a Safety Manager can manage internal audits.','an operator cannot plan audits');

select set_config('request.jwt.claims','{"sub":"1d000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.save_internal_audit(null,'Annual audit',current_date,array['Bookkeeping'])$$,
  'P0001','Choose audit areas from the list.','audit areas come from the list');
create temp table audit on commit drop as
  select * from public.save_internal_audit(null,'Annual SMS audit',current_date,
    array['Training and qualifications','Flight log and records'],'Whole SMS','4d000000-0000-0000-0000-000000000001');
grant select on audit to authenticated;
select is((select status from audit), 'Planned', 'a Safety Manager plans an audit');
select throws_ok($$select public.save_internal_audit(null,'x',current_date,'{}',null,'4d000000-0000-0000-0000-000000000002')$$,
  'P0001','Choose the auditor from your active personnel.','the auditor must be in the organization');

create temp table finding on commit drop as
  select * from public.record_audit_finding((select id from audit),'Nonconformity','Training and qualifications','Two pilots have expired recurrent training.');
grant select on finding to authenticated;
select is((select status from public.internal_audits where id=(select id from audit)), 'In Progress', 'the first finding starts the audit');
create temp table good on commit drop as
  select * from public.record_audit_finding((select id from audit),'Good practice','Flight log and records','Flights are logged the same day.');
grant select on good to authenticated;
select throws_ok($$select public.raise_audit_finding_action((select id from good),'x','Training')$$,
  'P0001','A good practice does not need a corrective action.','good practices need no action');
select throws_ok($$select public.complete_internal_audit((select id from audit),'Two gaps found')$$,
  'P0001','Every nonconformity needs a corrective action before the audit can be completed.','nonconformities block completion');
select is((public.raise_audit_finding_action((select id from finding),'Schedule recurrent training','Training',null,'4d000000-0000-0000-0000-000000000001',current_date+30)).source_type,
  'Internal Audit', 'a finding becomes a corrective action');
select is((select count(*)::int from public.corrective_action_activity a join public.corrective_actions ca on ca.id=a.corrective_action_id
  where ca.audit_finding_id=(select id from finding) and a.activity='Created'), 1, 'the action creation is logged');
select is((public.complete_internal_audit((select id from audit),'One nonconformity, one good practice.')).status, 'Complete', 'the audit completes once every nonconformity has an action');
select throws_ok($$select public.record_audit_finding((select id from audit),'Observation','Emergency response','Late')$$,
  'P0001','This audit is already complete.','a complete audit takes no more findings');
select public.cancel_corrective_action((select id from public.corrective_actions where audit_finding_id=(select id from finding)),'Wrong owner');
select is((public.raise_audit_finding_action((select id from finding),'Schedule recurrent training (reassigned)','Training')).status,
  'Open', 'a cancelled action on a completed audit can be replaced');
select throws_ok($$select public.create_corrective_action('Internal Audit','x','Training')$$,
  'P0001','Choose where this corrective action came from.','audit actions are raised only from a finding');
select throws_ok($$update public.internal_audits set status='Planned'$$, '42501', null, 'audits cannot be changed directly');

-- Safety meetings
select set_config('request.jwt.claims','{"sub":"1d000000-0000-0000-0000-000000000004","role":"authenticated"}',true);
select throws_ok($$select public.record_safety_meeting(current_date,'Regular safety meeting','Wind limits',array['4d000000-0000-0000-0000-000000000001']::uuid[])$$,
  'P0001','Only an owner, admin, Safety Manager, or operator can record safety meetings.','a read-only member cannot record meetings');

select set_config('request.jwt.claims','{"sub":"1d000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.record_safety_meeting(current_date,'Regular safety meeting','Wind limits',array['4d000000-0000-0000-0000-000000000002']::uuid[])$$,
  'P0001','Attendees must be personnel in your organization.','attendees must be in the organization');
create temp table meeting on commit drop as
  select * from public.record_safety_meeting(current_date,'Regular safety meeting','Wind limits; Q3 bulletin',
    array['4d000000-0000-0000-0000-000000000001','4d000000-0000-0000-0000-000000000001']::uuid[], null, '4d000000-0000-0000-0000-000000000001');
grant select on meeting to authenticated;
select is((select count(*)::int from public.safety_meeting_attendees where meeting_id=(select id from meeting)), 1, 'an operator records a meeting and its attendees');
select throws_ok($$select public.set_safety_meeting_interval(30)$$,
  'P0001','Only a Safety Manager can set the safety meeting schedule.','an operator cannot set the schedule');
select is((public.void_safety_meeting((select id from meeting),'Entered twice')).void_reason, 'Entered twice', 'the recorder voids a meeting with a reason');

select * from finish();
rollback;
