-- File purpose: Verifies an owner can add, replace, and remove the organization logo, that replaced and removed logos
-- are queued for storage cleanup, and that the same trigger function still queues hazard photos and equipment documents.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
begin;
select plan(10);

insert into auth.users(id,email,aud,role) values
  ('1e000000-0000-0000-0000-000000000001','logo-owner@example.test','authenticated','authenticated');
insert into public.organizations(id,name,owner_user_id) values
  ('2e000000-0000-0000-0000-000000000001','Logo Org','1e000000-0000-0000-0000-000000000001');
insert into public.profiles(id,organization_id,company_name) values
  ('1e000000-0000-0000-0000-000000000001','2e000000-0000-0000-0000-000000000001','Logo Org');
insert into public.jobs(id,organization_id,user_id,name,service_type,location,planned_date,status) values
  ('3e000000-0000-0000-0000-000000000001','2e000000-0000-0000-0000-000000000001','1e000000-0000-0000-0000-000000000001','Logo job','Other','Site',current_date,'Planned');
insert into public.job_hazard_photos(id,organization_id,job_id,hazard_name,photo_url,thumbnail_url) values
  ('4e000000-0000-0000-0000-000000000001','2e000000-0000-0000-0000-000000000001','3e000000-0000-0000-0000-000000000001','Trip','logo-test/photo.jpg','logo-test/thumb.jpg');
insert into public.equipment(id,organization_id,user_id,name,equipment_type,status) values
  ('5e000000-0000-0000-0000-000000000001','2e000000-0000-0000-0000-000000000001','1e000000-0000-0000-0000-000000000001','Cleaner','Other','Available');
insert into public.equipment_reference_documents(id,organization_id,equipment_id,document_type,file_name,storage_path) values
  ('6e000000-0000-0000-0000-000000000001','2e000000-0000-0000-0000-000000000001','5e000000-0000-0000-0000-000000000001','Product Label','label.pdf','logo-test/label.pdf');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1e000000-0000-0000-0000-000000000001","role":"authenticated"}',true);

select lives_ok(
  $$update public.organizations set logo_path='logo-test/first.png', logo_url='https://x.test/first.png' where id='2e000000-0000-0000-0000-000000000001' and logo_path is null$$,
  'an owner adds the first logo');
select is((select logo_path from public.organizations where id='2e000000-0000-0000-0000-000000000001'), 'logo-test/first.png', 'the logo is saved');
reset role;
select is((select count(*)::int from public.storage_cleanup_queue where bucket_id='organization-logos' and object_path like 'logo-test/%'), 0, 'a first logo queues nothing');

set local role authenticated;
select lives_ok(
  $$update public.organizations set logo_path='logo-test/second.png', logo_url='https://x.test/second.png' where id='2e000000-0000-0000-0000-000000000001'$$,
  'an owner replaces the logo');
select lives_ok(
  $$update public.organizations set logo_path=null, logo_url=null where id='2e000000-0000-0000-0000-000000000001'$$,
  'an owner removes the logo');
reset role;
select is(
  (select array_agg(object_path order by object_path) from public.storage_cleanup_queue where bucket_id='organization-logos' and object_path like 'logo-test/%'),
  array['logo-test/first.png','logo-test/second.png'], 'the replaced and removed logos are queued for cleanup');

select lives_ok(
  $$update public.job_hazard_photos set deleted_at=now() where id='4e000000-0000-0000-0000-000000000001'$$,
  'a hazard photo can be deleted');
select is(
  (select array_agg(object_path order by object_path) from public.storage_cleanup_queue where bucket_id='job-evidence-photos' and object_path like 'logo-test/%'),
  array['logo-test/photo.jpg','logo-test/thumb.jpg'], 'the hazard photo and its thumbnail are queued');

select lives_ok(
  $$delete from public.equipment_reference_documents where id='6e000000-0000-0000-0000-000000000001'$$,
  'an equipment document can be deleted');
select is(
  (select count(*)::int from public.storage_cleanup_queue where bucket_id='equipment-reference-documents' and object_path='logo-test/label.pdf'),
  1, 'the equipment document file is queued');

select * from finish();
rollback;
