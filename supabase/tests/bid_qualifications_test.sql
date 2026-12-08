-- File purpose: Verifies bid qualifications: proposals accept only known qualification sections, certificate files
-- can be uploaded only by insurance maintainers under their own organization's current policy, members of other
-- organizations cannot read them, and set_insurance_certificate attaches, replaces (queuing the old file), and removes.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
-- Known issues: Storage is the bootstrap stand-in; the real Storage API applies the same storage.objects policies.
begin;
select plan(17);

insert into auth.users(id,email,aud,role) values
  ('1c000000-0000-0000-0000-000000000001','bq-owner-a@example.test','authenticated','authenticated'),
  ('1c000000-0000-0000-0000-000000000002','bq-operator-a@example.test','authenticated','authenticated'),
  ('1c000000-0000-0000-0000-000000000003','bq-owner-b@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2c000000-0000-0000-0000-000000000001','Bid Org A','1c000000-0000-0000-0000-000000000001'),
  ('2c000000-0000-0000-0000-000000000002','Bid Org B','1c000000-0000-0000-0000-000000000003');
insert into public.organization_memberships(organization_id,user_id,role,status,accepted_at) values
  ('2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000002','operator','active',now());
insert into public.profiles(id,organization_id,company_name) values
  ('1c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','Bid Org A'),
  ('1c000000-0000-0000-0000-000000000002','2c000000-0000-0000-0000-000000000001','Bid Org A'),
  ('1c000000-0000-0000-0000-000000000003','2c000000-0000-0000-0000-000000000002','Bid Org B');
insert into public.insurance_policies(id,organization_id,coverage_type,carrier,policy_number,effective_on,expires_on) values
  ('6c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','Aviation liability','Carrier','AV-1',current_date-10,current_date+355);
insert into public.proposals(id,organization_id,user_id,proposal_number,proposal_name,client_name,service_type,site_address) values
  ('7c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001','1c000000-0000-0000-0000-000000000001','P-BQ-1','Bridge survey','County','Other','Main St');

select throws_ok(
  $$update public.proposals set qualification_sections = array['insurance','resume'] where id='7c000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'unknown qualification sections are refused'
);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select lives_ok(
  $$update public.proposals set qualification_sections = array['pilot_certificates','insurance','safety_record'] where id='7c000000-0000-0000-0000-000000000001'$$,
  'a member saves the chosen qualification sections'
);
select is((select qualification_sections from public.proposals where id='7c000000-0000-0000-0000-000000000001'),
  array['pilot_certificates','insurance','safety_record'], 'the choice is stored with the proposal');
select throws_ok(
  $$insert into storage.objects(bucket_id,name) values ('insurance-certificates','2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi.pdf')$$,
  '42501', null, 'an operator cannot upload a certificate'
);
select throws_ok(
  $$select public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001', null)$$,
  'P0001', 'Only an owner, admin, or Safety Manager can maintain insurance records.', 'an operator cannot change the certificate'
);

select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok(
  $$insert into storage.objects(bucket_id,name) values ('insurance-certificates','2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-0000000000ff/coi.pdf')$$,
  '42501', null, 'a certificate must sit under one of the organization''s policies'
);
select lives_ok(
  $$insert into storage.objects(bucket_id,name) values
    ('insurance-certificates','2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2026.pdf'),
    ('insurance-certificates','2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2027.pdf')$$,
  'the owner uploads certificates under the policy'
);
select throws_ok(
  $$select public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/missing.pdf','missing.pdf','application/pdf')$$,
  'P0001', 'The certificate file was not uploaded. Try again.', 'the file must exist'
);
select throws_ok(
  $$select public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001','2c000000-0000-0000-0000-000000000002/6c000000-0000-0000-0000-000000000001/coi.pdf','coi.pdf','application/pdf')$$,
  'P0001', 'The certificate file does not belong to this policy.', 'the path must be under this organization and policy'
);
select is((select certificate_file_name from public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001',
  '2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2026.pdf','COI 2026.pdf','application/pdf')),
  'COI 2026.pdf', 'the owner attaches the certificate');
select is((select certificate_path from public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001',
  '2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2027.pdf','COI 2027.pdf','application/pdf')),
  '2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2027.pdf', 'a new certificate replaces the old one');
select is((select certificate_mime_type from public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001', null)), null, 'the certificate can be removed');

select lives_ok(
  $$insert into storage.objects(bucket_id,name) values ('insurance-certificates','2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-final.pdf')$$,
  'the owner uploads another certificate'
);
select is((select public.set_insurance_certificate('6c000000-0000-0000-0000-000000000001',
  '2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-final.pdf','COI final.pdf','application/pdf')).certificate_file_name,
  'COI final.pdf', 'and attaches it');
-- Supabase Storage refuses direct SQL deletes unless this is set; the Storage API deletes under the same policies.
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id='insurance-certificates';
reset role;
select is((select array_agg(name order by name) from storage.objects where bucket_id='insurance-certificates'),
  array['2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-final.pdf'],
  'unattached files can be deleted by the uploader, the attached certificate cannot');
set local role authenticated;

select set_config('request.jwt.claims','{"sub":"1c000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*) from storage.objects where bucket_id='insurance-certificates')::int, 0, 'another organization cannot see the certificates');

reset role;
select is((select array_agg(object_path order by object_path) from public.storage_cleanup_queue where bucket_id='insurance-certificates'),
  array['2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2026.pdf',
        '2c000000-0000-0000-0000-000000000001/6c000000-0000-0000-0000-000000000001/coi-2027.pdf'],
  'replaced and removed files are queued for deletion');

select * from finish();
rollback;
