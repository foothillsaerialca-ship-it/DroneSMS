-- File purpose: Company onboarding can create an organization and read it back in the same statement.
-- Fallback/error behavior: runs in a transaction that is rolled back; pgTAP reports each failed expectation.
begin;
select plan(3);

insert into auth.users(id,email,aud,role) values
  ('1d000000-0000-0000-0000-000000000001','new-owner@example.test','authenticated','authenticated'),
  ('1d000000-0000-0000-0000-000000000002','outsider@example.test','authenticated','authenticated');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"1d000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
create temp table created_org on commit drop as
  with inserted as (
    insert into public.organizations(name, owner_user_id)
    values ('New Aerial Co', '1d000000-0000-0000-0000-000000000001')
    returning id
  ) select id from inserted;
select is((select count(*)::int from created_org), 1, 'a new owner gets the new organization id back, as onboarding asks for it');
select is((select role from public.organization_memberships where user_id = '1d000000-0000-0000-0000-000000000001'), 'owner',
  'the new owner becomes an active owner member');

select set_config('request.jwt.claims','{"sub":"1d000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select count(*)::int from public.organizations where name = 'New Aerial Co'), 0, 'another user still cannot see the organization');

select * from finish();
rollback;
